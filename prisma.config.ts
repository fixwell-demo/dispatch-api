import { existsSync } from 'node:fs';
import { defineConfig } from 'prisma/config';

// Prisma 7 no longer reads .env itself. Variables already set win over it.
if (existsSync('.env')) process.loadEnvFile('.env');

// The app role cannot create databases, so Migrate gets a ready-made shadow
// database (docker/postgres/init) instead of making its own. Migrate wipes it.
const LOCAL_SHADOW_URL =
  'postgresql://dispatch:local-dev-only@127.0.0.1:5442/dispatch_shadow';

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: { path: 'prisma/migrations' },
  // Not env('DATABASE_URL'): that throws when unset, and `generate` must run
  // without a database (CI calls it first).
  datasource: {
    url: process.env['DATABASE_URL'] ?? '',
    // `||`: an empty value, as in a copied .env.example, means unset.
    shadowDatabaseUrl: process.env['SHADOW_DATABASE_URL'] || LOCAL_SHADOW_URL,
  },
});
