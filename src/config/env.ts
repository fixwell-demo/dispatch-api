const NODE_ENVS = ['development', 'test', 'production'] as const;

export interface Env {
  NODE_ENV: (typeof NODE_ENVS)[number];
  PORT: number;
  DATABASE_URL: string;
  CORS_ORIGINS: string[];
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

  // Fail closed: development behaviour has to be asked for.
  const nodeEnv = read('NODE_ENV') || 'production';
  if (!isNodeEnv(nodeEnv)) {
    errors.push(`NODE_ENV must be one of ${NODE_ENVS.join(', ')}`);
  }

  const portText = read('PORT') || '3000';
  const port = Number(portText);
  if (!/^\d+$/.test(portText) || port < 1 || port > 65535) {
    errors.push('PORT must be an integer from 1 to 65535');
  }

  const databaseUrl = read('DATABASE_URL');
  if (!/^postgres(ql)?:\/\//.test(databaseUrl)) {
    errors.push(
      'DATABASE_URL is required and must start with postgresql:// or postgres://',
    );
  }

  const origins = read('CORS_ORIGINS')
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean);
  if (!origins.every(isHttpOrigin)) {
    errors.push(
      'CORS_ORIGINS must be a comma-separated list of http(s) origins (scheme://host[:port])',
    );
  }

  if (errors.length > 0 || !isNodeEnv(nodeEnv)) {
    throw new Error(`Invalid environment: ${errors.join('; ')}`);
  }

  return {
    NODE_ENV: nodeEnv,
    PORT: port,
    DATABASE_URL: databaseUrl,
    CORS_ORIGINS: origins,
  };
}
