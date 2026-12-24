import { applyDecorators } from '@nestjs/common';
import { ApiResponse } from '@nestjs/swagger';
import { ErrorDto } from './error.dto.js';

const DESCRIPTIONS = {
  400: 'Invalid input',
  401: 'No valid company',
  404: 'Not found',
  409: 'Conflicts with existing data',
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
