import {
  type ArgumentsHost,
  BadRequestException,
  Catch,
  ConflictException,
  HttpException,
  NotFoundException,
} from '@nestjs/common';
import { BaseExceptionFilter } from '@nestjs/core';
import { Prisma } from '../generated/prisma/client.js';

// PostgreSQL error code. Prisma has no code of its own for it.
const CHECK_VIOLATION = '23514';

function driverCode({ meta }: Prisma.PrismaClientKnownRequestError): unknown {
  const adapterError = meta?.['driverAdapterError'] as
    { cause?: { code?: unknown } } | undefined;
  return adapterError?.cause?.code;
}

// Fixed messages: Prisma's own name tables, columns and values.
function toHttpException(
  error: Prisma.PrismaClientKnownRequestError,
): HttpException | undefined {
  switch (error.code) {
    case 'P2002':
      return new ConflictException('Already exists');
    case 'P2025':
      return new NotFoundException('Not found');
    case 'P2003':
      return new ConflictException('Conflicts with related data');
    default:
      return driverCode(error) === CHECK_VIOLATION
        ? new BadRequestException('Invalid value')
        : undefined;
  }
}

/**
 * Everything it does not map goes to Nest's own handling: an HttpException
 * passes unchanged, anything else is logged and answered with a bare 500.
 */
@Catch()
export class PrismaExceptionFilter extends BaseExceptionFilter {
  override catch(exception: unknown, host: ArgumentsHost): void {
    const mapped =
      exception instanceof Prisma.PrismaClientKnownRequestError
        ? toHttpException(exception)
        : undefined;
    super.catch(mapped ?? exception, host);
  }
}
