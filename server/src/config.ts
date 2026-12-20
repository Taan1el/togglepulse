// Settings come from environment variables and are checked once at start, so a typo
// stops the server with a clear message instead of changing behavior quietly.
export class ConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ConfigError';
  }
}

export const LOG_LEVELS = ['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'] as const;
export type LogLevel = (typeof LOG_LEVELS)[number];

export interface ServerConfig {
  port: number;
  /** Number of proxy hops to trust for client IPs, or false to trust none. */
  trustProxy: number | false;
  /** Exact origins allowed to call the API from a browser. Empty means CORS is off. */
  corsOrigins: string[];
  logLevel: LogLevel;
  rateLimits: { adminPerMinute: number; bulkPerMinute: number };
}

type Env = Record<string, string | undefined>;

function whole(env: Env, name: string, fallback: number, min: number, max: number): number {
  const raw = env[name]?.trim();
  if (!raw) return fallback;
  const value = /^\d+$/.test(raw) ? Number(raw) : NaN;
  if (!Number.isSafeInteger(value) || value < min || value > max) {
    throw new ConfigError(`${name} must be a whole number from ${min} to ${max}.`);
  }
  return value;
}

export function parseCorsOrigins(raw: string | undefined): string[] {
  const entries = (raw ?? '').split(',').map((entry) => entry.trim()).filter(Boolean);
  return [...new Set(entries.map((entry) => {
    let origin = '';
    try {
      const url = new URL(entry);
      if (url.protocol === 'http:' || url.protocol === 'https:') origin = url.origin;
    } catch { /* reported below */ }
    if (!origin || origin !== entry) {
      throw new ConfigError(`CORS_ORIGINS entries must be exact origins such as https://app.example.com, not "${entry.slice(0, 60)}".`);
    }
    return origin;
  }))];
}

export function readConfig(env: Env = process.env): ServerConfig {
  const level = (env.LOG_LEVEL?.trim() || (env.NODE_ENV === 'test' ? 'silent' : 'info')).toLowerCase();
  if (!(LOG_LEVELS as readonly string[]).includes(level)) {
    throw new ConfigError(`LOG_LEVEL must be one of ${LOG_LEVELS.join(', ')}.`);
  }
  const hops = whole(env, 'TRUST_PROXY', 0, 0, 10);
  return {
    port: whole(env, 'PORT', 4000, 1, 65535),
    trustProxy: hops === 0 ? false : hops,
    corsOrigins: parseCorsOrigins(env.CORS_ORIGINS),
    logLevel: level as LogLevel,
    rateLimits: {
      adminPerMinute: whole(env, 'RATE_LIMIT_ADMIN_PER_MINUTE', 60, 1, 1_000_000),
      bulkPerMinute: whole(env, 'RATE_LIMIT_BULK_PER_MINUTE', 120, 1, 1_000_000),
    },
  };
}
