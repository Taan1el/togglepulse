import { afterEach, describe, expect, it, vi } from 'vitest';
import { ConfigError, parseCorsOrigins, readConfig } from '../src/config.js';
import { createLogger, requestIdFor } from '../src/logger.js';
import { createShutdown } from '../src/shutdown.js';

const lines = () => {
  const out: string[] = [];
  return { out, stream: { write: (line: string) => { out.push(line); } } };
};

describe('graceful shutdown', () => {
  const setup = (overrides: Partial<{ close: (cb: (err?: Error) => void) => void; dbClose: () => void }> = {}) => {
    const order: string[] = [];
    const server = {
      close: vi.fn((cb: (err?: Error) => void) => { order.push('close'); (overrides.close ?? ((done) => queueMicrotask(() => done())))(cb); }),
      closeIdleConnections: vi.fn(() => { order.push('idle'); }),
      closeAllConnections: vi.fn(() => { order.push('all'); }),
    };
    const database = { close: vi.fn(overrides.dbClose ?? (() => { order.push('db'); })) };
    const lifecycle = { shuttingDown: false };
    const exit = vi.fn((code: number) => { order.push(`exit ${code}`); });
    const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
    const shutdown = createShutdown({ server, database, lifecycle, logger, exit, timeoutMs: 10_000 });
    return { server, database, lifecycle, exit, logger, shutdown, order };
  };

  afterEach(() => { vi.useRealTimers(); });

  it('stops being ready, closes the server and idle connections, then the database, then exits 0', async () => {
    const t = setup();
    const done = t.shutdown('SIGTERM');
    expect(t.lifecycle.shuttingDown).toBe(true);
    await done;
    expect(t.order).toEqual(['close', 'idle', 'db', 'exit 0']);
    expect(t.logger.info).toHaveBeenCalledWith({ signal: 'SIGTERM' }, 'shutdown started');
  });

  it('runs once however many signals arrive', async () => {
    const t = setup();
    await Promise.all([t.shutdown('SIGTERM'), t.shutdown('SIGINT')]);
    expect(t.server.close).toHaveBeenCalledTimes(1);
    expect(t.exit).toHaveBeenCalledTimes(1);
  });

  it('forces the exit after the timeout when connections stay open', async () => {
    vi.useFakeTimers();
    const t = setup({ close: () => { /* never finishes */ } });
    const done = t.shutdown('SIGTERM');
    await vi.advanceTimersByTimeAsync(9_999);
    expect(t.exit).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    await done;
    expect(t.server.closeAllConnections).toHaveBeenCalled();
    expect(t.order.slice(-2)).toEqual(['db', 'exit 1']);
    expect(t.logger.error).toHaveBeenCalled();
  });

  it('exits 1 when the database does not close cleanly', async () => {
    const t = setup({ dbClose: () => { throw new Error('busy'); } });
    await t.shutdown('SIGINT');
    expect(t.exit).toHaveBeenCalledWith(1);
  });
});


describe('request ids and redaction', () => {
  it('replaces an unusable X-Request-Id with a generated one', () => {
    for (const bad of ['', 'has space', 'new\nline', 'x'.repeat(65), '<script>']) {
      const id = requestIdFor(bad);
      expect(id).not.toBe(bad);
      expect(id).toMatch(/^[0-9a-f-]{36}$/);
    }
    expect(requestIdFor(undefined)).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('redacts credentials in whatever is logged', () => {
    const { out, stream } = lines();
    const log = createLogger('info', stream);
    log.info({
      authorization: 'Bearer abc', password: 'pw', user: { token: 't0k', cookie: 'sid=1' },
      req: { id: 'x', method: 'GET', url: '/', headers: { authorization: 'Bearer abc', cookie: 'sid=1' } },
    }, 'check');
    const text = out.join('');
    expect(text).not.toMatch(/Bearer abc|"pw"|t0k|sid=1/);
    expect(text).toContain('[Redacted]');
  });
});

describe('configuration', () => {
  it('uses safe defaults', () => {
    expect(readConfig({})).toEqual({
      port: 4000, trustProxy: false, corsOrigins: [], logLevel: 'info',
      rateLimits: { adminPerMinute: 60, bulkPerMinute: 120 },
    });
    expect(readConfig({ NODE_ENV: 'test' }).logLevel).toBe('silent');
  });

  it('reads the documented variables', () => {
    expect(readConfig({
      PORT: '8080', TRUST_PROXY: '2', LOG_LEVEL: 'WARN', CORS_ORIGINS: 'https://a.example, http://localhost:5173',
      RATE_LIMIT_ADMIN_PER_MINUTE: '10', RATE_LIMIT_BULK_PER_MINUTE: '20',
    })).toEqual({
      port: 8080, trustProxy: 2, corsOrigins: ['https://a.example', 'http://localhost:5173'], logLevel: 'warn',
      rateLimits: { adminPerMinute: 10, bulkPerMinute: 20 },
    });
  });

  it.each([
    [{ PORT: '0' }], [{ PORT: 'abc' }], [{ PORT: '70000' }], [{ TRUST_PROXY: 'true' }], [{ TRUST_PROXY: '-1' }],
    [{ LOG_LEVEL: 'loud' }], [{ RATE_LIMIT_ADMIN_PER_MINUTE: '0' }], [{ RATE_LIMIT_BULK_PER_MINUTE: '1.5' }],
    [{ CORS_ORIGINS: '*' }], [{ CORS_ORIGINS: 'null' }], [{ CORS_ORIGINS: 'https://a.example/path' }], [{ CORS_ORIGINS: 'ftp://a.example' }],
  ])('refuses %o at start', (env) => {
    expect(() => readConfig(env)).toThrow(ConfigError);
  });

  it('treats an empty CORS_ORIGINS as off', () => {
    expect(parseCorsOrigins('')).toEqual([]);
    expect(parseCorsOrigins(undefined)).toEqual([]);
  });
});

