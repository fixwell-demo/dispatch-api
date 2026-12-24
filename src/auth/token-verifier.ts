import {
  Injectable,
  Logger,
  type OnApplicationBootstrap,
  type OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { errors, importSPKI, jwtVerify, type JWTPayload } from 'jose';
import { isVisibleLine } from '../common/single-line.js';
import type { Env } from '../config/env.js';
import {
  DEMO_ISSUER,
  DEMO_TOKEN_SECONDS,
  DemoTokenService,
} from '../demo/demo-token.service.js';
import { COMPANY_SLUG } from './company-slug.js';
import { SCOPES } from './scopes.js';

export interface VerifiedToken {
  subject: string;
  company: string;
  scopes: string[];
  /** When the token stops being taken. */
  expiresAt: Date;
}

export const MAX_TOKEN_LENGTH = 4096;

// The only one accepted. Taking it from the token would let the sender choose.
const ALGORITHM = 'ES256';
const CLOCK_TOLERANCE_SECONDS = 5;
// Counted from `iat`, whatever `exp` says.
const MAX_TOKEN_AGE_SECONDS = 24 * 60 * 60;
const MAX_SUBJECT_LENGTH = 120;

/** Why a token was refused, in words that never quote the token. */
export class TokenRejected extends Error {}

// Library messages can quote the token's header, so only the code is kept.
export function reasonFor(error: unknown): string {
  if (error instanceof TokenRejected) return error.message;
  if (
    error instanceof errors.JWTClaimValidationFailed ||
    error instanceof errors.JWTExpired
  ) {
    return `${error.code} (${error.claim})`;
  }
  if (error instanceof errors.JOSEError) return error.code;
  return error instanceof Error ? error.name : 'unknown error';
}

// The signature is checked before any claim is, `iss` included.
function check(
  token: string,
  key: Parameters<typeof jwtVerify>[1] & object,
  issuer: string,
  audience: string,
  maxAgeSeconds: number,
) {
  return jwtVerify(token, key, {
    algorithms: [ALGORITHM],
    issuer,
    audience,
    requiredClaims: ['exp', 'sub'],
    clockTolerance: CLOCK_TOLERANCE_SECONDS,
    // Also makes `iat` required and refuses one in the future.
    maxTokenAge: maxAgeSeconds,
  });
}

function subjectAndCompany({ sub, company }: JWTPayload) {
  if (typeof sub !== 'string' || !isVisibleLine(sub, MAX_SUBJECT_LENGTH)) {
    throw new TokenRejected('invalid sub claim');
  }
  if (typeof company !== 'string' || !COMPANY_SLUG.test(company)) {
    throw new TokenRejected('invalid company claim');
  }
  return { subject: sub, company };
}

// The earlier of `exp` and the age limit: both are present once verified.
const expiry = ({ exp = 0, iat = 0 }: JWTPayload, maxAgeSeconds: number) =>
  new Date(Math.min(exp, iat + maxAgeSeconds) * 1000);

/**
 * Checks access tokens. Two issuers are trusted, told apart by whose key made
 * the signature: the configured one and, when enabled, the demo issuer.
 */
@Injectable()
export class TokenVerifier implements OnModuleInit, OnApplicationBootstrap {
  private readonly logger = new Logger(TokenVerifier.name);
  private key: Awaited<ReturnType<typeof importSPKI>> | undefined;

  constructor(
    private readonly config: ConfigService<Env, true>,
    private readonly demo: DemoTokenService,
  ) {}

  async onModuleInit(): Promise<void> {
    const pem = this.config.get('JWT_PUBLIC_KEY', { infer: true });
    if (pem) this.key = await importSPKI(pem, ALGORITHM);
  }

  onApplicationBootstrap(): void {
    if (!this.key) {
      this.logger.warn(
        'JWT_PUBLIC_KEY is not set: no access token of the configured issuer is accepted',
      );
    }
  }

  /** Throws on anything it cannot fully trust, and on everything with no key. */
  async verify(token: string): Promise<VerifiedToken> {
    if (token.length > MAX_TOKEN_LENGTH) {
      throw new TokenRejected('token is too long');
    }
    const demoKey = this.demo.verificationKey;
    if (this.key) {
      try {
        return await this.verifyConfigured(token, this.key);
      } catch (error) {
        // Only a signature of another key is left for the demo issuer's.
        const other = error instanceof errors.JWSSignatureVerificationFailed;
        if (!other || !demoKey) throw error;
      }
    }
    if (!demoKey) throw new TokenRejected('no public key is configured');
    return this.verifyDemo(token, demoKey);
  }

  private async verifyConfigured(
    token: string,
    key: NonNullable<TokenVerifier['key']>,
  ): Promise<VerifiedToken> {
    const { payload } = await check(
      token,
      key,
      this.config.get('JWT_ISSUER', { infer: true }),
      this.config.get('JWT_AUDIENCE', { infer: true }),
      MAX_TOKEN_AGE_SECONDS,
    );
    const { scope = '' } = payload;
    const claims = subjectAndCompany(payload);
    if (typeof scope !== 'string') {
      throw new TokenRejected('invalid scope claim');
    }
    return {
      ...claims,
      scopes: scope.split(' ').filter(Boolean),
      expiresAt: expiry(payload, MAX_TOKEN_AGE_SECONDS),
    };
  }

  private async verifyDemo(
    token: string,
    key: NonNullable<DemoTokenService['verificationKey']>,
  ): Promise<VerifiedToken> {
    const { payload } = await check(
      token,
      key,
      DEMO_ISSUER,
      this.config.get('JWT_AUDIENCE', { infer: true }),
      DEMO_TOKEN_SECONDS,
    );
    const claims = subjectAndCompany(payload);
    if (!this.demo.allows(claims.company)) {
      throw new TokenRejected('not a demo company');
    }
    // Read only, whatever the token says of itself.
    return {
      ...claims,
      scopes: [SCOPES.read],
      expiresAt: expiry(payload, DEMO_TOKEN_SECONDS),
    };
  }
}
