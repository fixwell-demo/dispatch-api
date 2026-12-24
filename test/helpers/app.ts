import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { configureApp } from '../../src/app.setup.js';
import { setupOpenApi } from '../../src/openapi.js';
import { PrismaService } from '../../src/prisma/prisma.service.js';
import { signToken } from './tokens.js';

/** The app wired as `main.ts` wires it. */
export async function createTestApp(): Promise<{
  app: NestExpressApplication;
  prisma: PrismaService;
}> {
  // Imported here so that a test file can set the environment first:
  // ConfigModule reads it when AppModule is first imported.
  const { AppModule } = await import('../../src/app.module.js');
  const moduleRef = await Test.createTestingModule({
    imports: [AppModule],
  }).compile();
  const app = moduleRef.createNestApplication<NestExpressApplication>();
  configureApp(app);
  setupOpenApi(app);
  await app.init();
  return { app, prisma: app.get(PrismaService) };
}

/** The headers that make a request act for a company. */
export async function asCompany(
  slug: string,
  { scopes = ['dispatch:read', 'dispatch:write'] } = {},
): Promise<Record<string, string>> {
  const token = await signToken({ company: slug, scope: scopes.join(' ') });
  return { authorization: `Bearer ${token}` };
}
