import { exportSPKI, generateKeyPair, type JWTPayload, SignJWT } from 'jose';

const keys = await generateKeyPair('ES256', { extractable: true });

export const testPublicKeyPem = await exportSPKI(keys.publicKey);

// ConfigModule reads it when AppModule is first imported, which is after this.
process.env['JWT_PUBLIC_KEY'] = testPublicKeyPem;

export interface TokenClaims {
  iss?: unknown;
  aud?: unknown;
  sub?: unknown;
  company?: unknown;
  scope?: unknown;
  iat?: unknown;
}

export interface TokenOptions {
  /** Seconds from now; negative is in the past, null leaves `exp` out. */
  expiresIn?: number | null;
  /** Seconds from now. */
  notBefore?: number;
  issuer?: string;
  audience?: string | string[];
  alg?: string;
  key?: Parameters<SignJWT['sign']>[0];
}

/** A valid Fixwell token with both scopes unless told otherwise. */
export function signToken(
  claims: TokenClaims = {},
  options: TokenOptions = {},
): Promise<string> {
  const {
    expiresIn = 3600,
    notBefore,
    issuer = 'https://app.fixwelldemo.com',
    audience = 'dispatch-api',
    alg = 'ES256',
    key = keys.privateKey,
  } = options;
  const now = Math.floor(Date.now() / 1000);
  // A claim given as undefined is left out of the token.
  const payload: Record<string, unknown> = {
    iss: issuer,
    aud: audience,
    sub: 'tester@example.com',
    company: 'fixwell',
    scope: 'dispatch:read dispatch:write',
    iat: now,
    ...(expiresIn === null ? {} : { exp: now + expiresIn }),
    ...(notBefore === undefined ? {} : { nbf: now + notBefore }),
    ...claims,
  };
  // The cast lets a test give a claim the wrong type.
  return new SignJWT(payload as JWTPayload)
    .setProtectedHeader({ alg })
    .sign(key);
}

const part = (value: object): string =>
  Buffer.from(JSON.stringify(value)).toString('base64url');

/** Tokens that no verifier may take, whatever their claims say. */
export async function forgedTokens(): Promise<[string, string][]> {
  const valid = await signToken();
  const [header, payload, signature] = valid.split('.');
  const claims = JSON.parse(
    Buffer.from(payload ?? '', 'base64url').toString(),
  ) as object;
  const rsa = await generateKeyPair('RS256');
  const other = await generateKeyPair('ES256');
  return [
    ['alg none', `${part({ alg: 'none' })}.${payload}.`],
    [
      'HS256 keyed with the public key text',
      await signToken(
        {},
        { alg: 'HS256', key: new TextEncoder().encode(testPublicKeyPem) },
      ),
    ],
    ['RS256', await signToken({}, { alg: 'RS256', key: rsa.privateKey })],
    ['another ES256 key', await signToken({}, { key: other.privateKey })],
    [
      'a tampered payload',
      `${header}.${part({ ...claims, company: 'harbourline' })}.${signature}`,
    ],
  ];
}

/** Correctly signed tokens whose claims must be refused. */
export async function refusedClaimTokens(): Promise<[string, string][]> {
  const now = Math.floor(Date.now() / 1000);
  const cases: [string, TokenClaims, TokenOptions?][] = [
    // Just past the 5 seconds of tolerated clock skew.
    ['expired', {}, { expiresIn: -10 }],
    ['not yet valid', {}, { notBefore: 10 }],
    ['no iat', { iat: undefined }],
    ['a string iat', { iat: String(now) }],
    ['issued 25 hours ago', { iat: now - 25 * 3600 }],
    ['wrong issuer', {}, { issuer: 'https://evil.example' }],
    ['no issuer', { iss: undefined }],
    ['wrong audience', {}, { audience: 'another-api' }],
    ['no audience', { aud: undefined }],
    ['no exp', {}, { expiresIn: null }],
    ['no sub', { sub: undefined }],
    ['an empty sub', { sub: '' }],
    ['a numeric sub', { sub: 7 }],
    ['an over-long sub', { sub: 'a'.repeat(121) }],
    ['a sub of spaces', { sub: '   ' }],
    ['a newline in sub', { sub: 'a@example.com\nforged line' }],
    ['a NUL in sub', { sub: 'a\u0000b' }],
    ['an unpaired surrogate in sub', { sub: 'a\ud800' }],
    ['no company', { company: undefined }],
    ['a malformed company', { company: 'Fix Well' }],
    ['an over-long company', { company: 'a'.repeat(41) }],
    ['a company list', { company: ['fixwell'] }],
    ['a scope list', { scope: ['dispatch:read'] }],
  ];
  return Promise.all(
    cases.map(async ([label, claims, options]): Promise<[string, string]> => [
      label,
      await signToken(claims, options),
    ]),
  );
}
