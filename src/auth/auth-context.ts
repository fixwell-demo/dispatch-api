import type { Request } from 'express';

/** Who the request acts for. Set by CompanyGuard. */
export interface AuthContext {
  companyId: string;
}

export type AuthenticatedRequest = Request & { auth?: AuthContext };

/** Development-only: names the company the request acts for. */
export const DEMO_COMPANY_HEADER = 'x-demo-company';
