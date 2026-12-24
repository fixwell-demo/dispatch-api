import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import request from 'supertest';

const ALLOWED = 'https://app.fixwelldemo.com';

describe('HTTP baseline', () => {
  const previousOrigins = process.env['CORS_ORIGINS'];
  let app: NestExpressApplication;

  beforeAll(async () => {
    process.env['CORS_ORIGINS'] = ALLOWED;
    // Imported after the variable is set: ConfigModule reads it on import.
    const { AppModule } = await import('../src/app.module.js');
    const { configureApp } = await import('../src/app.setup.js');
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleRef.createNestApplication<NestExpressApplication>();
    configureApp(app);
    await app.init();
  });

  afterAll(async () => {
    await app?.close();
    if (previousOrigins === undefined) {
      delete process.env['CORS_ORIGINS'];
    } else {
      process.env['CORS_ORIGINS'] = previousOrigins;
    }
  });

  const http = () => request(app.getHttpServer());

  it('sends the security and no-index headers', async () => {
    const res = await http().get('/health');
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['x-robots-tag']).toBe('noindex, nofollow, noarchive');
    expect(res.headers).not.toHaveProperty('x-powered-by');
  });

  it('answers unknown routes with a JSON 404', async () => {
    const res = await http().get('/nope');
    expect(res.status).toBe(404);
    expect(res.type).toBe('application/json');
    expect(res.headers['x-robots-tag']).toBe('noindex, nofollow, noarchive');
    expect(res.body).toMatchObject({ statusCode: 404 });
  });

  it('echoes an allowed origin', async () => {
    const res = await http().get('/health').set('Origin', ALLOWED);
    expect(res.headers['access-control-allow-origin']).toBe(ALLOWED);
  });

  it('gives another origin no CORS header', async () => {
    const res = await http()
      .get('/health')
      .set('Origin', 'https://evil.example');
    expect(res.headers).not.toHaveProperty('access-control-allow-origin');
  });

  it('serves a request without an Origin, with no CORS header', async () => {
    const res = await http().get('/health');
    expect(res.status).toBe(200);
    expect(res.headers).not.toHaveProperty('access-control-allow-origin');
  });

  it('answers malformed JSON with a 400 and no stack', async () => {
    const res = await http()
      .post('/health')
      .set('Content-Type', 'application/json')
      .send('{"a":');
    expect(res.status).toBe(400);
    expect(res.type).toBe('application/json');
    expect(res.headers['x-robots-tag']).toBe('noindex, nofollow, noarchive');
    expect(res.body).not.toHaveProperty('stack');
  });
});
