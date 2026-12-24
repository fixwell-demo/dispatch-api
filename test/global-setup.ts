import { execFileSync } from 'node:child_process';

// The suite deletes every row, so it only runs against a throwaway database.
function assertTestDatabase(): void {
  let name: string;
  try {
    // node-postgres takes the database from the path, percent-decoded.
    const { pathname } = new URL(process.env['DATABASE_URL'] ?? '');
    name = decodeURIComponent(pathname.slice(1));
  } catch {
    // Not chained: the parse error carries the URL, password included.
    throw new Error(
      'Refusing to run the e2e tests: DATABASE_URL is not a valid URL.',
    );
  }
  if (!name.endsWith('_test')) {
    throw new Error(
      `Refusing to run the e2e tests against database "${name}": they delete every row. The name must end in _test.`,
    );
  }
}

export default async function migrateTestDatabase(): Promise<void> {
  // The same defaults the test files get. By URL because Node loads this file
  // natively, where a `.js` specifier does not resolve and tsc rejects `.ts`.
  await import(new URL('setup-e2e.ts', import.meta.url).href);
  assertTestDatabase();
  try {
    execFileSync('node_modules/.bin/prisma', ['migrate', 'deploy'], {
      stdio: 'pipe',
      encoding: 'utf8',
    });
  } catch (error) {
    const { stdout = '', stderr = '' } = error as {
      stdout?: string;
      stderr?: string;
    };
    throw new Error(
      `Could not migrate the e2e database. Is it running (npm run db:up)?\n${stdout}${stderr}`,
      { cause: error },
    );
  }
}
