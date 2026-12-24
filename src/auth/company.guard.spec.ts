import { jest } from '@jest/globals';
import { type ExecutionContext, UnauthorizedException } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import { Reflector } from '@nestjs/core';
import type { Env } from '../config/env.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { AuthenticatedRequest } from './auth-context.js';
import { CompanyGuard } from './company.guard.js';
import { Public } from './public.decorator.js';

class Routes {
  @Public()
  open(): void {}

  closed(): void {}
}

const COMPANY_ID = '0193f000-0000-7000-8000-000000000001';

describe('CompanyGuard', () => {
  const findUnique =
    jest.fn<
      (args: { where: { slug: string } }) => Promise<{ id: string } | null>
    >();

  beforeEach(() => {
    findUnique.mockReset();
    findUnique.mockImplementation(async ({ where }) =>
      where.slug === 'fixwell' ? { id: COMPANY_ID } : null,
    );
  });

  const run = (
    header: string | undefined,
    options: { nodeEnv?: Env['NODE_ENV']; handler?: keyof Routes } = {},
  ) => {
    const { handler = 'closed' } = options;
    const nodeEnv = 'nodeEnv' in options ? options.nodeEnv : 'development';
    const request = {
      headers: header === undefined ? {} : { 'x-demo-company': header },
    } as unknown as AuthenticatedRequest;
    const context = {
      getHandler: () => Routes.prototype[handler],
      getClass: () => Routes,
      switchToHttp: () => ({ getRequest: () => request }),
    } as unknown as ExecutionContext;
    const guard = new CompanyGuard(
      new Reflector(),
      { get: () => nodeEnv } as unknown as ConfigService<Env, true>,
      { company: { findUnique } } as unknown as PrismaService,
    );
    return { request, result: guard.canActivate(context) };
  };

  it('lets a public route through without a header', async () => {
    const { result } = run(undefined, {
      handler: 'open',
      nodeEnv: 'production',
    });
    await expect(result).resolves.toBe(true);
    expect(findUnique).not.toHaveBeenCalled();
  });

  it('rejects everything in production, valid header or not', async () => {
    const { request, result } = run('fixwell', { nodeEnv: 'production' });
    await expect(result).rejects.toThrow(UnauthorizedException);
    expect(request.auth).toBeUndefined();
    expect(findUnique).not.toHaveBeenCalled();
  });

  // An allow-list: only the two named environments take the header.
  it.each([undefined, '', 'staging', 'Development'])(
    'rejects the header when the environment is %j',
    async (value) => {
      const { result } = run('fixwell', {
        nodeEnv: value as Env['NODE_ENV'],
      });
      await expect(result).rejects.toThrow(UnauthorizedException);
    },
  );

  it('takes the header in test', async () => {
    await expect(run('fixwell', { nodeEnv: 'test' }).result).resolves.toBe(
      true,
    );
  });

  it.each([
    ['no', undefined],
    ['an empty', ''],
    ['a malformed', "'; drop"],
    ['an upper-case', 'Fixwell'],
    ['an over-long', 'a'.repeat(41)],
  ])('rejects %s header without a lookup', async (_label, header) => {
    await expect(run(header).result).rejects.toThrow(UnauthorizedException);
    expect(findUnique).not.toHaveBeenCalled();
  });

  it('rejects an unknown slug', async () => {
    await expect(run('nobody').result).rejects.toThrow(UnauthorizedException);
  });

  it('puts the company id on the request for a known slug', async () => {
    const { request, result } = run('fixwell');
    await expect(result).resolves.toBe(true);
    expect(request.auth).toEqual({ companyId: COMPANY_ID });
  });
});
