import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { AppModule } from '../src/app.module.js';
import { PrismaService } from '../src/prisma/prisma.service.js';

describe('database query time limit', () => {
  let app: INestApplication | undefined;
  let prisma: PrismaService;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
    prisma = app.get(PrismaService);
  });

  afterAll(async () => {
    await app?.close();
  });

  it('gives up on a slow query and stays usable', async () => {
    const startedAt = Date.now();
    await expect(prisma.$queryRaw`SELECT pg_sleep(8)::text`).rejects.toThrow(
      /timeout/i,
    );
    expect(Date.now() - startedAt).toBeLessThan(7000);

    await expect(prisma.$queryRaw`SELECT 1 AS one`).resolves.toEqual([
      { one: 1 },
    ]);
  }, 15000);
});
