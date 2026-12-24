import {
  BadRequestException,
  type CanActivate,
  type ExecutionContext,
  Injectable,
  NotFoundException,
  type RawBodyRequest,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Request } from 'express';
import type { Env } from '../config/env.js';
import { verify } from './signature.js';

// The parser's own message would quote the body.
function parseObject(body: Buffer): object {
  let value: unknown;
  try {
    value = JSON.parse(body.toString('utf8'));
  } catch {
    value = undefined;
  }
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new BadRequestException('The body must be a JSON object');
  }
  return value;
}

/**
 * The authentication of an inbound event. A guard, so that nothing of the body
 * is parsed, validated or looked up before the signature holds.
 */
@Injectable()
export class InboundSignatureGuard implements CanActivate {
  constructor(private readonly config: ConfigService<Env, true>) {}

  canActivate(context: ExecutionContext): boolean {
    const secret = this.config.get('INBOUND_HMAC_SECRET', { infer: true });
    if (!secret) throw new NotFoundException();
    const request = context
      .switchToHttp()
      .getRequest<RawBodyRequest<Request>>();
    const { headers, rawBody } = request;
    // One answer whatever is wrong.
    if (!rawBody || verify(secret, headers, rawBody, Date.now()) !== 'ok') {
      throw new UnauthorizedException();
    }
    request.body = parseObject(rawBody);
    return true;
  }
}
