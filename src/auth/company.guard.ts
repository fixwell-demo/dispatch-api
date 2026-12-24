import {
  type CanActivate,
  type ExecutionContext,
  ForbiddenException,
  Injectable,
  Logger,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Response } from 'express';
import { errors } from 'jose';
import { PrismaService } from '../prisma/prisma.service.js';
import type { AuthenticatedRequest } from './auth-context.js';
import { IS_PUBLIC_KEY } from './public.decorator.js';
import { REQUIRED_SCOPES_KEY } from './require-scopes.decorator.js';
import {
  MAX_TOKEN_LENGTH,
  TokenRejected,
  TokenVerifier,
  type VerifiedToken,
} from './token-verifier.js';

// Auth scheme names are case-insensitive.
const BEARER = /^Bearer ([^\s]+)$/i;

// Library messages can quote the token's header, so only the code is kept.
function reasonFor(error: unknown): string {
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

/**
 * Every route that is not `@Public()` needs a valid access token. Its company
 * claim picks the tenant and its scopes must cover `@RequireScopes()`, which
 * every such route has to declare.
 */
@Injectable()
export class CompanyGuard implements CanActivate {
  private readonly logger = new Logger(CompanyGuard.name);

  constructor(
    private readonly reflector: Reflector,
    private readonly tokens: TokenVerifier,
    private readonly prisma: PrismaService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const targets = [context.getHandler(), context.getClass()];
    const isPublic = this.reflector.getAllAndOverride<boolean | undefined>(
      IS_PUBLIC_KEY,
      targets,
    );
    if (isPublic) return true;

    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const token = await this.authenticate(context, request);
    const company = await this.prisma.company.findUnique({
      where: { slug: token.company },
      select: { id: true },
    });
    if (!company) this.refuse(context, 'unknown company');

    request.auth = {
      companyId: company.id,
      subject: token.subject,
      scopes: token.scopes,
    };

    const required = this.reflector.getAllAndMerge<string[]>(
      REQUIRED_SCOPES_KEY,
      targets,
    );
    // A route that names no scope is a mistake, not one open to every token.
    if (
      required.length === 0 ||
      !required.every((scope) => token.scopes.includes(scope))
    ) {
      throw new ForbiddenException('Forbidden');
    }
    return true;
  }

  private async authenticate(
    context: ExecutionContext,
    request: AuthenticatedRequest,
  ): Promise<VerifiedToken> {
    // `headers` keeps only the first of a repeated Authorization header.
    const values = request.headersDistinct['authorization'] ?? [];
    const token =
      values.length === 1 ? BEARER.exec(values[0] ?? '')?.[1] : undefined;
    if (!token || token.length > MAX_TOKEN_LENGTH) {
      this.refuse(context, 'no usable Authorization header');
    }
    try {
      return await this.tokens.verify(token);
    } catch (error) {
      this.refuse(context, reasonFor(error));
    }
  }

  // One answer whatever the reason: the caller learns nothing from it.
  private refuse(context: ExecutionContext, reason: string): never {
    this.logger.debug(`Request refused: ${reason}`);
    context
      .switchToHttp()
      .getResponse<Response>()
      .setHeader('WWW-Authenticate', 'Bearer');
    throw new UnauthorizedException();
  }
}
