import { describe, expect, it } from '@jest/globals';
import { bootstrap, readBootstrapEnv } from './bootstrap.js';

const URL_VALUE = 'postgresql://postgres:ci-only@db:5432/postgres';

describe('readBootstrapEnv', () => {
  it('returns the superuser URL and the app password', () => {
    expect(
      readBootstrapEnv({
        BOOTSTRAP_DATABASE_URL: URL_VALUE,
        APP_DB_PASSWORD: 'local-dev-only',
      }),
    ).toEqual({ superuserUrl: URL_VALUE, appPassword: 'local-dev-only' });
  });

  it.each([{}, { BOOTSTRAP_DATABASE_URL: '', APP_DB_PASSWORD: '' }])(
    'names every missing variable: %j',
    (env) => {
      expect(() => readBootstrapEnv(env)).toThrow(
        /BOOTSTRAP_DATABASE_URL is required.*APP_DB_PASSWORD is required/,
      );
    },
  );

  it.each(['not a url ci-only', 'https://postgres:ci-only@db/x'])(
    'refuses a URL that is not a PostgreSQL one, without printing it',
    (url) => {
      let message = '';
      try {
        readBootstrapEnv({
          BOOTSTRAP_DATABASE_URL: url,
          APP_DB_PASSWORD: 'local-dev-only',
        });
      } catch (error) {
        message = (error as Error).message;
      }
      expect(message).toContain('BOOTSTRAP_DATABASE_URL must be');
      expect(message).not.toContain('ci-only');
      expect(message).not.toContain('local-dev-only');
    },
  );
});

// The message of the refusal, or '' when the environment is accepted.
function refusal(superuserUrl: string, appPassword: string): string {
  try {
    readBootstrapEnv({
      BOOTSTRAP_DATABASE_URL: superuserUrl,
      APP_DB_PASSWORD: appPassword,
    });
    return '';
  } catch (error) {
    return (error as Error).message;
  }
}

// Each would change the meaning of a connection URL, or end it.
const UNSAFE = ['%41', '/', '+', '=', '@', ' ', `'`, '"', '\\', ';', '$', '#'];
const SAFE = 'Aa0._~-';

describe('password characters', () => {
  const urlWith = (password: string): string =>
    `postgresql://postgres:${password}@db:5432/postgres`;

  it('accepts letters, digits and . _ ~ - in both passwords', () => {
    expect(refusal(urlWith(SAFE), SAFE)).toBe('');
  });

  it.each(UNSAFE)('refuses %j in APP_DB_PASSWORD', (character) => {
    const message = refusal(urlWith(SAFE), `qzx${character}qzx`);
    expect(message).toContain(
      'APP_DB_PASSWORD may only hold A-Z a-z 0-9 . _ ~ -',
    );
    expect(message).not.toContain('qzx');
  });

  it.each(UNSAFE)('refuses %j in the superuser password', (character) => {
    const message = refusal(urlWith(`qzx${character}qzx`), SAFE);
    expect(message).toContain('POSTGRES_PASSWORD');
    expect(message).toContain('A-Z a-z 0-9 . _ ~ -');
    expect(message).not.toContain('qzx');
  });

  it('refuses a superuser URL without a password', () => {
    expect(refusal(urlWith(''), SAFE)).toContain('POSTGRES_PASSWORD');
  });
});

describe('bootstrap', () => {
  it('fails without credentials in the message when no server answers', async () => {
    const failure = bootstrap({
      // Port 1: nothing listens there.
      superuserUrl: 'postgresql://postgres:ci-only@127.0.0.1:1/postgres',
      appPassword: 'local-dev-only',
      connectRetryMs: 0,
    });
    await expect(failure).rejects.toThrow(/Cannot connect.*ECONNREFUSED/);
    await expect(failure).rejects.not.toThrow(
      /ci-only|local-dev-only|127\.0\.0/,
    );
  });
});
