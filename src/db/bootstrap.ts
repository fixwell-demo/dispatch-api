// Makes sure the application's role and database exist, connected as the
// Postgres superuser. For the server, where no init script can be mounted into
// the database container. Safe to run at every deploy.
import { setTimeout as sleep } from 'node:timers/promises';
import { Client } from 'pg';

const APP_ROLE = 'dispatch';
const APP_DATABASE = 'dispatch';

const TIMEOUT_MS = 5000;
// Copying the template database can be slow on a server's first start.
const CREATE_DATABASE_TIMEOUT_MS = 60_000;
// The client gives up after the server, whose error says more.
const CLIENT_GRACE_MS = 1000;
// Both passwords are pasted as they are into connection URLs.
const PASSWORD = /^[A-Za-z0-9._~-]+$/;
const PASSWORD_CHARACTERS = 'A-Z a-z 0-9 . _ ~ -';
const CONNECT_RETRY_MS = 60_000;
const RETRY_PAUSE_MS = 1000;
// cannot_connect_now and too_many_connections: the server answers, not yet.
const TRANSIENT_SQL_STATES: readonly string[] = ['57P03', '53300'];

export interface BootstrapEnv {
  superuserUrl: string;
  appPassword: string;
}

export interface BootstrapOptions extends BootstrapEnv {
  /** Other than the application's only in tests. */
  role?: string;
  database?: string;
  log?: (line: string) => void;
  /** How long to wait for a server that is still starting. */
  connectRetryMs?: number;
  /** Other than the default only in tests. */
  statementTimeoutMs?: number;
}

function parsePostgresUrl(value: string): URL | undefined {
  try {
    const url = new URL(value);
    return ['postgres:', 'postgresql:'].includes(url.protocol)
      ? url
      : undefined;
  } catch {
    return undefined;
  }
}

/** Error messages name variables and never include their values. */
export function readBootstrapEnv(
  raw: Record<string, string | undefined>,
): BootstrapEnv {
  const superuserUrl = raw['BOOTSTRAP_DATABASE_URL'] ?? '';
  const appPassword = raw['APP_DB_PASSWORD'] ?? '';
  const likelyCause = `POSTGRES_PASSWORD, which may only hold ${PASSWORD_CHARACTERS}`;
  const errors: string[] = [];
  const url = parsePostgresUrl(superuserUrl);
  if (!superuserUrl) errors.push('BOOTSTRAP_DATABASE_URL is required');
  else if (!url) {
    // A `/`, `?` or `#` in the password ends the URL's host part early.
    errors.push(
      `BOOTSTRAP_DATABASE_URL must be a postgresql:// URL; likely cause: ${likelyCause}`,
    );
  } else if (!PASSWORD.test(url.password)) {
    // Anything percent-encoded by the parser fails too: `%` is not allowed.
    errors.push(
      `BOOTSTRAP_DATABASE_URL has no usable password; likely cause: ${likelyCause}`,
    );
  }
  if (!appPassword) errors.push('APP_DB_PASSWORD is required');
  else if (!PASSWORD.test(appPassword)) {
    errors.push(`APP_DB_PASSWORD may only hold ${PASSWORD_CHARACTERS}`);
  }
  if (errors.length > 0) {
    throw new Error(`Invalid environment: ${errors.join('; ')}`);
  }
  return { superuserUrl, appPassword };
}

// The SQLSTATE of a server error, or the system code of a network one.
function errorCode(error: unknown): string | undefined {
  if (typeof error !== 'object' || error === null || !('code' in error)) {
    return undefined;
  }
  return typeof error.code === 'string' ? error.code : undefined;
}

// Any other answer of a server, a wrong password for one, will not change.
function isWorthRetrying(error: unknown): boolean {
  const code = errorCode(error);
  if (code !== undefined && /^[0-9A-Z]{5}$/.test(code)) {
    return TRANSIENT_SQL_STATES.includes(code);
  }
  return true;
}

