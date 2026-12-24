import { generateKeyPairSync } from 'node:crypto';
import { validateEnv } from './env.js';

const DATABASE_URL = 'postgresql://dispatch:local-dev-only@localhost:5432/db';

describe('validateEnv', () => {
  it('applies defaults', () => {
    expect(validateEnv({ DATABASE_URL })).toEqual({
      NODE_ENV: 'production',
      PORT: 3000,
      DATABASE_URL,
      CORS_ORIGINS: [],
      JWT_ISSUER: 'https://app.fixwelldemo.com',
      JWT_AUDIENCE: 'dispatch-api',
      RATE_LIMIT_PER_MINUTE: 120,
      RATE_LIMIT_WRITES_PER_MINUTE: 30,
      TRUST_PROXY_HOPS: 0,
    });
  });

  it.each([
    ['RATE_LIMIT_PER_MINUTE', 1, 100000, 120],
    ['RATE_LIMIT_WRITES_PER_MINUTE', 1, 100000, 30],
    ['TRUST_PROXY_HOPS', 0, 5, 0],
  ] as const)(
    'takes %s from %i to %i, default %i',
    (name, min, max, fallback) => {
      const parse = (value: string) =>
        validateEnv({ DATABASE_URL, [name]: value })[name];
      expect(parse(String(min))).toBe(min);
      expect(parse(String(max))).toBe(max);
      expect(parse('')).toBe(fallback);
      for (const bad of [min - 1, max + 1, '1.5', '1e3', ' 2', 'true']) {
        expect(() => parse(String(bad))).toThrow(name);
      }
    },
  );

  it('treats empty NODE_ENV and PORT as unset', () => {
    const env = validateEnv({ DATABASE_URL, NODE_ENV: '', PORT: '' });
    expect(env.NODE_ENV).toBe('production');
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

  describe('token settings', () => {
    const pem = (type: 'ec' | 'rsa', curve = 'prime256v1') => {
      const pair =
        type === 'ec'
          ? generateKeyPairSync('ec', { namedCurve: curve })
          : generateKeyPairSync('rsa', { modulusLength: 2048 });
      return {
        public: pair.publicKey.export({ type: 'spki', format: 'pem' }),
        private: pair.privateKey.export({ type: 'pkcs8', format: 'pem' }),
      } as { public: string; private: string };
    };
    const ec = pem('ec');

    it.each([
      ['real newlines', ec.public],
      ['literal \\n sequences', ec.public.replaceAll('\n', '\\n')],
      ['CRLF line ends', ec.public.replaceAll('\n', '\r\n')],
    ])('takes a public key with %s', (_label, JWT_PUBLIC_KEY) => {
      const env = validateEnv({ DATABASE_URL, JWT_PUBLIC_KEY });
      expect(env.JWT_PUBLIC_KEY?.replaceAll('\r', '')).toBe(ec.public.trim());
    });

    it('leaves the key unset when empty', () => {
      expect(
        validateEnv({ DATABASE_URL, JWT_PUBLIC_KEY: '' }).JWT_PUBLIC_KEY,
      ).toBeUndefined();
    });

    it.each([
      ['a private key', ec.private],
      ['an RSA public key', pem('rsa').public],
      ['a P-384 public key', pem('ec', 'secp384r1').public],
      ['two keys', ec.public + ec.public],
      ['a damaged key', ec.public.replace('MFkw', 'AAAA')],
      ['garbage', 'not-a-key'],
    ])('rejects %s without echoing it', (_label, JWT_PUBLIC_KEY) => {
      let message = '';
      try {
        validateEnv({ DATABASE_URL, JWT_PUBLIC_KEY });
      } catch (error) {
        message = (error as Error).message;
      }
      expect(message).toContain('JWT_PUBLIC_KEY');
      for (const line of JWT_PUBLIC_KEY.split('\n')) {
        if (line) expect(message).not.toContain(line);
      }
    });

    it('takes another issuer and audience', () => {
      const env = validateEnv({
        DATABASE_URL,
        JWT_ISSUER: 'https://issuer.example',
        JWT_AUDIENCE: 'another',
      });
      expect(env.JWT_ISSUER).toBe('https://issuer.example');
      expect(env.JWT_AUDIENCE).toBe('another');
    });
  });
});
