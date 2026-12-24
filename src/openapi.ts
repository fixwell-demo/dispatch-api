import type { NestExpressApplication } from '@nestjs/platform-express';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import type { NextFunction, Request, Response } from 'express';
import { COMPANY_SECURITY } from './auth/api-company-auth.js';

// Without the viewport a phone lays the page out at desktop width.
const HEAD_META = [
  '<meta name="robots" content="noindex,nofollow">',
  '<meta name="viewport" content="width=device-width, initial-scale=1">',
].join('\n  ');

// The UI's HTML template has no option for meta tags.
function addHeadMeta(_req: Request, res: Response, next: NextFunction): void {
  const send = res.send.bind(res);
  res.send = (body: unknown) =>
    send(
      typeof body === 'string'
        ? body.replace('<head>', `<head>\n  ${HEAD_META}`)
        : body,
    );
  next();
}

/**
 * Swagger UI at `/docs`, the document at `/docs-json`, both public. Call after
 * `configureApp`, so that its headers cover these routes. They need no policy
 * of their own: the UI loads only files of this origin and no inline script.
 */
export function setupOpenApi(app: NestExpressApplication): void {
  const config = new DocumentBuilder()
    .setTitle('Fixwell dispatch API')
    .setDescription(
      'Fictional company, demo data. Fixwell is a working demo; all data is made up.',
    )
    .setVersion('0.0.1')
    .addBearerAuth(COMPANY_SECURITY.scheme, COMPANY_SECURITY.name)
    .build();

  app.use('/docs', addHeadMeta);
  SwaggerModule.setup(
    'docs',
    app,
    () => SwaggerModule.createDocument(app, config),
    {
      customSiteTitle: 'Fixwell dispatch API',
      raw: ['json'],
      // Otherwise the page asks validator.swagger.io for a badge.
      swaggerOptions: { validatorUrl: null },
    },
  );
}
