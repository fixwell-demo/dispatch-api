import { defineConfig } from 'prisma/config';

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: { path: 'prisma/migrations' },
  // Not env('DATABASE_URL'): that throws when unset, and `generate` must run
  // without a database (CI calls it first).
  datasource: { url: process.env['DATABASE_URL'] ?? '' },
});
