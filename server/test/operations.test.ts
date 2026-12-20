import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { createLogger } from '../src/logger.js';

const lines = () => {
  const out: string[] = [];
  return { out, stream: { write: (line: string) => { out.push(line); } } };
};

describe('probes', () => {
  let ctx: ReturnType<typeof createApp>;
  beforeEach(() => { ctx = createApp(':memory:', false); });
  afterEach(() => { try { ctx.db.close(); } catch { /* closed by the test */ } });

  it('answers /livez without touching the database and keeps /api/health', async () => {
    ctx.db.close();
    const live = await request(ctx.app).get('/livez').expect(200);
    expect(live.body).toEqual({ status: 'alive' });
    await request(ctx.app).get('/api/health').expect(200);
  });

  it('answers /readyz when the database answers', async () => {
    const res = await request(ctx.app).get('/readyz').expect(200);
    expect(res.body).toEqual({ status: 'ready' });
    expect(res.headers['cache-control']).toBe('no-store');
  });

  it('answers /readyz with 503 when the database does not answer', async () => {
    ctx.db.close();
    const res = await request(ctx.app).get('/readyz').expect(503);
    expect(res.headers['content-type']).toMatch(/^application\/problem\+json/);
    expect(res.body).toMatchObject({ code: 'SERVICE_UNAVAILABLE', status: 503 });
    expect(JSON.stringify(res.body)).not.toMatch(/closed|sqlite|node:|stack/i);
  });

  it('answers /readyz with 503 and closes connections once shutdown has started', async () => {
    ctx.lifecycle.shuttingDown = true;
    const res = await request(ctx.app).get('/readyz').expect(503);
    expect(res.body.detail).toMatch(/shutting down/);
    expect(res.headers.connection).toBe('close');
    await request(ctx.app).get('/livez').expect(200);
  });
});


describe('logging', () => {
  it('writes JSON lines with a request id, and echoes a valid X-Request-Id', async () => {
    const { out, stream } = lines();
    const ctx = createApp(':memory:', false, { logger: createLogger('info', stream) });
    const res = await request(ctx.app).get('/api/flags').set('X-Request-Id', 'abc-123.DEF_4').expect(200);
    ctx.db.close();
    expect(res.headers['x-request-id']).toBe('abc-123.DEF_4');
    const entry = out.map((line) => JSON.parse(line)).find((line) => line.req?.url === '/api/flags');
    expect(entry).toMatchObject({ level: 30, service: 'togglepulse', req: { id: 'abc-123.DEF_4', method: 'GET' }, res: { statusCode: 200 } });
    expect(Object.keys(entry.req)).not.toContain('headers');
  });

  it('keeps a hostile URL on one capped line', async () => {
    const { out, stream } = lines();
    const ctx = createApp(':memory:', false, { logger: createLogger('info', stream) });
    await request(ctx.app).get(`/api/audits?flagKey=${'a'.repeat(150)}%0D%0Ainjected&x=${'b'.repeat(400)}`);
    ctx.db.close();
    expect(out.every((line) => line.endsWith('\n') && !line.slice(0, -1).includes('\n'))).toBe(true);
    const url = out.map((line) => JSON.parse(line)).find((line) => line.req)?.req.url as string;
    expect(url.length).toBeLessThanOrEqual(200);
  });

  it('logs a rate limit and the reason for a rejected request', async () => {
    const { out, stream } = lines();
    const ctx = createApp(':memory:', false, { logger: createLogger('info', stream), rateLimits: { adminPerMinute: 1, bulkPerMinute: 1 } });
    await request(ctx.app).post('/api/flags').send({ key: 'a', name: 'A' }).expect(201);
    await request(ctx.app).post('/api/flags').send({ key: 'b', name: 'B' }).expect(429);
    await request(ctx.app).get('/api/flags/missing').expect(404);
    ctx.db.close();
    const entries = out.map((line) => JSON.parse(line));
    expect(entries.some((entry) => entry.msg === 'flag created' && entry.flagKey === 'a')).toBe(true);
    expect(entries.some((entry) => entry.msg === 'rate limit reached' && entry.level === 40)).toBe(true);
    expect(entries.some((entry) => entry.res?.statusCode === 404 && entry.code === 'NOT_FOUND' && entry.level === 40)).toBe(true);
  });

  it('logs evaluation successes at debug only, and a failure at error level without the message text', async () => {
    const { out, stream } = lines();
    const ctx = createApp(':memory:', false, { logger: createLogger('info', stream) });
    await request(ctx.app).post('/api/flags').send({ key: 'a', name: 'A' }).expect(201);
    out.length = 0;
    await request(ctx.app).post('/api/flags/a/evaluate').send({ context: { userId: 'u' } }).expect(200);
    expect(out).toHaveLength(0);
    vi.spyOn(ctx.service, 'getAllFlags').mockImplementation(() => { throw new Error('secret detail'); });
    const res = await request(ctx.app).get('/api/flags').expect(500);
    ctx.db.close();
    expect(res.text).not.toContain('secret detail');
    expect(out.some((line) => JSON.parse(line).level === 50)).toBe(true);
    vi.restoreAllMocks();
  });

  it('has no console calls in the server source', () => {
    const walk = (dir: string): string[] => readdirSync(dir).flatMap((name) => {
      const path = join(dir, name);
      return statSync(path).isDirectory() ? walk(path) : path.endsWith('.ts') ? [path] : [];
    });
    const src = new URL('../src', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');
    const offenders = walk(src).filter((file) => /\bconsole\.(log|error|warn|info|debug)\b/.test(readFileSync(file, 'utf8')));
    expect(offenders).toEqual([]);
  });
});