async function connect(
  url: string,
  retryMs: number,
  statementTimeoutMs: number,
): Promise<Client> {
  const deadline = Date.now() + retryMs;
  for (;;) {
    // A client cannot be connected twice, so every attempt gets a new one.
    const client = new Client({
      connectionString: url,
      connectionTimeoutMillis: TIMEOUT_MS,
      statement_timeout: statementTimeoutMs,
      query_timeout: statementTimeoutMs + CLIENT_GRACE_MS,
    });
    // A connection lost between queries fails the next query; without a
    // listener it would end the process with the raw error.
    client.on('error', () => {});
    try {
      await client.connect();
      return client;
    } catch (error) {
      await client.end().catch(() => {});
      if (!isWorthRetrying(error) || Date.now() >= deadline) {
        // The code only: messages of network and URL errors can hold the
        // address or the URL. Not chained, for the same reason.
        throw new Error(
          `Cannot connect to the database server (${errorCode(error) ?? 'no error code'}).`,
        );
      }
      await sleep(RETRY_PAUSE_MS);
    }
  }
}

// For statements that take no parameters: the server does the quoting (%I, %L).
async function format(
  client: Client,
  template: string,
  ...values: string[]
): Promise<string> {
  const placeholders = values.map((_, i) => `, $${i + 2}::text`).join('');
  const { rows } = await client.query<{ statement: string }>(
    `SELECT format($1::text${placeholders}) AS statement`,
    [template, ...values],
  );
  const statement = rows[0]?.statement;
  if (!statement) throw new Error('The server returned no statement to run.');
  return statement;
}

async function runFormatted(
  client: Client,
  template: string,
  ...values: string[]
): Promise<void> {
  await client.query(await format(client, template, ...values));
}

async function createDatabase(
  client: Client,
  database: string,
  owner: string,
  timeoutMs: number,
): Promise<void> {
  const statement = await format(
    client,
    'CREATE DATABASE %I OWNER %I',
    database,
    owner,
  );
  await client.query(`SET statement_timeout = ${CREATE_DATABASE_TIMEOUT_MS}`);
  // `query_timeout` of a single query is not in the types of `pg`.
  const config = {
    text: statement,
    query_timeout: CREATE_DATABASE_TIMEOUT_MS + CLIENT_GRACE_MS,
  };
  // Outside a transaction, which CREATE DATABASE requires: every query of this
  // client commits on its own.
  await client.query(config);
  await client.query(`SET statement_timeout = ${Math.trunc(timeoutMs)}`);
}

export async function bootstrap({
  superuserUrl,
  appPassword,
  role = APP_ROLE,
  database = APP_DATABASE,
  log = console.log,
  connectRetryMs = CONNECT_RETRY_MS,
  statementTimeoutMs = TIMEOUT_MS,
}: BootstrapOptions): Promise<void> {
  const client = await connect(
    superuserUrl,
    connectRetryMs,
    statementTimeoutMs,
  );
  try {
    // PostgreSQL logs a failed statement with its text, which would put the
    // password in the server log. A superuser may raise the threshold for its
    // own session.
    await client.query("SET log_min_error_statement = 'panic'");

    const { rowCount: roles } = await client.query(
      'SELECT FROM pg_roles WHERE rolname = $1',
      [role],
    );
    if (roles === 0) {
      await runFormatted(client, 'CREATE ROLE %I', role);
      log(`Created role ${role}.`);
    }
    // Every time: a rotated password takes effect at the next deploy, and a
    // role that has been given more rights loses them.
    await runFormatted(
      client,
      'ALTER ROLE %I LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE PASSWORD %L',
      role,
      appPassword,
    );
    log(`Set the password of role ${role}.`);

    const { rows } = await client.query<{ owner: string }>(
      'SELECT pg_get_userbyid(datdba) AS owner FROM pg_database WHERE datname = $1',
      [database],
    );
    const owner = rows[0]?.owner;
    if (owner === undefined) {
      await createDatabase(client, database, role, statementTimeoutMs);
      log(`Created database ${database}.`);
    } else if (owner !== role) {
      await runFormatted(
        client,
        'ALTER DATABASE %I OWNER TO %I',
        database,
        role,
      );
      log(`Made role ${role} the owner of database ${database}.`);
    }
    await runFormatted(
      client,
      'REVOKE ALL ON DATABASE %I FROM PUBLIC',
      database,
    );
  } finally {
    await client.end();
  }
}
