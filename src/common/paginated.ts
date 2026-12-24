import { applyDecorators, type Type } from '@nestjs/common';
import { ApiExtraModels, ApiOkResponse, getSchemaPath } from '@nestjs/swagger';

export interface Paginated<T> {
  data: T[];
  /** Matching rows before `limit` and `offset`. */
  total: number;
  limit: number;
  offset: number;
}

/** The OpenAPI response of a route returning `Paginated<model>`. */
export function ApiPaginatedResponse(model: Type) {
  return applyDecorators(
    ApiExtraModels(model),
    ApiOkResponse({
      schema: {
        type: 'object',
        required: ['data', 'total', 'limit', 'offset'],
        properties: {
          data: { type: 'array', items: { $ref: getSchemaPath(model) } },
          total: { type: 'integer' },
          limit: { type: 'integer' },
          offset: { type: 'integer' },
        },
      },
    }),
  );
}
