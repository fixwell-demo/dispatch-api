// CLI: `node dist/seed/main.js` reseeds; with `--if-empty` it leaves a database
// that already has a company alone.
import { existsSync } from 'node:fs';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../generated/prisma/client.js';
import { POOL_TIMEOUTS } from '../prisma/pool-options.js';
import { seed } from './seed.js';

async function main(): Promise<void> {
  // As prisma.config.ts does for db:migrate. Variables already set win.
  if (existsSync('.env')) process.loadEnvFile('.env');
  const connectionString = process.env['DATABASE_URL'];
  if (!connectionString) throw new Error('DATABASE_URL is required');

  const prisma = new PrismaClient({
    // Limited, so a blocked seed fails instead of holding up the API.
    adapter: new PrismaPg({ connectionString, ...POOL_TIMEOUTS }),
  });
  try {
    if (
      process.argv.includes('--if-empty') &&
      (await prisma.company.count()) > 0
    ) {
      console.log('Seed skipped: the database already has data.');
      return;
    }
    const { companies, technicians, jobs } = await seed(prisma);
    console.log(
      `Seeded ${companies} companies, ${technicians} technicians, ${jobs} jobs.`,
    );
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error: unknown) => {
  // The message only: the error object of a malformed URL carries the URL.
  console.error(
    `Seed failed: ${error instanceof Error ? error.message : 'unknown error'}`,
  );
  process.exitCode = 1;
});
