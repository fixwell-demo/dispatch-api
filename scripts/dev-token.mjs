// Development only: a local key pair and a signed access token.
// Usage: npm run dev:token -- <company-slug> [--read-only] [--hours N]
import { createPublicKey } from 'node:crypto';
import { lstatSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { exportPKCS8, generateKeyPair, importPKCS8, SignJWT } from 'jose';

// The API refuses a token issued longer ago than this.
const MAX_HOURS = 24;
const USAGE =
  'Usage: npm run dev:token -- <company-slug> [--read-only] [--hours N]';
const SECRETS = fileURLToPath(new URL('../secrets', import.meta.url));
const KEY_FILE = join(SECRETS, 'dev-jwt-private.pem');

function fail(message) {
  console.error(message);
  process.exit(1);
}

function readArguments() {
  try {
    const { values, positionals } = parseArgs({
      allowPositionals: true,
      options: {
        'read-only': { type: 'boolean', default: false },
        hours: { type: 'string', default: '8' },
      },
    });
    const [company, ...rest] = positionals;
    const hours = Number(values.hours);
    if (
      rest.length === 0 &&
      /^[a-z0-9-]{1,40}$/.test(company ?? '') &&
      Number.isInteger(hours) &&
      hours >= 1 &&
      hours <= MAX_HOURS
    ) {
      return { company, hours, readOnly: values['read-only'] };
    }
  } catch {
    // An unknown option: the usage line says enough.
  }
  return fail(USAGE);
}

const stat = (path) => lstatSync(path, { throwIfNoEntry: false });

/** The private key, created on first use. Never written outside secrets/. */
async function privatePem() {
  mkdirSync(SECRETS, { recursive: true, mode: 0o700 });
  // A link could lead anywhere.
  if (!stat(SECRETS)?.isDirectory()) fail('secrets/ must be a real directory');
  const existing = stat(KEY_FILE);
  if (existing) {
    if (!existing.isFile()) fail('The key in secrets/ must be a regular file');
    const mode = existing.mode & 0o777;
    // Fixing it here would hide that others may already have read the key.
    if (mode & ~0o600) {
      fail(
        `secrets/dev-jwt-private.pem has mode ${mode.toString(8)}, wider than 600. ` +
          'Run `chmod 600` on it, or delete it to get a new key.',
      );
    }
    return readFileSync(KEY_FILE, 'utf8');
  }
  const { privateKey } = await generateKeyPair('ES256', { extractable: true });
  const pem = await exportPKCS8(privateKey);
  // `wx` refuses to follow or replace anything already there.
  writeFileSync(KEY_FILE, pem, { flag: 'wx', mode: 0o600 });
  return pem;
}

const { company, hours, readOnly } = readArguments();
const pem = await privatePem();
const publicPem = createPublicKey(pem).export({ type: 'spki', format: 'pem' });

const token = await new SignJWT({
  company,
  scope: readOnly ? 'dispatch:read' : 'dispatch:read dispatch:write',
})
  .setProtectedHeader({ alg: 'ES256' })
  .setIssuer(process.env.JWT_ISSUER || 'https://app.fixwelldemo.com')
  .setAudience(process.env.JWT_AUDIENCE || 'dispatch-api')
  .setSubject('dev@example.com')
  .setIssuedAt()
  .setExpirationTime(`${hours}h`)
  .sign(await importPKCS8(pem, 'ES256'));

// Quoted, so that the line works in .env and after `export` alike.
console.log(`JWT_PUBLIC_KEY="${publicPem.replaceAll('\n', '\\n')}"`);
console.log(`TOKEN=${token}`);
