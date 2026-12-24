import { Injectable, type OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { generateKeyPair, SignJWT } from 'jose';
import { SCOPES } from '../auth/scopes.js';
import type { Env } from '../config/env.js';

export const DEMO_ISSUER = 'dispatch-api-demo';
export const DEMO_TOKEN_SECONDS = 15 * 60;
export const DEMO_SUBJECT = 'demo-visitor';

type KeyPair = Awaited<ReturnType<typeof generateKeyPair>>;

export interface DemoToken {
  token: string;
  expiresAt: string;
}

/**
 * Signs short-lived read-only tokens for visitors. The key pair is made at start
 * and lives in this process only, so a restart ends every token.
 */
@Injectable()
export class DemoTokenService implements OnModuleInit {
  // `#` keeps the keys out of anything that serialises or inspects the service.
  #keys: KeyPair | undefined;

  constructor(private readonly config: ConfigService<Env, true>) {}

  async onModuleInit(): Promise<void> {
    if (this.config.get('DEMO_TOKENS_ENABLED', { infer: true })) {
      // Not extractable, which is the default: the private key cannot be read.
      this.#keys = await generateKeyPair('ES256');
    }
  }

  get enabled(): boolean {
    return this.#keys !== undefined;
  }

  /** For TokenVerifier; undefined when demo tokens are disabled. */
  get verificationKey(): KeyPair['publicKey'] | undefined {
    return this.#keys?.publicKey;
  }

  allows(companySlug: string): boolean {
    return this.config
      .get('DEMO_COMPANIES', { infer: true })
      .includes(companySlug);
  }

  async issue(companySlug: string): Promise<DemoToken> {
    if (!this.#keys) throw new Error('Demo tokens are disabled');
    if (!this.allows(companySlug)) throw new Error('Not a demo company');
    const now = Math.floor(Date.now() / 1000);
    const expires = now + DEMO_TOKEN_SECONDS;
    const token = await new SignJWT({
      company: companySlug,
      scope: SCOPES.read,
    })
      .setProtectedHeader({ alg: 'ES256' })
      .setIssuer(DEMO_ISSUER)
      .setAudience(this.config.get('JWT_AUDIENCE', { infer: true }))
      .setSubject(DEMO_SUBJECT)
      .setIssuedAt(now)
      .setExpirationTime(expires)
      .sign(this.#keys.privateKey);
    return { token, expiresAt: new Date(expires * 1000).toISOString() };
  }
}
