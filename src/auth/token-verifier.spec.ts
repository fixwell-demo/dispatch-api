import { jest } from '@jest/globals';
import { Logger } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import { errors } from 'jose';
import {
  forgedTokens,
  refusedClaimTokens,
  signToken,
  testPublicKeyPem,
} from '../../test/helpers/tokens.js';
import type { Env } from '../config/env.js';
import { TokenVerifier } from './token-verifier.js';

async function verifierWith(key: string | undefined): Promise<TokenVerifier> {
  const values: Partial<Env> = {
    JWT_PUBLIC_KEY: key,
    JWT_ISSUER: 'https://app.fixwelldemo.com',
    JWT_AUDIENCE: 'dispatch-api',
  };
  const verifier = new TokenVerifier({
    get: (name: keyof Env) => values[name],
  } as unknown as ConfigService<Env, true>);
  await verifier.onModuleInit();
  return verifier;
}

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
    });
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
});
