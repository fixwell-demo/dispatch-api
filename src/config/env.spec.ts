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
      DEMO_TOKENS_ENABLED: false,
      DEMO_COMPANIES: ['fixwell', 'harbourline'],
      WS_MAX_CONNECTIONS_PER_IP: 10,
      WS_MAX_CONNECTIONS: 500,
      SIMULATOR_ENABLED: false,
      SIMULATOR_SPEED: 12,
      SIMULATOR_TICK_MS: 1000,
      ROUTING_PROVIDER: 'fake',
    });
  });

  describe('routing', () => {
    const osrm = (ROUTING_API_URL: string) =>
      validateEnv({
        DATABASE_URL,
        ROUTING_PROVIDER: 'osrm',
        ROUTING_API_URL,
      });

    it.each(['', 'fake'])('reads ROUTING_PROVIDER=%j as fake', (value) => {
      const env = validateEnv({
        DATABASE_URL,
        ROUTING_PROVIDER: value,
        ROUTING_API_URL: 'ignored',
      });
      expect(env.ROUTING_PROVIDER).toBe('fake');
      expect(env.ROUTING_API_URL).toBeUndefined();
    });

    it('refuses another provider', () => {
      expect(() =>
        validateEnv({ DATABASE_URL, ROUTING_PROVIDER: 'google' }),
      ).toThrow('ROUTING_PROVIDER');
    });

    it.each(['http://127.0.0.1:5000', 'https://routing.example/osrm/'])(
      'takes %s for osrm',
      (url) => {
        expect(osrm(url)).toMatchObject({
          ROUTING_PROVIDER: 'osrm',
          ROUTING_API_URL: url,
        });
      },
    );

    it.each([
      '',
      'routing.example',
      'ftp://routing.example',
      'http://user:local-dev-only@routing.example',
      'http://user@routing.example',
      'http://routing.example/?key=local-dev-only',
      'http://routing.example/?',
      'http://routing.example/#part',
    ])('refuses %j for osrm, naming only the variable', (url) => {
      expect(() => osrm(url)).toThrow(
        /^Invalid environment: ROUTING_API_URL must be [^@]*$/,
      );
      expect(() => osrm(url)).not.toThrow(/routing\.example|local-dev-only/);
    });
  });

  it.each([
    ['true', true],
    ['false', false],
    ['', false],
  ])('reads SIMULATOR_ENABLED=%j as %s', (value, expected) => {
    const env = validateEnv({ DATABASE_URL, SIMULATOR_ENABLED: value });
    expect(env.SIMULATOR_ENABLED).toBe(expected);
  });

  it('refuses SIMULATOR_ENABLED=yes', () => {
    expect(() =>
      validateEnv({ DATABASE_URL, SIMULATOR_ENABLED: 'yes' }),
    ).toThrow('SIMULATOR_ENABLED');
  });

  it('takes SIMULATOR_SPEED from 1 to 600, decimals included', () => {
    const parse = (value: string) =>
      validateEnv({ DATABASE_URL, SIMULATOR_SPEED: value }).SIMULATOR_SPEED;
    expect([parse('1'), parse('2.5'), parse('600')]).toEqual([1, 2.5, 600]);
    for (const bad of ['0', '0.5', '601', '-1', '1e2', 'fast', ' 2', '.5']) {
      expect(() => parse(bad)).toThrow('SIMULATOR_SPEED');
    }
  });

  it.each([
    ['RATE_LIMIT_PER_MINUTE', 1, 100000, 120],
    ['RATE_LIMIT_WRITES_PER_MINUTE', 1, 100000, 30],
    ['TRUST_PROXY_HOPS', 0, 5, 0],
    ['WS_MAX_CONNECTIONS_PER_IP', 1, 1000, 10],
    ['WS_MAX_CONNECTIONS', 10, 100000, 500],
    ['SIMULATOR_TICK_MS', 200, 10000, 1000],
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

  it.each([
    ['true', true],
    ['false', false],
    ['', false],
  ])('reads DEMO_TOKENS_ENABLED=%j as %s', (value, expected) => {
    const env = validateEnv({ DATABASE_URL, DEMO_TOKENS_ENABLED: value });
    expect(env.DEMO_TOKENS_ENABLED).toBe(expected);
  });

  it.each(['1', 'yes', 'TRUE', ' true'])(
    'refuses DEMO_TOKENS_ENABLED=%j',
    (value) => {
      expect(() =>
        validateEnv({ DATABASE_URL, DEMO_TOKENS_ENABLED: value }),
      ).toThrow('DEMO_TOKENS_ENABLED');
    },
  );

  it('reads DEMO_COMPANIES as a list of slugs', () => {
    const env = validateEnv({ DATABASE_URL, DEMO_COMPANIES: ' a-1 , b,' });
    expect(env.DEMO_COMPANIES).toEqual(['a-1', 'b']);
  });

  it.each(['Fixwell', 'a b', ',', 'a'.repeat(41)])(
    'refuses DEMO_COMPANIES=%j',
    (value) => {
      expect(() =>
        validateEnv({ DATABASE_URL, DEMO_COMPANIES: value }),
      ).toThrow('DEMO_COMPANIES');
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

  describe('events', () => {
    const secret = 'ci-only'.padEnd(32, '-');
    const url = 'https://ops.example/hooks/dispatch';
    const read = (extra: Record<string, string>) =>
      validateEnv({ DATABASE_URL, ...extra });
    const outbound = (OPS_APP_WEBHOOK_URL: string, NODE_ENV = 'production') =>
      read({ NODE_ENV, OPS_APP_WEBHOOK_URL, OUTBOUND_HMAC_SECRET: secret });

    it('is off by default, empty values included', () => {
      const env = read({
        INBOUND_HMAC_SECRET: '',
        OUTBOUND_HMAC_SECRET: '',
        OPS_APP_WEBHOOK_URL: '',
      });
      expect(env.INBOUND_HMAC_SECRET).toBeUndefined();
      expect(env.OUTBOUND_HMAC_SECRET).toBeUndefined();
      expect(env.OPS_APP_WEBHOOK_URL).toBeUndefined();
    });

    it('takes each direction by itself', () => {
      expect(read({ INBOUND_HMAC_SECRET: secret }).INBOUND_HMAC_SECRET).toBe(
        secret,
      );
      const env = outbound(url);
      expect(env.OPS_APP_WEBHOOK_URL).toBe(url);
      expect(env.OUTBOUND_HMAC_SECRET).toBe(secret);
      expect(env.INBOUND_HMAC_SECRET).toBeUndefined();
    });

    it.each(['INBOUND_HMAC_SECRET', 'OUTBOUND_HMAC_SECRET'])(
      'refuses a %s under 32 characters without echoing it',
      (name) => {
        const short = 'ci-only-short';
        const extra = { [name]: short, OPS_APP_WEBHOOK_URL: url };
        expect(() => read(extra)).toThrow(name);
        expect(() => read(extra)).not.toThrow(short);
      },
    );

    it.each(['INBOUND_HMAC_SECRET', 'OUTBOUND_HMAC_SECRET'])(
      'refuses a %s with whitespace without echoing it',
      (name) => {
        for (const value of [
          ' '.repeat(32),
          `${secret} `,
          `ci-only ${secret}`,
          `${secret}\n`,
        ]) {
          const extra = { [name]: value, OPS_APP_WEBHOOK_URL: url };
          expect(() => read(extra)).toThrow(`${name} must`);
          expect(() => read(extra)).not.toThrow('ci-only');
        }
      },
    );

    it('wants a secret of its own for each direction', () => {
      const extra = {
        INBOUND_HMAC_SECRET: secret,
        OUTBOUND_HMAC_SECRET: secret,
        OPS_APP_WEBHOOK_URL: url,
      };
      expect(() => read(extra)).toThrow(
        'INBOUND_HMAC_SECRET and OUTBOUND_HMAC_SECRET must differ',
      );
      expect(() => read(extra)).not.toThrow(secret);
      expect(() =>
        read({
          ...extra,
          INBOUND_HMAC_SECRET: 'local-dev-only'.padEnd(32, '-'),
        }),
      ).not.toThrow();
    });

    it.each([
      ['OUTBOUND_HMAC_SECRET', { OPS_APP_WEBHOOK_URL: url }],
      ['OPS_APP_WEBHOOK_URL', { OUTBOUND_HMAC_SECRET: secret }],
    ])('names a missing %s', (name, extra) => {
      expect(() => read(extra)).toThrow(`${name} must be set`);
    });

    it.each([
      'ops.example/hooks',
      'ftp://ops.example/hooks',
      'https://user:local-dev-only@ops.example/hooks',
      'https://ops.example/hooks#part',
      'https://ops.example/hooks#',
    ])('refuses the address %s', (value) => {
      expect(() => outbound(value)).toThrow('OPS_APP_WEBHOOK_URL');
      expect(() => outbound(value)).not.toThrow(value);
    });

    it('wants https in production only', () => {
      const plain = 'http://127.0.0.1:4000/hooks';
      expect(() => outbound(plain)).toThrow('https');
      expect(outbound(plain, 'development').OPS_APP_WEBHOOK_URL).toBe(plain);
    });
  });
});
