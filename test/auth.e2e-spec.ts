import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import type { PrismaService } from '../src/prisma/prisma.service.js';
import { JOB_IDS } from '../src/seed/data.js';
import { seed } from '../src/seed/seed.js';
import { asCompany, createTestApp, resetRateLimits } from './helpers/app.js';
import { job, READS, technician, WRITES } from './helpers/routes.js';
import {
  forgedTokens,
  refusedClaimTokens,
  signToken,
} from './helpers/tokens.js';

describe('authentication and scopes', () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;

  beforeAll(async () => {
    ({ app, prisma } = await createTestApp());
  });

  beforeEach(async () => {
    resetRateLimits(app);
    await seed(prisma);
  });

  afterAll(async () => {
    await app?.close();
  });

  const http = () => request(app.getHttpServer());
  const bearer = (token: string) => ({ authorization: `Bearer ${token}` });
  const rows = async () => ({
    technicians: await prisma.technician.findMany({ orderBy: { id: 'asc' } }),
    jobs: await prisma.job.findMany({ orderBy: { id: 'asc' } }),
  });

  /** Every protected route answers the same 401 and nothing changes. */
  const expectRefused = async (
    label: string,
    headers: Record<string, string | string[]>,
  ) => {
    resetRateLimits(app);
    const before = await rows();
    const calls = [
      ...READS.map((path) => http().get(path).set(headers)),
      ...WRITES.map(([method, path, body]) =>
        http()[method](path).set(headers).send(body),
      ),
    ];
    for (const res of await Promise.all(calls)) {
      expect({
        label,
        status: res.status,
        body: res.body as unknown,
        challenge: res.headers['www-authenticate'],
      }).toEqual({
        label,
        status: 401,
        body: { statusCode: 401, message: 'Unauthorized' },
        challenge: 'Bearer',
      });
    }
    await expect(rows()).resolves.toEqual(before);
  };

  it('accepts a valid token on every route', async () => {
    const headers = await asCompany('fixwell');
    for (const path of READS) {
      await http().get(path).set(headers).expect(200);
    }
    for (const [method, path, body] of WRITES) {
      const res = await http()[method](path).set(headers).send(body);
      expect([method, path, res.status < 300]).toEqual([method, path, true]);
    }
  });

  it('refuses forged tokens', async () => {
    for (const [label, token] of await forgedTokens()) {
      await expectRefused(label, bearer(token));
    }
  });

  it('refuses bad claims', async () => {
    for (const [label, token] of await refusedClaimTokens()) {
      await expectRefused(label, bearer(token));
    }
  });

  it('refuses a company that does not exist', async () => {
    await expectRefused('unknown company', await asCompany('nobody'));
  });

  it('refuses a missing or malformed Authorization header', async () => {
    const token = await signToken();
    await expectRefused('no header', {});
    await expectRefused('another scheme', { authorization: 'Basic x' });
    await expectRefused('no scheme', { authorization: token });
    await expectRefused('no token', { authorization: 'Bearer' });
    await expectRefused('two headers', {
      authorization: [`Bearer ${token}`, `Bearer ${token}`],
    });
    await expectRefused('over-long', bearer('a'.repeat(5000)));
  });

  it('takes the Bearer scheme in any case', async () => {
    const token = await signToken();
    for (const scheme of ['bearer', 'BEARER']) {
      await http()
        .get('/jobs')
        .set({ authorization: `${scheme} ${token}` })
        .expect(200);
    }
  });

  it('ignores the former development header', async () => {
    await expectRefused('header', { 'x-demo-company': 'fixwell' });
  });

  it('lets a read-only token read and not write', async () => {
    const headers = await asCompany('fixwell', { scopes: ['dispatch:read'] });
    for (const path of READS) {
      await http().get(path).set(headers).expect(200);
    }
    const before = await rows();
    for (const [method, path, body] of WRITES) {
      const res = await http()[method](path).set(headers).send(body);
      expect([method, path, res.status]).toEqual([method, path, 403]);
      expect(res.body).toEqual({
        statusCode: 403,
        message: 'Forbidden',
        error: 'Forbidden',
      });
    }
    await expect(rows()).resolves.toEqual(before);
  });

  it.each([[[]], [['dispatch:write']], [['dispatch:admin']]])(
    'refuses reads and writes with scopes %j',
    async (scopes) => {
      const headers = await asCompany('fixwell', { scopes });
      const before = await rows();
      for (const path of READS) {
        await http().get(path).set(headers).expect(403);
      }
      for (const [method, path, body] of WRITES) {
        await http()[method](path).set(headers).send(body).expect(403);
      }
      await expect(rows()).resolves.toEqual(before);
    },
  );

  it('keeps one company out of another company’s rows', async () => {
    const headers = await asCompany('harbourline');
    const before = await rows();
    for (const path of [`/technicians/${technician}`, `/jobs/${job}`]) {
      await http().get(path).set(headers).expect(404);
    }
    for (const [method, path, body] of WRITES) {
      // The two creating routes have no other company's row to aim at.
      if (path === '/technicians' || path === '/jobs') continue;
      const res = await http()[method](path).set(headers).send(body);
      expect([method, path, res.status]).toEqual([method, path, 404]);
    }
    await expect(rows()).resolves.toEqual(before);
    const listed = await http().get('/jobs?limit=100').set(headers).expect(200);
    const ids = (listed.body as { data: { id: string }[] }).data.map(
      (row) => row.id,
    );
    expect(ids).toContain(JOB_IDS.harbourline.unassigned);
    expect(ids).not.toContain(job);
  });

  it('keeps the public routes open', async () => {
    await http().get('/health').expect(200);
    await http().get('/docs-json').expect(200);
    await http().get('/docs').expect(200);
  });
});
