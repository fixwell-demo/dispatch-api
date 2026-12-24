import {
  type CanActivate,
  type ExecutionContext,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Reflector } from '@nestjs/core';
import type { Env } from '../config/env.js';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  type AuthenticatedRequest,
  DEMO_COMPANY_HEADER,
} from './auth-context.js';
import { IS_PUBLIC_KEY } from './public.decorator.js';

const SLUG = /^[a-z0-9-]{1,40}$/;

// The header is a stand-in that anyone can set, so it is taken only in these
// environments and every other one refuses all non-public routes. The next
// slice replaces the header with token verification.
const HEADER_ENVIRONMENTS: readonly Env['NODE_ENV'][] = ['development', 'test'];

@Injectable()
export class CompanyGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly config: ConfigService<Env, true>,
    private readonly prisma: PrismaService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean | undefined>(
      IS_PUBLIC_KEY,
      [context.getHandler(), context.getClass()],
    );
    if (isPublic) return true;

    const nodeEnv = this.config.get('NODE_ENV', { infer: true });
    if (!HEADER_ENVIRONMENTS.includes(nodeEnv)) {
      throw new UnauthorizedException();
    }

    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const slug = request.headers[DEMO_COMPANY_HEADER];
    if (typeof slug !== 'string' || !SLUG.test(slug)) {
      throw new UnauthorizedException();
    }
    const company = await this.prisma.company.findUnique({
      where: { slug },
      select: { id: true },
    });
    if (!company) throw new UnauthorizedException();

    request.auth = { companyId: company.id };
    return true;
  }
}
