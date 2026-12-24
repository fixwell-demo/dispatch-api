import { ValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { NestExpressApplication } from '@nestjs/platform-express';
import helmet from 'helmet';
import { RejectUnsafeInputPipe } from './common/reject-unsafe-input.pipe.js';
import type { Env } from './config/env.js';
import { serveDemoPage } from './demo/static.js';
import { INBOUND_EVENT_PATH, readInboundBody } from './events-api/raw-body.js';
import {
  type Middleware,
  TrackingIoAdapter,
} from './tracking/tracking-io.adapter.js';
import { TrafficLimits } from './tracking/traffic-limits.js';

/** HTTP setup shared by `main.ts` and the e2e tests. Call before `init`. */
export function configureApp(app: NestExpressApplication): void {
  const config = app.get<ConfigService<Env, true>>(ConfigService);

  app.disable('x-powered-by');
  // Decides whose address is rate limited. A hop count, never `true`, which
  // would believe whatever X-Forwarded-For the client sends.
  const proxyHops = config.get('TRUST_PROXY_HOPS', { infer: true });
  if (proxyHops > 0) app.set('trust proxy', proxyHops);
  const securityHeaders: Middleware[] = [
    helmet(),
    (_request, response, next) => {
      response.setHeader('X-Robots-Tag', 'noindex, nofollow, noarchive');
      next();
    },
  ];
  app.use(...securityHeaders);
  serveDemoPage(app);
  const corsOrigins = config.get('CORS_ORIGINS', { infer: true });
  app.enableCors({ origin: corsOrigins, credentials: false });
  // Added before `init`, so ahead of Nest's own body parsers.
  app.use(INBOUND_EVENT_PATH, readInboundBody);
  // Sockets bypass Express, so they get the same settings here.
  app.useWebSocketAdapter(
    new TrackingIoAdapter(app.getHttpServer(), {
      corsOrigins,
      trustProxy: proxyHops > 0,
      limits: app.get(TrafficLimits),
      securityHeaders,
    }),
  );
  app.useGlobalPipes(
    new RejectUnsafeInputPipe(),
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    }),
  );
  app.enableShutdownHooks();
}
