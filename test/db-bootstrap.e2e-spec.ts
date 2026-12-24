import { randomBytes } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, jest } from '@jest/globals';
import { Client } from 'pg';
import { bootstrap } from '../src/db/bootstrap.js';

// The local Compose superuser; CI points this at its own throwaway service.
const SUPERUSER_URL =
  process.env['BOOTSTRAP_DATABASE_URL'] ||
  'postgresql://postgres:local-dev-only@127.0.0.1:5442/postgres';

// Throwaway names, so the real role and databases are never touched.
const suffix = randomBytes(4).toString('hex');
const role = `bootstrap_${suffix}`;
const database = `bootstrap_${suffix}_test`;
// Every character that could break out of hand-made quoting. The CLI refuses
// them (they would break a connection URL); this proves the statement is safe.
const firstPassword = `a'b"c\\d;e$(id) f`;
const secondPassword = `${firstPassword}-rotated`;

describe('database bootstrap', () => {
  const admin = new Client({ connectionString: SUPERUSER_URL });

  const run = async (appPassword: string): Promise<string[]> => {
    const lines: string[] = [];
    await bootstrap({
      superuserUrl: SUPERUSER_URL,
      appPassword,
      role,
      database,
      log: (line) => lines.push(line),
    });
    return lines;
  };

  const logIn = async (password: string): Promise<string> => {
    const { hostname, port } = new URL(SUPERUSER_URL);
    const client = new Client({
      host: hostname,
      port: Number(port),
      user: role,
      password,
      database,
    });
    await client.connect();
    try {
      const { rows } = await client.query<{ current_user: string }>(
        'SELECT current_user',
      );
      return rows[0]?.current_user ?? '';
    } finally {
      await client.end();
    }
  };

  beforeAll(async () => {
    await admin.connect();
  });

  afterAll(async () => {
    // Both names are made of the constant prefix and hex digits.
    await admin.query(`DROP DATABASE IF EXISTS ${database} WITH (FORCE)`);
    await admin.query(`DROP ROLE IF EXISTS ${role}`);
    await admin.end();
  });

  it('creates the role and the database on the first run', async () => {
    expect(await run(firstPassword)).toEqual([
      `Created role ${role}.`,
      `Set the password of role ${role}.`,
      `Created database ${database}.`,
    ]);
    expect(await logIn(firstPassword)).toBe(role);
  });

  it('gives the role no administrative rights', async () => {
    const { rows } = await admin.query(
      `SELECT rolcanlogin, rolsuper, rolcreatedb, rolcreaterole
         FROM pg_roles WHERE rolname = $1`,
      [role],
    );
    expect(rows).toEqual([
      {
        rolcanlogin: true,
        rolsuper: false,
        rolcreatedb: false,
        rolcreaterole: false,
      },
    ]);
  });

  it('makes the role the owner and leaves PUBLIC no rights', async () => {
    const { rows } = await admin.query(
      `SELECT pg_get_userbyid(datdba) AS owner,
              has_database_privilege('public', datname, 'CONNECT') AS connect,
              has_database_privilege('public', datname, 'CREATE') AS create,
              has_database_privilege('public', datname, 'TEMPORARY') AS temporary
         FROM pg_database WHERE datname = $1`,
      [database],
    );
    expect(rows).toEqual([
      { owner: role, connect: false, create: false, temporary: false },
    ]);
  });

  const attributes = async (): Promise<unknown> => {
    const { rows } = await admin.query(
      `SELECT rolcanlogin, rolsuper, rolcreatedb, rolcreaterole
         FROM pg_roles WHERE rolname = $1`,
      [role],
    );
    return rows[0];
  };

  const owner = async (): Promise<unknown> => {
    const { rows } = await admin.query(
      `SELECT pg_get_userbyid(datdba) AS owner FROM pg_database
        WHERE datname = $1`,
      [database],
    );
    return rows[0];
  };

  it('only sets the password on a second run', async () => {
    expect(await run(secondPassword)).toEqual([
      `Set the password of role ${role}.`,
    ]);
    expect(await logIn(secondPassword)).toBe(role);
    // 28P01 is invalid_password; a server set to `trust` would not raise it.
    await expect(logIn(firstPassword)).rejects.toMatchObject({ code: '28P01' });
  });

  it('takes administrative rights away from an existing role', async () => {
    await admin.query(
      `ALTER ROLE ${role} NOLOGIN SUPERUSER CREATEDB CREATEROLE`,
    );
    await run(secondPassword);
    expect(await attributes()).toEqual({
      rolcanlogin: true,
      rolsuper: false,
      rolcreatedb: false,
      rolcreaterole: false,
    });
  });

  it('makes the role the owner of an existing database', async () => {
    await admin.query(`ALTER DATABASE ${database} OWNER TO CURRENT_USER`);
    expect(await run(secondPassword)).toContain(
      `Made role ${role} the owner of database ${database}.`,
    );
    expect(await owner()).toEqual({ owner: role });
  });

  // PostgreSQL logs a failed statement with its text, password and all, unless
  // the session says otherwise. The server log cannot be read from here, so
  // this checks that the setting is made before the statement that fails.
  it('turns statement logging off before the password statement', async () => {
    const other = new Client({ connectionString: SUPERUSER_URL });
    await other.connect();
    const query = jest.spyOn(Client.prototype, 'query');
    try {
      // An uncommitted change of the role makes the next one wait.
      await other.query('BEGIN');
      await other.query(`ALTER ROLE ${role} NOLOGIN`);
      query.mockClear();
      await expect(
        bootstrap({
          superuserUrl: SUPERUSER_URL,
          appPassword: 'never-in-a-log',
          role,
          database,
          log: () => {},
          statementTimeoutMs: 500,
        }),
      ).rejects.toThrow(/statement timeout/);
      const sent = query.mock.calls.map(([statement]) => String(statement));
      const silenced = sent.indexOf("SET log_min_error_statement = 'panic'");
      const altered = sent.findIndex((text) => text.startsWith('ALTER ROLE'));
      expect(silenced).toBeGreaterThanOrEqual(0);
      expect(altered).toBeGreaterThan(silenced);
    } finally {
      query.mockRestore();
      await other.query('ROLLBACK');
      await other.end();
    }
  });
});
