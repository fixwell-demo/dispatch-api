import { jest } from '@jest/globals';
import {
  type ExecutionContext,
  ForbiddenException,
  Logger,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { AuthenticatedRequest } from './auth-context.js';
import { CompanyGuard } from './company.guard.js';
import { Public } from './public.decorator.js';
import { RequireScopes } from './require-scopes.decorator.js';
import type { TokenVerifier, VerifiedToken } from './token-verifier.js';

@RequireScopes('dispatch:read')
class Routes {
  @Public()
  open(): void {}

  closed(): void {}

  @RequireScopes('dispatch:write')
  write(): void {}
}

class Unscoped {
  bare(): void {}

  @RequireScopes()
  empty(): void {}
}

const COMPANY_ID = '0193f000-0000-7000-8000-000000000001';

describe('CompanyGuard', () => {
  const findUnique =
    jest.fn<
      (args: { where: { slug: string } }) => Promise<{ id: string } | null>
    >();
  const verify = jest.fn<(token: string) => Promise<VerifiedToken>>();
  const setHeader = jest.fn<(name: string, value: string) => void>();

  const verified = (changes: Partial<VerifiedToken> = {}): VerifiedToken => ({
    subject: 'tester@example.com',
    company: 'fixwell',
    scopes: ['dispatch:read'],
    expiresAt: new Date(Date.now() + 60_000),
    ...changes,
  });

  beforeEach(() => {
    findUnique.mockReset();
    findUnique.mockImplementation(async ({ where }) =>
      where.slug === 'fixwell' ? { id: COMPANY_ID } : null,
    );
    verify.mockReset();
    verify.mockImplementation(async (token) => {
      if (token !== 'good') throw new Error('secret detail');
      return verified();
    });
    setHeader.mockReset();
    jest.spyOn(Logger.prototype, 'debug').mockImplementation(() => {});
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  const run = (
    authorization: string | string[] | undefined,
    handler: keyof Routes = 'closed',
    target: { type: object; method: () => void } = {
      type: Routes,
      method: Routes.prototype[handler],
    },
  ) => {
    const values =
      typeof authorization === 'string' ? [authorization] : authorization;
    const request = {
      headersDistinct: values ? { authorization: values } : {},
    } as unknown as AuthenticatedRequest;
    const context = {
      getType: () => 'http',
      getHandler: () => target.method,
      getClass: () => target.type,
      switchToHttp: () => ({
        getRequest: () => request,
        getResponse: () => ({ setHeader }),
      }),
    } as unknown as ExecutionContext;
    const guard = new CompanyGuard(
      new Reflector(),
      { verify } as unknown as TokenVerifier,
      { company: { findUnique } } as unknown as PrismaService,
    );
    return { request, result: guard.canActivate(context) };
  };

  const expectUnauthorized = async (result: Promise<boolean>) => {
    await expect(result).rejects.toThrow(UnauthorizedException);
    expect(setHeader).toHaveBeenCalledWith('WWW-Authenticate', 'Bearer');
  };

  it.each(['ws', 'rpc'])('leaves a %s context alone', async (type) => {
    const context = { getType: () => type } as unknown as ExecutionContext;
    const guard = new CompanyGuard(
      new Reflector(),
      { verify } as unknown as TokenVerifier,
      { company: { findUnique } } as unknown as PrismaService,
    );
    await expect(guard.canActivate(context)).resolves.toBe(true);
    expect(verify).not.toHaveBeenCalled();
  });

  it('lets a public route through without a header', async () => {
    await expect(run(undefined, 'open').result).resolves.toBe(true);
    expect(verify).not.toHaveBeenCalled();
    expect(findUnique).not.toHaveBeenCalled();
  });

  it.each([
    ['no header', undefined],
    ['another scheme', 'Basic x'],
    ['no token', 'Bearer'],
    ['an empty token', 'Bearer '],
    ['two words', 'Bearer good extra'],
    ['two spaces', 'bearer  good'],
    ['a tab', 'Bearer\tgood'],
    ['an over-long token', `Bearer ${'a'.repeat(4097)}`],
    ['two headers', ['Bearer good', 'Bearer good']],
  ])('refuses %s without verifying', async (_label, header) => {
    const { request, result } = run(header);
    await expectUnauthorized(result);
    expect(verify).not.toHaveBeenCalled();
    expect(findUnique).not.toHaveBeenCalled();
    expect(request.auth).toBeUndefined();
  });

  it('refuses an invalid token, logging the reason at debug only', async () => {
    const debug = jest.spyOn(Logger.prototype, 'debug');
    const { request, result } = run('Bearer some.bad.token');
    await expectUnauthorized(result);
    expect(request.auth).toBeUndefined();
    expect(findUnique).not.toHaveBeenCalled();
    expect(debug).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(debug.mock.calls)).not.toMatch(/some\.bad|secret/);
  });

  it('refuses a valid token for an unknown company', async () => {
    verify.mockResolvedValue(verified({ company: 'nobody' }));
    const { request, result } = run('Bearer good');
    await expectUnauthorized(result);
    expect(request.auth).toBeUndefined();
  });

  it('puts the company, subject and scopes on the request', async () => {
    const { request, result } = run('Bearer good');
    await expect(result).resolves.toBe(true);
    expect(request.auth).toEqual({
      companyId: COMPANY_ID,
      subject: 'tester@example.com',
      scopes: ['dispatch:read'],
    });
  });

  // The class asks for read, the handler for write: both are needed.
  it.each([
    [[], 'closed'],
    [['dispatch:write'], 'closed'],
    [['dispatch:read'], 'write'],
    [['dispatch:write'], 'write'],
  ] as const)('refuses scopes %j on %s', async (scopes, handler) => {
    verify.mockResolvedValue(verified({ scopes: [...scopes] }));
    await expect(run('Bearer good', handler).result).rejects.toThrow(
      ForbiddenException,
    );
  });

  it.each(['bare', 'empty'] as const)(
    'refuses a route that names no scope (%s)',
    async (name) => {
      verify.mockResolvedValue(
        verified({ scopes: ['dispatch:read', 'dispatch:write'] }),
      );
      const target = { type: Unscoped, method: Unscoped.prototype[name] };
      await expect(run('Bearer good', 'closed', target).result).rejects.toThrow(
        ForbiddenException,
      );
    },
  );

  it.each(['bearer good', 'BEARER good', 'bEaReR good'])(
    'takes the scheme in any case (%s)',
    async (header) => {
      await expect(run(header).result).resolves.toBe(true);
      expect(verify).toHaveBeenCalledWith('good');
    },
  );

  it('allows a write with both scopes', async () => {
    verify.mockResolvedValue(
      verified({ scopes: ['dispatch:read', 'dispatch:write'] }),
    );
    await expect(run('Bearer good', 'write').result).resolves.toBe(true);
  });
});
