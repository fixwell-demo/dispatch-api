import type { Request } from 'express';

/** Who the request acts for. Set by CompanyGuard. */
export interface AuthContext {
  companyId: string;
  /** The token's `sub`. */
  subject: string;
  scopes: readonly string[];
}

export type AuthenticatedRequest = Request & { auth?: AuthContext };
