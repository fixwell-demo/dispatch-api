import { applyDecorators } from '@nestjs/common';
import { ApiResponse } from '@nestjs/swagger';
import { ErrorDto } from './error.dto.js';

const DESCRIPTIONS = {
  400: 'Invalid input',
  401: 'No valid access token',
  403: 'The token lacks a scope this route needs',
  404: 'Not found',
  409: 'Conflicts with existing data',
  429: 'Rate limit exceeded; Retry-After says for how many seconds',
};

/** The OpenAPI error answers of a route or controller. */
export function ApiErrorResponses(...statuses: (keyof typeof DESCRIPTIONS)[]) {
  return applyDecorators(
    ...statuses.map((status) =>
      ApiResponse({
        status,
        description: DESCRIPTIONS[status],
        type: ErrorDto,
      }),
    ),
  );
}
