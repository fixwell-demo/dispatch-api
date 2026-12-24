import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { AppModule } from './app.module.js';
import { configureApp } from './app.setup.js';
import type { Env } from './config/env.js';
import { logLevels } from './config/log-levels.js';
import { setupOpenApi } from './openapi.js';

// The logger is set before the app exists, so before ConfigService does. By now
// ConfigModule has copied a .env file into the environment.
const app = await NestFactory.create<NestExpressApplication>(AppModule, {
  logger: logLevels(process.env['NODE_ENV']),
});
configureApp(app);
setupOpenApi(app);
const config = app.get<ConfigService<Env, true>>(ConfigService);
await app.listen(config.get('PORT', { infer: true }), '0.0.0.0');
