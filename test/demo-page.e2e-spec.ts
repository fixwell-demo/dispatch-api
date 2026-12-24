import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { createTestApp } from './helpers/app.js';

const TILES = 'https://tile.openstreetmap.org';

describe('the demo page', () => {
  let app: NestExpressApplication;

  beforeAll(async () => {
    ({ app } = await createTestApp());
  });

  afterAll(async () => {
    await app?.close();
  });

  const get = (path: string) => request(app.getHttpServer()).get(path);

  it('is served without a token, never cached and not indexed', async () => {
    const res = await get('/demo/').expect(200);
    expect(res.headers['content-type']).toMatch(/^text\/html/);
    expect(res.headers['cache-control']).toBe('no-cache');
    expect(res.headers['x-robots-tag']).toBe('noindex, nofollow, noarchive');
    expect(res.text).toContain('Fictional company, demo data');
    await get('/demo').expect(301).expect('location', '/demo/');
  });

  it.each([
    '/demo/app.js',
    '/demo/styles.css',
    '/demo/vendor/leaflet/leaflet-src.esm.js',
    '/demo/vendor/leaflet/leaflet.css',
  ])('serves %s with a short cache time', async (path) => {
    const res = await get(path).expect(200);
    expect(res.headers['cache-control']).toBe('public, max-age=300');
  });

  it('lets images, and nothing else, come from the tile server', async () => {
    const policy = (await get('/demo/')).headers['content-security-policy'];
    const usual = (await get('/health')).headers['content-security-policy'];
    expect(usual).not.toContain(TILES);
    expect(policy!.split(';').sort()).toEqual(
      usual!
        .replace("img-src 'self' data:", `img-src 'self' data: ${TILES}`)
        .split(';')
        .sort(),
    );
  });

  it.each([
    '/demo/.env',
    '/demo/vendor/leaflet/',
    '/demo/vendor/leaflet/images/',
    '/demo/vendor/leaflet/..%2fpackage.json',
    '/demo/%2e%2e/%2e%2e/package.json',
  ])('serves nothing at %s', async (path) => {
    const res = await get(path);
    expect(res.status).toBeGreaterThanOrEqual(400);
  });
});
