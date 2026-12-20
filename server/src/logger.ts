import { randomUUID } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import pino, { type DestinationStream, type Logger } from 'pino';
import type { LogLevel } from './config.js';

export type { Logger };

// Anything that can carry a credential is replaced before it reaches a log line.
export const REDACT_PATHS = [
  'password', 'token', 'secret', 'authorization', 'cookie', 'apiKey',
  '*.password', '*.token', '*.secret', '*.authorization', '*.cookie', '*.apiKey',
  'req.headers.authorization', 'req.headers.cookie', 'req.headers["x-api-key"]',
  'res.headers["set-cookie"]',
];

const MAX_LOGGED_URL = 200;

// Only what is needed to follow a request. Headers and bodies are never logged, and the URL is capped.
export const httpSerializers = {
  req: (req: { id?: unknown; method?: string; url?: string }) => ({
    id: req.id, method: req.method, url: String(req.url ?? '').slice(0, MAX_LOGGED_URL),
  }),
  res: (res: { statusCode?: number }) => ({ statusCode: res.statusCode }),
};

export function createLogger(level: LogLevel, destination?: DestinationStream): Logger {
  return pino({
    level,
    base: { service: 'togglepulse' },
    timestamp: pino.stdTimeFunctions.isoTime,
    redact: { paths: REDACT_PATHS, censor: '[Redacted]' },
    serializers: httpSerializers,
  }, destination);
}

const VALID_REQUEST_ID = /^[A-Za-z0-9._-]{1,64}$/;

/** Uses the caller's X-Request-Id when it is short and plain, otherwise makes a new one. */
export function requestIdFor(incoming: unknown): string {
  return typeof incoming === 'string' && VALID_REQUEST_ID.test(incoming) ? incoming : randomUUID();
}

export function assignRequestId(req: IncomingMessage & { id?: unknown }, res: ServerResponse): string {
  const id = requestIdFor(req.headers['x-request-id']);
  req.id = id;
  res.setHeader('X-Request-Id', id);
  return id;
}
