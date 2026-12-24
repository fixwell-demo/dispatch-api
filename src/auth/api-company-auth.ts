import { applyDecorators } from '@nestjs/common';
import { ApiSecurity } from '@nestjs/swagger';
import { ApiErrorResponses } from '../common/api-error-responses.js';

/** How the OpenAPI document describes authentication. */
export const COMPANY_SECURITY = {
  name: 'bearer',
  scheme: {
    type: 'http',
    scheme: 'bearer',
    bearerFormat: 'JWT',
    description:
      'ES256 access token. Its company claim selects the data; reading needs the dispatch:read scope, writing dispatch:write as well.',
  },
} as const;

/** Put on every controller that needs a company. */
export const ApiCompanyAuth = () =>
  applyDecorators(
    ApiSecurity(COMPANY_SECURITY.name),
    ApiErrorResponses(401, 403, 429),
  );
