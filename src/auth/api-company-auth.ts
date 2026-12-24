import { applyDecorators } from '@nestjs/common';
import { ApiSecurity } from '@nestjs/swagger';
import { ApiErrorResponses } from '../common/api-error-responses.js';
import { DEMO_COMPANY_HEADER } from './auth-context.js';

/** How the OpenAPI document describes authentication. */
export const COMPANY_SECURITY = {
  name: 'demo-company',
  scheme: {
    type: 'apiKey',
    in: 'header',
    name: DEMO_COMPANY_HEADER,
    description:
      'Company slug, for example "fixwell". Development only: refused in production.',
  },
} as const;

/** Put on every controller that needs a company. */
export const ApiCompanyAuth = () =>
  applyDecorators(ApiSecurity(COMPANY_SECURITY.name), ApiErrorResponses(401));
