import { jest } from '@jest/globals';
import { Logger } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import { errors, generateKeyPair } from 'jose';
import {
  forgedTokens,
  refusedClaimTokens,
  signToken,
  testPublicKeyPem,
  type TokenClaims,
} from '../../test/helpers/tokens.js';
import type { Env } from '../config/env.js';
import { DemoTokenService } from '../demo/demo-token.service.js';
import { TokenVerifier } from './token-verifier.js';

async function setUp(key: string | undefined, demoEnabled = false) {
  const values: Partial<Env> = {
    JWT_PUBLIC_KEY: key,
    JWT_ISSUER: 'https://app.fixwelldemo.com',
    JWT_AUDIENCE: 'dispatch-api',
    DEMO_TOKENS_ENABLED: demoEnabled,
    DEMO_COMPANIES: ['fixwell'],
  };
  const config = {
    get: (name: keyof Env) => values[name],
  } as unknown as ConfigService<Env, true>;
  const demo = new DemoTokenService(config);
  await demo.onModuleInit();
  const verifier = new TokenVerifier(config, demo);
  await verifier.onModuleInit();
  return { verifier, demo };
}

const verifierWith = async (key: string | undefined) =>
  (await setUp(key)).verifier;

describe('TokenVerifier', () => {
  let verifier: TokenVerifier;

  beforeAll(async () => {
    verifier = await verifierWith(testPublicKeyPem);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('returns the subject, company and scopes', async () => {
    await expect(verifier.verify(await signToken())).resolves.toEqual({
      subject: 'tester@example.com',
      company: 'fixwell',
      scopes: ['dispatch:read', 'dispatch:write'],
      expiresAt: expect.any(Date),
    });
  });

  it('gives the expiry of the token', async () => {
    const before = Math.floor(Date.now() / 1000);
    const { expiresAt } = await verifier.verify(
      await signToken({}, { expiresIn: 60 }),
    );
    expect(expiresAt.getTime() / 1000).toBeGreaterThanOrEqual(before + 60);
    expect(expiresAt.getTime() / 1000).toBeLessThan(before + 65);
  });

  // It is refused from then on, whatever `exp` says.
  it('ends a long-lived token 24 hours after it was issued', async () => {
    const iat = Math.floor(Date.now() / 1000);
    const token = await signToken({ iat }, { expiresIn: 30 * 86_400 });
    const { expiresAt } = await verifier.verify(token);
    expect(expiresAt.getTime() / 1000).toBe(iat + 86_400);
  });

  it.each([undefined, ''])('gives no scopes for scope %j', async (scope) => {
    const result = await verifier.verify(await signToken({ scope }));
    expect(result.scopes).toEqual([]);
  });

  it('takes an audience list that contains its own', async () => {
    const token = await signToken({}, { audience: ['other', 'dispatch-api'] });
    await expect(verifier.verify(token)).resolves.toBeDefined();
  });

  it.each([
    ['exp', { expiresIn: -3 }],
    ['nbf', { notBefore: 3 }],
  ])('tolerates a few seconds of clock skew on %s', async (_label, options) => {
    const token = await signToken({}, options);
    await expect(verifier.verify(token)).resolves.toBeDefined();
  });

  it('refuses every forged token', async () => {
    for (const [label, token] of await forgedTokens()) {
      expect([label, await rejects(token)]).toEqual([label, true]);
    }
  });

  // The key type would refuse these too; this pins the algorithm allow-list.
  it.each(['alg none', 'HS256 keyed with the public key text', 'RS256'])(
    'refuses %s as an algorithm that is not allowed',
    async (label) => {
      const token = new Map(await forgedTokens()).get(label) ?? '';
      await expect(verifier.verify(token)).rejects.toMatchObject({
        code: errors.JOSEAlgNotAllowed.code,
      });
    },
  );

  it('counts the characters of sub, not UTF-16 units', async () => {
    const sub = '\u{1F527}'.repeat(120);
    await expect(
      verifier.verify(await signToken({ sub })),
    ).resolves.toMatchObject({ subject: sub });
  });

  it('takes a token issued 23 hours ago', async () => {
    const iat = Math.floor(Date.now() / 1000) - 23 * 3600;
    const token = await signToken({ iat });
    await expect(verifier.verify(token)).resolves.toBeDefined();
  });

  it('refuses every bad claim', async () => {
    for (const [label, token] of await refusedClaimTokens()) {
      expect([label, await rejects(token)]).toEqual([label, true]);
    }
  });

  it('refuses an over-long token, however well signed', async () => {
    const token = await signToken({ scope: 'a'.repeat(5000) });
    await expect(verifier.verify(token)).rejects.toThrow();
  });

  it('refuses everything with no key, warning once at bootstrap', async () => {
    const warn = jest
      .spyOn(Logger.prototype, 'warn')
      .mockImplementation(() => {});
    const keyless = await verifierWith(undefined);
    keyless.onApplicationBootstrap();
    await expect(keyless.verify(await signToken())).rejects.toThrow();
    await expect(keyless.verify(await signToken())).rejects.toThrow();
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0]?.[0]).toContain('JWT_PUBLIC_KEY');
  });

  const rejects = (token: string) =>
    verifier.verify(token).then(
      () => false,
      () => true,
    );

  describe('demo tokens', () => {
    const demoClaims = {
      iss: 'dispatch-api-demo',
      sub: 'demo-visitor',
      company: 'fixwell',
    };

    // Signed with the service's own key, to claim what it would never issue.
    async function signAsDemo(claims: TokenClaims) {
      const keys = await generateKeyPair('ES256');
      const { verifier: target, demo } = await setUp(testPublicKeyPem, true);
      jest
        .spyOn(demo, 'verificationKey', 'get')
        .mockReturnValue(keys.publicKey);
      const token = await signToken(
        { ...demoClaims, ...claims },
        { key: keys.privateKey, expiresIn: 600 },
      );
      return { target, token };
    }

    it('takes its own token as read only', async () => {
      const { verifier: target, demo } = await setUp(testPublicKeyPem, true);
      const { token } = await demo.issue('fixwell');
      await expect(target.verify(token)).resolves.toEqual({
        subject: 'demo-visitor',
        company: 'fixwell',
        scopes: ['dispatch:read'],
        expiresAt: expect.any(Date),
      });
    });

    it('works with no configured key', async () => {
      const { verifier: target, demo } = await setUp(undefined, true);
      const { token } = await demo.issue('fixwell');
      await expect(target.verify(token)).resolves.toBeDefined();
      await expect(target.verify(await signToken())).rejects.toThrow();
    });

    it.each(['dispatch:read dispatch:write', ['dispatch:write'], undefined])(
      'gives read only whatever scope claims (%j)',
      async (scope) => {
        const { target, token } = await signAsDemo({ scope });
        await expect(target.verify(token)).resolves.toMatchObject({
          scopes: ['dispatch:read'],
        });
      },
    );

    it.each([
      ['a company outside DEMO_COMPANIES', { company: 'harbourline' }],
      ['the configured issuer', { iss: 'https://app.fixwelldemo.com' }],
      ['another audience', { aud: 'another-api' }],
      ['no sub', { sub: undefined }],
      ['an issue an hour ago', { iat: Math.floor(Date.now() / 1000) - 3600 }],
    ])('refuses its key with %s', async (_label, claims) => {
      const { target, token } = await signAsDemo(claims);
      await expect(target.verify(token)).rejects.toThrow();
    });

    it('refuses the demo issuer signed with another key', async () => {
      const { verifier: target } = await setUp(testPublicKeyPem, true);
      const other = await generateKeyPair('ES256');
      const token = await signToken(demoClaims, { key: other.privateKey });
      await expect(target.verify(token)).rejects.toThrow();
    });

    it('refuses the configured key claiming the demo issuer', async () => {
      const { verifier: target } = await setUp(testPublicKeyPem, true);
      const token = await signToken(demoClaims);
      await expect(target.verify(token)).rejects.toThrow();
    });

    it('refuses a demo token when demo tokens are disabled', async () => {
      const { demo } = await setUp(testPublicKeyPem, true);
      const { token } = await demo.issue('fixwell');
      await expect(verifier.verify(token)).rejects.toThrow();
    });
  });
});
