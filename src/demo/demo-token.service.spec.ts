import type { ConfigService } from '@nestjs/config';
import { decodeProtectedHeader, jwtVerify } from 'jose';
import type { Env } from '../config/env.js';
import { DemoTokenService } from './demo-token.service.js';

async function serviceWith(
  values: Partial<Env> = {},
): Promise<DemoTokenService> {
  const env: Partial<Env> = {
    DEMO_TOKENS_ENABLED: true,
    DEMO_COMPANIES: ['fixwell', 'harbourline'],
    JWT_AUDIENCE: 'dispatch-api',
    ...values,
  };
  const service = new DemoTokenService({
    get: (name: keyof Env) => env[name],
  } as unknown as ConfigService<Env, true>);
  await service.onModuleInit();
  return service;
}

describe('DemoTokenService', () => {
  it('issues a 15 minute read-only token', async () => {
    const service = await serviceWith();
    const before = Math.floor(Date.now() / 1000);
    const { token, expiresAt } = await service.issue('harbourline');
    const key = service.verificationKey;
    if (!key) throw new Error('no key');
    const { payload } = await jwtVerify(token, key);
    expect(decodeProtectedHeader(token).alg).toBe('ES256');
    expect(payload).toEqual({
      iss: 'dispatch-api-demo',
      aud: 'dispatch-api',
      sub: 'demo-visitor',
      company: 'harbourline',
      scope: 'dispatch:read',
      iat: expect.any(Number),
      exp: expect.any(Number),
    });
    expect((payload.exp ?? 0) - (payload.iat ?? 0)).toBe(900);
    expect(payload.iat).toBeGreaterThanOrEqual(before);
    expect(expiresAt).toBe(new Date((payload.exp ?? 0) * 1000).toISOString());
  });

  it('gives out only a public key', async () => {
    const service = await serviceWith();
    expect(service.verificationKey?.type).toBe('public');
    expect(JSON.stringify(service)).not.toContain('private');
  });

  it('refuses a company outside DEMO_COMPANIES', async () => {
    const service = await serviceWith({ DEMO_COMPANIES: ['fixwell'] });
    await expect(service.issue('harbourline')).rejects.toThrow();
    expect(service.allows('harbourline')).toBe(false);
    expect(service.allows('fixwell')).toBe(true);
  });

  it('has no key and issues nothing when disabled', async () => {
    const service = await serviceWith({ DEMO_TOKENS_ENABLED: false });
    expect(service.verificationKey).toBeUndefined();
    await expect(service.issue('fixwell')).rejects.toThrow();
  });
});
