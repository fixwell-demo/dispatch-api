import { createPublicKey } from 'node:crypto';
import { COMPANY_SLUG } from '../auth/company-slug.js';

const NODE_ENVS = ['development', 'test', 'production'] as const;
const ROUTING_PROVIDERS = ['fake', 'osrm'] as const;

export interface Env {
  NODE_ENV: (typeof NODE_ENVS)[number];
  PORT: number;
  DATABASE_URL: string;
  CORS_ORIGINS: string[];
  /** PEM. Unset means that no token verifies. */
  JWT_PUBLIC_KEY: string | undefined;
  JWT_ISSUER: string;
  JWT_AUDIENCE: string;
  /** Requests per client address. */
  RATE_LIMIT_PER_MINUTE: number;
  /** Of which writes. */
  RATE_LIMIT_WRITES_PER_MINUTE: number;
  /** Reverse proxies in front whose X-Forwarded-For entry is believed. */
  TRUST_PROXY_HOPS: number;
  /** Whether visitors can get read-only tokens. */
  DEMO_TOKENS_ENABLED: boolean;
  /** The company slugs they can get them for. */
  DEMO_COMPANIES: string[];
  /** Concurrent sockets per client address. */
  WS_MAX_CONNECTIONS_PER_IP: number;
  /** Socket server connections of all client addresses together. */
  WS_MAX_CONNECTIONS: number;
  /** Whether the fictional technicians move and work by themselves. */
  SIMULATOR_ENABLED: boolean;
  /** Simulated seconds per real second. */
  SIMULATOR_SPEED: number;
  SIMULATOR_TICK_MS: number;
  /** Where drive times come from: an estimate, or an OSRM-compatible server. */
  ROUTING_PROVIDER: (typeof ROUTING_PROVIDERS)[number];
  /** Set exactly when the provider is `osrm`. */
  ROUTING_API_URL: string | undefined;
  /** Shared with the operations app. Unset: inbound events are off. */
  INBOUND_HMAC_SECRET: string | undefined;
  /** Set with the address, or neither: outbound events are then off. */
  OUTBOUND_HMAC_SECRET: string | undefined;
  OPS_APP_WEBHOOK_URL: string | undefined;
}

const isNodeEnv = (value: string): value is Env['NODE_ENV'] =>
  (NODE_ENVS as readonly string[]).includes(value);

// A CORS allow-list entry is compared verbatim with the Origin header, so only
// the exact serialised origin can ever match.
function isHttpOrigin(value: string): boolean {
  try {
    const url = new URL(value);
    return ['http:', 'https:'].includes(url.protocol) && url.origin === value;
  } catch {
    return false;
  }
}

const isRoutingProvider = (value: string): value is Env['ROUTING_PROVIDER'] =>
  (ROUTING_PROVIDERS as readonly string[]).includes(value);

