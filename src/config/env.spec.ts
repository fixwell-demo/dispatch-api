import { validateEnv } from './env.js';

const DATABASE_URL = 'postgresql://dispatch:local-dev-only@localhost:5432/db';

describe('validateEnv', () => {
  it('applies defaults', () => {
    expect(validateEnv({ DATABASE_URL })).toEqual({
      NODE_ENV: 'development',
      PORT: 3000,
      DATABASE_URL,
      CORS_ORIGINS: [],
    });
  });

  it('treats empty NODE_ENV and PORT as unset', () => {
    const env = validateEnv({ DATABASE_URL, NODE_ENV: '', PORT: '' });
    expect(env.NODE_ENV).toBe('development');
    expect(env.PORT).toBe(3000);
  });

  it('names a missing DATABASE_URL', () => {
    expect(() => validateEnv({})).toThrow('DATABASE_URL');
  });

  it('rejects a non-postgres DATABASE_URL without echoing it', () => {
    const run = () => validateEnv({ DATABASE_URL: 'mysql://u:hunter2@h/db' });
    expect(run).toThrow('DATABASE_URL');
    expect(run).not.toThrow('hunter2');
  });

  it.each(['0', 'abc', '70000'])('rejects PORT=%s', (PORT) => {
    expect(() => validateEnv({ DATABASE_URL, PORT })).toThrow('PORT');
  });

  it('rejects an unknown NODE_ENV', () => {
    expect(() => validateEnv({ DATABASE_URL, NODE_ENV: 'staging' })).toThrow(
      'NODE_ENV',
    );
  });

  it('lists every invalid variable', () => {
    expect(() => validateEnv({ PORT: 'abc' })).toThrow(
      /PORT[\s\S]*DATABASE_URL/,
    );
  });

  it('splits, trims and drops empty CORS_ORIGINS entries', () => {
    const env = validateEnv({
      DATABASE_URL,
      CORS_ORIGINS: ' https://a.example , ,http://localhost:4200 ',
    });
    expect(env.CORS_ORIGINS).toEqual([
      'https://a.example',
      'http://localhost:4200',
    ]);
  });

  it.each([
    '*',
    'https://a.example/',
    'https://a.example/x',
    'ftp://a.example',
  ])('rejects CORS_ORIGINS=%s', (CORS_ORIGINS) => {
    expect(() => validateEnv({ DATABASE_URL, CORS_ORIGINS })).toThrow(
      'CORS_ORIGINS',
    );
  });
});
