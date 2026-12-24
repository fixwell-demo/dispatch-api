// CLI: `node dist/db/bootstrap-main.js`, with BOOTSTRAP_DATABASE_URL (the
// superuser) and APP_DB_PASSWORD in the environment.
import { bootstrap, readBootstrapEnv } from './bootstrap.js';

async function main(): Promise<void> {
  await bootstrap(readBootstrapEnv(process.env));
}

main().catch((error: unknown) => {
  // The message only, which holds no credentials: ours name variables or error
  // codes, and PostgreSQL's do not quote the password.
  console.error(
    `Database bootstrap failed: ${error instanceof Error ? error.message : 'unknown error'}`,
  );
  process.exitCode = 1;
});
