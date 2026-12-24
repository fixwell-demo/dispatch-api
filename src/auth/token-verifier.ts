import {
  Injectable,
  Logger,
  type OnApplicationBootstrap,
  type OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { importSPKI, jwtVerify } from 'jose';
import { isVisibleLine } from '../common/single-line.js';
import type { Env } from '../config/env.js';

export interface VerifiedToken {
  subject: string;
  company: string;
  scopes: string[];
}

export const MAX_TOKEN_LENGTH = 4096;

// The only one accepted. Taking it from the token would let the sender choose.
const ALGORITHM = 'ES256';
const CLOCK_TOLERANCE_SECONDS = 5;
// Counted from `iat`, whatever `exp` says.
const MAX_TOKEN_AGE_SECONDS = 24 * 60 * 60;
const COMPANY_SLUG = /^[a-z0-9-]{1,40}$/;
const MAX_SUBJECT_LENGTH = 120;

/** Why a token was refused, in words that never quote the token. */
export class TokenRejected extends Error {}

/** Checks access tokens against the public key of the issuer. */
@Injectable()
export class TokenVerifier implements OnModuleInit, OnApplicationBootstrap {
  private readonly logger = new Logger(TokenVerifier.name);
  private key: Awaited<ReturnType<typeof importSPKI>> | undefined;

  constructor(private readonly config: ConfigService<Env, true>) {}

  async onModuleInit(): Promise<void> {
    const pem = this.config.get('JWT_PUBLIC_KEY', { infer: true });
    if (pem) this.key = await importSPKI(pem, ALGORITHM);
  }

  onApplicationBootstrap(): void {
    if (!this.key) {
      this.logger.warn(
        'JWT_PUBLIC_KEY is not set: every protected route answers 401',
      );
    }
  }

  /** Throws on anything it cannot fully trust, and on everything with no key. */
  async verify(token: string): Promise<VerifiedToken> {
    if (!this.key) throw new TokenRejected('no public key is configured');
    if (token.length > MAX_TOKEN_LENGTH) {
      throw new TokenRejected('token is too long');
    }
    const { payload } = await jwtVerify(token, this.key, {
      algorithms: [ALGORITHM],
      issuer: this.config.get('JWT_ISSUER', { infer: true }),
      audience: this.config.get('JWT_AUDIENCE', { infer: true }),
      requiredClaims: ['exp', 'sub'],
      clockTolerance: CLOCK_TOLERANCE_SECONDS,
      // Also makes `iat` required and refuses one in the future.
      maxTokenAge: MAX_TOKEN_AGE_SECONDS,
    });

    const { sub, company, scope = '' } = payload;
    if (typeof sub !== 'string' || !isVisibleLine(sub, MAX_SUBJECT_LENGTH)) {
      throw new TokenRejected('invalid sub claim');
    }
    if (typeof company !== 'string' || !COMPANY_SLUG.test(company)) {
      throw new TokenRejected('invalid company claim');
    }
    if (typeof scope !== 'string') {
      throw new TokenRejected('invalid scope claim');
    }
    return {
      subject: sub,
      company,
      scopes: scope.split(' ').filter(Boolean),
    };
  }
}