// The client appends its own path and query.
function isBaseUrl(value: string): boolean {
  // Looked for in the text: `URL` reports a bare `?` or `#` as empty.
  if (/[?#]/.test(value)) return false;
  try {
    const url = new URL(value);
    return (
      ['http:', 'https:'].includes(url.protocol) &&
      !url.username &&
      !url.password
    );
  } catch {
    return false;
  }
}

// Where events are posted. A query is allowed.
function isWebhookUrl(value: string): boolean {
  // In the text: `URL` reports a bare `#` as empty.
  if (value.includes('#')) return false;
  try {
    const url = new URL(value);
    return (
      ['http:', 'https:'].includes(url.protocol) &&
      !url.username &&
      !url.password
    );
  } catch {
    return false;
  }
}

const MIN_SECRET_LENGTH = 32;

// Matched first: `createPublicKey` also takes a private key and derives from it.
const SPKI_PEM =
  /^-----BEGIN PUBLIC KEY-----\s+[A-Za-z0-9+/=\s]+-----END PUBLIC KEY-----$/;

function isEs256PublicKey(pem: string): boolean {
  if (!SPKI_PEM.test(pem)) return false;
  try {
    const key = createPublicKey(pem);
    return (
      key.asymmetricKeyType === 'ec' &&
      key.asymmetricKeyDetails?.namedCurve === 'prime256v1'
    );
  } catch {
    return false;
  }
}

/** Error messages name variables and never include their values. */
export function validateEnv(raw: Record<string, unknown>): Env {
  const errors: string[] = [];
  // An empty value (as in a copied .env.example) counts as unset.
  const read = (name: keyof Env): string => {
    const value = raw[name];
    if (value === undefined) return '';
    if (typeof value === 'string') return value;
    if (typeof value === 'number') return String(value);
    errors.push(`${name} must be a string`);
    return '';
  };

  const readInteger = (
    name: keyof Env,
    fallback: number,
    min: number,
    max: number,
  ): number => {
    const text = read(name) || String(fallback);
    const value = Number(text);
    if (!/^\d+$/.test(text) || value < min || value > max) {
      errors.push(`${name} must be an integer from ${min} to ${max}`);
    }
    return value;
  };

  const readBoolean = (name: keyof Env): boolean => {
    const text = read(name) || 'false';
    if (text !== 'true' && text !== 'false') {
      errors.push(`${name} must be true or false`);
    }
    return text === 'true';
  };

  const readNumber = (
    name: keyof Env,
    fallback: number,
    min: number,
    max: number,
  ): number => {
    const text = read(name) || String(fallback);
    const value = Number(text);
    if (!/^\d+(\.\d+)?$/.test(text) || value < min || value > max) {
      errors.push(`${name} must be a number from ${min} to ${max}`);
    }
    return value;
  };

  const readList = (name: keyof Env, fallback = ''): string[] =>
    (read(name) || fallback)
      .split(',')
      .map((entry) => entry.trim())
      .filter(Boolean);

  // Fail closed: development behaviour has to be asked for.
  const nodeEnv = read('NODE_ENV') || 'production';
  if (!isNodeEnv(nodeEnv)) {
    errors.push(`NODE_ENV must be one of ${NODE_ENVS.join(', ')}`);
  }

  const port = readInteger('PORT', 3000, 1, 65535);

  const databaseUrl = read('DATABASE_URL');
  if (!/^postgres(ql)?:\/\//.test(databaseUrl)) {
    errors.push(
      'DATABASE_URL is required and must start with postgresql:// or postgres://',
    );
  }

  const origins = readList('CORS_ORIGINS');
  if (!origins.every(isHttpOrigin)) {
    errors.push(
      'CORS_ORIGINS must be a comma-separated list of http(s) origins (scheme://host[:port])',
    );
  }

  // A one-line .env value writes its line breaks as `\n`.
  const publicKey = read('JWT_PUBLIC_KEY').replaceAll('\\n', '\n').trim();
  if (publicKey && !isEs256PublicKey(publicKey)) {
    errors.push(
      'JWT_PUBLIC_KEY must be a PEM public key (SPKI) on curve P-256',
    );
  }
  const issuer = read('JWT_ISSUER') || 'https://app.fixwelldemo.com';
  const audience = read('JWT_AUDIENCE') || 'dispatch-api';

  const perMinute = readInteger('RATE_LIMIT_PER_MINUTE', 120, 1, 100_000);
  const writesPerMinute = readInteger(
    'RATE_LIMIT_WRITES_PER_MINUTE',
    30,
    1,
    100_000,
  );
  const proxyHops = readInteger('TRUST_PROXY_HOPS', 0, 0, 5);

  const demoTokens = readBoolean('DEMO_TOKENS_ENABLED');
  const demoCompanies = readList('DEMO_COMPANIES', 'fixwell,harbourline');
  if (
    demoCompanies.length === 0 ||
    !demoCompanies.every((slug) => COMPANY_SLUG.test(slug))
  ) {
    errors.push('DEMO_COMPANIES must be a comma-separated list of slugs');
  }
  const socketsPerIp = readInteger('WS_MAX_CONNECTIONS_PER_IP', 10, 1, 1000);
  const maxSockets = readInteger('WS_MAX_CONNECTIONS', 500, 10, 100_000);
  const simulatorEnabled = readBoolean('SIMULATOR_ENABLED');
  const simulatorSpeed = readNumber('SIMULATOR_SPEED', 12, 1, 600);
  const simulatorTickMs = readInteger('SIMULATOR_TICK_MS', 1000, 200, 10_000);

  const routingProvider = read('ROUTING_PROVIDER') || 'fake';
  if (!isRoutingProvider(routingProvider)) {
    errors.push(
      `ROUTING_PROVIDER must be one of ${ROUTING_PROVIDERS.join(', ')}`,
    );
  }
  const routingUrl =
    routingProvider === 'osrm' ? read('ROUTING_API_URL') : undefined;
  if (routingUrl !== undefined && !isBaseUrl(routingUrl)) {
    errors.push(
      'ROUTING_API_URL must be an http(s) URL without credentials, query or fragment',
    );
  }

  const readSecret = (name: keyof Env): string | undefined => {
    const value = read(name);
    if (value && (value.length < MIN_SECRET_LENGTH || /\s/.test(value))) {
      errors.push(
        `${name} must be at least ${MIN_SECRET_LENGTH} characters, without whitespace`,
      );
    }
    return value || undefined;
  };
  const inboundSecret = readSecret('INBOUND_HMAC_SECRET');
  const outboundSecret = readSecret('OUTBOUND_HMAC_SECRET');
  const webhookUrl = read('OPS_APP_WEBHOOK_URL') || undefined;
  // One each, so that a request of one direction cannot be passed off as the
  // other.
  if (inboundSecret && inboundSecret === outboundSecret) {
    errors.push('INBOUND_HMAC_SECRET and OUTBOUND_HMAC_SECRET must differ');
  }
  if (webhookUrl && !outboundSecret) {
    errors.push('OUTBOUND_HMAC_SECRET must be set with OPS_APP_WEBHOOK_URL');
  }
  if (outboundSecret && !webhookUrl) {
    errors.push('OPS_APP_WEBHOOK_URL must be set with OUTBOUND_HMAC_SECRET');
  }
  if (webhookUrl && !isWebhookUrl(webhookUrl)) {
    errors.push(
      'OPS_APP_WEBHOOK_URL must be an http(s) URL without credentials or fragment',
    );
  } else if (
    webhookUrl &&
    nodeEnv === 'production' &&
    new URL(webhookUrl).protocol !== 'https:'
  ) {
    errors.push('OPS_APP_WEBHOOK_URL must use https in production');
  }

  if (
    errors.length > 0 ||
    !isNodeEnv(nodeEnv) ||
    !isRoutingProvider(routingProvider)
  ) {
    throw new Error(`Invalid environment: ${errors.join('; ')}`);
  }

  return {
    NODE_ENV: nodeEnv,
    PORT: port,
    DATABASE_URL: databaseUrl,
    CORS_ORIGINS: origins,
    JWT_PUBLIC_KEY: publicKey || undefined,
    JWT_ISSUER: issuer,
    JWT_AUDIENCE: audience,
    RATE_LIMIT_PER_MINUTE: perMinute,
    RATE_LIMIT_WRITES_PER_MINUTE: writesPerMinute,
    TRUST_PROXY_HOPS: proxyHops,
    DEMO_TOKENS_ENABLED: demoTokens,
    DEMO_COMPANIES: demoCompanies,
    WS_MAX_CONNECTIONS_PER_IP: socketsPerIp,
    WS_MAX_CONNECTIONS: maxSockets,
    SIMULATOR_ENABLED: simulatorEnabled,
    SIMULATOR_SPEED: simulatorSpeed,
    SIMULATOR_TICK_MS: simulatorTickMs,
    ROUTING_PROVIDER: routingProvider,
    ROUTING_API_URL: routingUrl,
    INBOUND_HMAC_SECRET: inboundSecret,
    OUTBOUND_HMAC_SECRET: outboundSecret,
    OPS_APP_WEBHOOK_URL: webhookUrl,
  };
}
