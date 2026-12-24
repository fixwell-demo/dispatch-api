import type { ServerResponse } from 'node:http';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { NestExpressApplication } from '@nestjs/platform-express';
import helmet from 'helmet';

const TILE_ORIGIN = 'https://tile.openstreetmap.org';
// The same place seen from src/demo and from dist/demo.
const PAGE_DIR = fileURLToPath(new URL('../../public/demo/', import.meta.url));

// The page is checked on every visit, so that it never asks for assets that a
// deploy has replaced for longer than their own few minutes.
function setCacheControl(response: ServerResponse, file: string): void {
  response.setHeader(
    'Cache-Control',
    file.endsWith('.html') ? 'no-cache' : 'public, max-age=300',
  );
}

/**
 * The demo page at `/demo` and Leaflet's files, from the installed package, at
 * `/demo/vendor/leaflet/`. Public: like `/docs` these are not Nest routes, so
 * neither guards nor the throttler see them. Call after the global headers.
 */
export function serveDemoPage(app: NestExpressApplication): void {
  const leaflet = createRequire(import.meta.url).resolve(
    'leaflet/package.json',
  );
  // The global policy, plus images from the map tile server.
  app.use(
    '/demo',
    helmet.contentSecurityPolicy({
      directives: { 'img-src': ["'self'", 'data:', TILE_ORIGIN] },
    }),
  );
  const options = { dotfiles: 'deny', setHeaders: setCacheControl };
  app.useStaticAssets(path.join(path.dirname(leaflet), 'dist'), {
    ...options,
    prefix: '/demo/vendor/leaflet',
    index: false,
    redirect: false,
  });
  app.useStaticAssets(PAGE_DIR, {
    ...options,
    prefix: '/demo',
    index: 'index.html',
  });
}
