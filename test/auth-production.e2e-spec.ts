// Separate file on purpose: ConfigModule reads the environment when AppModule
// is first imported, and each test file gets its own module registry.
import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { TECHNICIAN_IDS } from '../src/seed/data.js';
import { seed } from '../src/seed/seed.js';
import { asCompany, createTestApp } from './helpers/app.js';

describe('authentication in production', () => {
  const previousNodeEnv = process.env['NODE_ENV'];
  let app: NestExpressApplication;

  beforeAll(async () => {
    process.env['NODE_ENV'] = 'production';
    const testApp = await createTestApp();
    app = testApp.app;
    // With no company in the database the header would be refused anyway.
    await seed(testApp.prisma);
  });

  afterAll(async () => {
    await app?.close();
    process.env['NODE_ENV'] = previousNodeEnv;
  });

  const http = () => request(app.getHttpServer());

  it('refuses the development header', async () => {
    await http().get('/technicians').set(asCompany('fixwell')).expect(401);
    await http().get('/technicians').expect(401);
  });

  it('refuses writes', async () => {
    const id = TECHNICIAN_IDS.fixwell.plumber;
    await http()
      .post('/technicians')
      .set(asCompany('fixwell'))
      .send({})
      .expect(401);
    await http()
      .patch(`/technicians/${id}`)
      .set(asCompany('fixwell'))
      .send({ name: 'Taken Over' })
      .expect(401);
  });

  it('keeps the public routes open', async () => {
    await http().get('/health').expect(200);
    await http().get('/docs-json').expect(200);
    await http().get('/docs').expect(200);
  });
});
