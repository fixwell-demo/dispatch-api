import {
  createParamDecorator,
  type ExecutionContext,
  InternalServerErrorException,
} from '@nestjs/common';
import type { AuthenticatedRequest } from './auth-context.js';

/** The caller's company id. Every query on company data filters by it. */
export const CompanyId = createParamDecorator(
  (_data: unknown, context: ExecutionContext): string => {
    const { auth } = context.switchToHttp().getRequest<AuthenticatedRequest>();
    // Only reachable by using this on a @Public() route. Failing matters:
    // Prisma ignores an undefined filter and would return every company's rows.
    if (!auth) throw new InternalServerErrorException();
    return auth.companyId;
  },
);
