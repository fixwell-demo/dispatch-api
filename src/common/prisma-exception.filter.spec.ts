import { jest } from '@jest/globals';
import {
  type ArgumentsHost,
  type HttpServer,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '../generated/prisma/client.js';
import { PrismaExceptionFilter } from './prisma-exception.filter.js';

const prismaError = (code: string, meta?: Record<string, unknown>) =>
  new Prisma.PrismaClientKnownRequestError(
    'Invalid `prisma.technician.update()` invocation: secret detail',
    { code, clientVersion: 'test', meta },
  );

const driverError = (code: string) =>
  prismaError('P2039', { driverAdapterError: { cause: { code } } });

describe('PrismaExceptionFilter', () => {
  const reply =
    jest.fn<(res: unknown, body: unknown, status: number) => void>();
  const filter = new PrismaExceptionFilter({
    reply,
    end: jest.fn(),
    isHeadersSent: () => false,
  } as unknown as HttpServer);
  const host = { getArgByIndex: () => ({}) } as unknown as ArgumentsHost;

  beforeEach(() => {
    reply.mockReset();
    jest.spyOn(Logger.prototype, 'error').mockImplementation(() => {});
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  const answer = (error: unknown) => {
    filter.catch(error, host);
    expect(reply).toHaveBeenCalledTimes(1);
    const [, body, status] = reply.mock.calls[0];
    expect(JSON.stringify(body)).not.toMatch(/prisma|secret/i);
    return { body, status };
  };

  it.each([
    [prismaError('P2002'), 409, 'Already exists', 'Conflict'],
    [prismaError('P2025'), 404, 'Not found', 'Not Found'],
    [prismaError('P2003'), 409, 'Conflicts with related data', 'Conflict'],
    [driverError('23514'), 400, 'Invalid value', 'Bad Request'],
  ])('maps %#', (error, statusCode, message, name) => {
    expect(answer(error)).toEqual({
      status: statusCode,
      body: { statusCode, message, error: name },
    });
  });

  it.each([
    new Error('secret connection string'),
    prismaError('P2024'),
    driverError('22021'),
  ])('answers 500 with no detail and logs: %#', (error) => {
    const log = jest.spyOn(Logger.prototype, 'error');
    expect(answer(error)).toEqual({
      status: 500,
      body: { statusCode: 500, message: 'Internal server error' },
    });
    expect(log).toHaveBeenCalledTimes(1);
  });

  it('leaves an HttpException as it is', () => {
    expect(answer(new NotFoundException('No such thing'))).toEqual({
      status: 404,
      body: { statusCode: 404, message: 'No such thing', error: 'Not Found' },
    });
  });
});
