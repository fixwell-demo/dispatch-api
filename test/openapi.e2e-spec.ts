import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { createTestApp } from './helpers/app.js';

interface ErrorResponse {
  description?: string;
  content?: { 'application/json': { schema: { $ref?: string } } };
}

interface Document {
  info: { title: string; description: string };
  paths: Record<
    string,
    Record<
      string,
      {
        description?: string;
        security?: object[];
        responses: Record<string, ErrorResponse>;
      }
    >
  >;
  components: {
    schemas: Record<string, { properties: Record<string, unknown> }>;
    securitySchemes: Record<string, unknown>;
  };
}

describe('OpenAPI', () => {
  let app: NestExpressApplication;

  beforeAll(async () => {
    ({ app } = await createTestApp());
  });

  afterAll(async () => {
    await app?.close();
  });

  const http = () => request(app.getHttpServer());

  it('serves the document without authentication', async () => {
    const res = await http().get('/docs-json');
    expect(res.status).toBe(200);
    const document = res.body as Document;
    expect(document.info.title).toBe('Fixwell dispatch API');
    expect(document.info.description).toMatch(
      /^Fictional company, demo data\./,
    );
    expect(Object.keys(document.paths)).toEqual(
      expect.arrayContaining([
        '/technicians',
        '/technicians/{id}',
        '/jobs',
        '/jobs/{id}',
        '/jobs/{id}/assign',
        '/jobs/{id}/status',
      ]),
    );
    expect(document.components.securitySchemes).toEqual({
      'demo-company': expect.objectContaining({
        type: 'apiKey',
        in: 'header',
        name: 'x-demo-company',
      }),
    });
    expect(document.paths['/technicians']?.['get']?.security).toEqual([
      { 'demo-company': [] },
    ]);
    expect(document.paths['/health']?.['get']?.security).toBeUndefined();
    const { schemas } = document.components;
    expect(Object.keys(schemas['TechnicianDto']?.properties ?? {})).toEqual([
      'id',
      'name',
      'email',
      'phone',
      'trades',
      'status',
      'position',
      'base',
      'createdAt',
      'updatedAt',
    ]);
    for (const name of ['CreateTechnicianDto', 'UpdateTechnicianDto']) {
      expect(schemas).toHaveProperty(name);
    }
    expect(Object.keys(schemas['JobDto']?.properties ?? {})).toEqual([
      'id',
      'reference',
      'title',
      'trade',
      'customerName',
      'address',
      'location',
      'status',
      'technician',
      'scheduledStart',
      'durationMinutes',
      'createdAt',
      'updatedAt',
    ]);
    expect(document.paths['/jobs']?.['get']?.security).toEqual([
      { 'demo-company': [] },
    ]);
  });

  it.each([
    ['/jobs/{id}/assign', 'post'],
    ['/jobs/{id}/status', 'post'],
  ])('documents %s %s as answering 200', async (path, method) => {
    const document = (await http().get('/docs-json')).body as Document;
    const responses = document.paths[path]?.[method]?.responses ?? {};
    expect(Object.keys(responses).filter((s) => s < '400')).toEqual(['200']);
  });

  it.each([
    ['/technicians', 'get', ['400', '401']],
    ['/technicians', 'post', ['400', '401', '409']],
    ['/technicians/{id}', 'get', ['400', '401', '404']],
    ['/technicians/{id}', 'patch', ['400', '401', '404', '409']],
    ['/jobs', 'get', ['400', '401']],
    ['/jobs', 'post', ['400', '401', '409']],
    ['/jobs/{id}', 'get', ['400', '401', '404']],
    ['/jobs/{id}', 'patch', ['400', '401', '404', '409']],
    ['/jobs/{id}/assign', 'post', ['400', '401', '404', '409']],
    ['/jobs/{id}/status', 'post', ['400', '401', '404', '409']],
  ])('documents the errors of %s %s', async (path, method, statuses) => {
    const document = (await http().get('/docs-json')).body as Document;
    const responses = document.paths[path]?.[method]?.responses ?? {};
    expect(Object.keys(responses).filter((s) => s >= '400')).toEqual(statuses);
    for (const status of statuses) {
      // The refused status change also lists what would be allowed.
      const dto =
        path === '/jobs/{id}/status' && status === '409'
          ? 'StatusConflictDto'
          : 'ErrorDto';
      expect(responses[status]?.content?.['application/json'].schema).toEqual({
        $ref: `#/components/schemas/${dto}`,
      });
    }
    expect(document.components.schemas['ErrorDto']?.properties).toEqual({
      statusCode: expect.objectContaining({ type: 'integer' }),
      message: {
        oneOf: [
          { type: 'string' },
          { type: 'array', items: { type: 'string' } },
        ],
      },
      error: expect.objectContaining({ type: 'string' }),
    });
  });

  it('states the technician rule of a status change', async () => {
    const document = (await http().get('/docs-json')).body as Document;
    const operation = document.paths['/jobs/{id}/status']?.['post'];
    expect(operation?.description).toContain('AVAILABLE');
    expect(operation?.description).toContain('trade');
    expect(operation?.responses['409']?.description).toContain(
      'technician is not available',
    );
  });

  // The global policy allows scripts from this origin only, so the page must
  // hold no inline script and load nothing from elsewhere.
  it('serves a UI that the content security policy lets run', async () => {
    const res = await http().get('/docs');
    expect(res.status).toBe(200);
    expect(res.type).toBe('text/html');
    expect(res.headers['x-robots-tag']).toBe('noindex, nofollow, noarchive');
    expect(res.text).toContain(
      '<meta name="robots" content="noindex,nofollow">',
    );
    expect(res.text).toContain('<meta name="viewport"');

    const policy = res.headers['content-security-policy'];
    expect(policy).toContain("script-src 'self';");
    expect(policy).toContain("default-src 'self';");

    const scripts = [...res.text.matchAll(/<script([^>]*)>(.*?)<\/script>/gs)];
    expect(scripts.length).toBeGreaterThan(0);
    for (const [, attributes, body] of scripts) {
      expect(attributes).toMatch(/src="\.\/docs\/[^"]+"/);
      expect(body?.trim()).toBe('');
    }
    const links = [...res.text.matchAll(/<link [^>]*href="([^"]+)"/g)];
    for (const [, href] of links) {
      expect(href).toMatch(/^\.\/docs\//);
    }

    for (const [, attributes] of scripts) {
      const src = /src="\.\/([^"]+)"/.exec(attributes ?? '')?.[1];
      const asset = await http().get(`/${src}`);
      expect(asset.status).toBe(200);
      expect(asset.type).toMatch(/javascript/);
    }
  });

  it('does not call the online validator', async () => {
    const res = await http().get('/docs/swagger-ui-init.js');
    expect(res.text).toContain('"validatorUrl": null');
  });
});
