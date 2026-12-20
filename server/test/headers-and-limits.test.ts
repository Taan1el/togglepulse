import { afterEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import { createApp, type AppOptions } from '../src/app.js';
import { LOCAL_CSP } from '../../client/localBuild.js';

const contexts: Array<ReturnType<typeof createApp>> = [];
function makeApp(options: AppOptions = {}) {
  const ctx = createApp(':memory:', false, options);
  contexts.push(ctx);
  return ctx;
}
afterEach(() => {
  vi.restoreAllMocks();
  while (contexts.length) contexts.pop()!.db.close();
});

const directives = (policy: string) => new Map(policy.split(';').map((part) => {
  const [name, ...values] = part.trim().split(/\s+/);
  return [name, values.sort().join(' ')] as const;
}));

describe('security headers', () => {
  it.each(['/livez', '/api/health', '/api/flags', '/api/missing'])('sets the header set on %s', async (path) => {
    const res = await request(makeApp().app).get(path);
    expect(res.headers['strict-transport-security']).toMatch(/max-age=\d+/);
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['referrer-policy']).toBe('strict-origin-when-cross-origin');
    expect(res.headers['permissions-policy']).toBe('camera=(), microphone=(), geolocation=()');
    expect(res.headers['cross-origin-opener-policy']).toBe('same-origin');
    expect(res.headers['x-powered-by']).toBeUndefined();
  });

  it('marks every API response, errors included, as not cacheable', async () => {
    const { app } = makeApp();
    for (const [method, path] of [['get', '/api/flags'], ['get', '/api/flags/nope'], ['get', '/api/missing'], ['post', '/api/flags']] as const) {
      const res = await request(app)[method](path);
      expect(res.headers['cache-control'], `${method} ${path}`).toBe('no-store');
    }
  });

  it('serves the Content-Security-Policy of the Pages build, plus object-src and frame-ancestors', async () => {
    const res = await request(makeApp().app).get('/api/health');
    const sent = directives(res.headers['content-security-policy']);
    const pages = directives(LOCAL_CSP);
    for (const [name, value] of pages) expect(sent.get(name), name).toBe(value);
    expect(sent.get('object-src')).toBe("'none'");
    expect(sent.get('frame-ancestors')).toBe("'none'");
    expect([...sent.keys()].sort()).toEqual([...pages.keys(), 'object-src', 'frame-ancestors'].sort());
    expect(res.headers['content-security-policy']).not.toContain('upgrade-insecure-requests');
  });
});

describe('request bodies', () => {
  it('answers 415 when a body is not application/json', async () => {
    const res = await request(makeApp().app).post('/api/flags').set('Content-Type', 'text/plain').send('{"key":"a","name":"A"}');
    expect(res.status).toBe(415);
    expect(res.headers['content-type']).toMatch(/^application\/problem\+json/);
    expect(res.body).toMatchObject({ success: false, code: 'UNSUPPORTED_MEDIA_TYPE', status: 415 });
  });

  it('answers 415 for form bodies on the evaluate route', async () => {
    const res = await request(makeApp().app).post('/api/flags/x/evaluate').type('form').send({ context: 'x' });
    expect(res.status).toBe(415);
  });

  it('does not ask for a content type when there is no body', async () => {
    const { app } = makeApp();
    await request(app).post('/api/flags').send({ key: 'a', name: 'A' }).expect(201);
    const res = await request(app).post('/api/flags/a/killswitch');
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('VALIDATION_ERROR');
  });

  it('answers 413 above each route limit and still accepts a body under it', async () => {
    const { app } = makeApp();
    await request(app).post('/api/flags').send({ key: 'a', name: 'A' }).expect(201);
    const big = (bytes: number) => ({ padding: 'x'.repeat(bytes) });
    const rollout = await request(app).patch('/api/flags/a/rollout').send(big(9 * 1024));
    expect(rollout.status).toBe(413);
    expect(rollout.body.code).toBe('PAYLOAD_TOO_LARGE');
    expect(rollout.headers['content-type']).toMatch(/problem\+json/);
    await request(app).post('/api/flags/a/evaluate').send(big(70 * 1024)).expect(413);
    await request(app).post('/api/flags').send({ key: 'b', name: 'B', description: 'x'.repeat(900) }).expect(201);
    await request(app).post('/api/flags').send(big(2.5 * 1024 * 1024)).expect(413);
    // Under the limit it reaches validation, which refuses the unknown field.
    await request(app).patch('/api/flags/a/rollout').send(big(2 * 1024)).expect(400);
  });

  it('accepts the largest flag the validator allows within the create limit', async () => {
    const rules = Array.from({ length: 50 }, (_, i) => ({
      id: `r${i}`, attribute: 'a'.repeat(100), operator: 'IN', values: Array.from({ length: 20 }, () => 'v'.repeat(500)), serveValue: true,
    }));
    const environments = { production: { rules }, staging: { rules }, development: { rules } };
    const res = await request(makeApp().app).post('/api/flags').send({ key: 'huge', name: 'Huge', environments });
    expect(res.status).toBe(201);
  });
});

describe('rate limits', () => {
  const tight: AppOptions = { rateLimits: { adminPerMinute: 2, bulkPerMinute: 2 } };

  it('limits admin routes with a 429 problem and Retry-After', async () => {
    const { app } = makeApp(tight);
    await request(app).post('/api/flags').send({ key: 'a', name: 'A' }).expect(201);
    await request(app).patch('/api/flags/a/rollout').send({ rolloutPercentage: 5 }).expect(200);
    const res = await request(app).post('/api/flags/a/killswitch').send({ active: true });
    expect(res.status).toBe(429);
    expect(res.headers['content-type']).toMatch(/^application\/problem\+json/);
    expect(Number(res.headers['retry-after'])).toBeGreaterThanOrEqual(1);
    expect(res.body).toMatchObject({ success: false, code: 'RATE_LIMITED', status: 429, title: 'Too Many Requests' });
    expect(res.headers['cache-control']).toBe('no-store');
    await request(app).delete('/api/flags/a').expect(429);
  });

  it('limits the bulk reads separately from the admin routes', async () => {
    const { app } = makeApp(tight);
    await request(app).get('/api/flags').expect(200);
    await request(app).get('/api/audits').expect(200);
    await request(app).get('/api/changes').expect(429);
    await request(app).post('/api/flags').send({ key: 'b', name: 'B' }).expect(201);
  });

  it('never limits evaluation, single reads or the probes', async () => {
    const { app } = makeApp({ rateLimits: { adminPerMinute: 1, bulkPerMinute: 1 } });
    await request(app).post('/api/flags').send({ key: 'hot', name: 'Hot' }).expect(201);
    for (let i = 0; i < 40; i += 1) {
      const res = await request(app).post('/api/flags/hot/evaluate').send({ context: { userId: `u${i}` } });
      expect(res.status).toBe(200);
      expect(res.headers['ratelimit']).toBeUndefined();
      expect(res.headers['ratelimit-policy']).toBeUndefined();
    }
    for (let i = 0; i < 5; i += 1) {
      await request(app).get('/api/flags/hot').expect(200);
      await request(app).get('/livez').expect(200);
      await request(app).get('/readyz').expect(200);
      await request(app).get('/api/health').expect(200);
    }
  });

  it('ignores X-Forwarded-For unless a proxy hop count is configured', async () => {
    // express-rate-limit reports the first untrusted X-Forwarded-For header on the console; that is expected here.
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const direct = makeApp({ rateLimits: { adminPerMinute: 1, bulkPerMinute: 100 } }).app;
    await request(direct).post('/api/flags').set('X-Forwarded-For', '203.0.113.1').send({ key: 'a', name: 'A' }).expect(201);
    await request(direct).post('/api/flags').set('X-Forwarded-For', '203.0.113.2').send({ key: 'b', name: 'B' }).expect(429);

    const behindProxy = makeApp({ trustProxy: 1, rateLimits: { adminPerMinute: 1, bulkPerMinute: 100 } }).app;
    await request(behindProxy).post('/api/flags').set('X-Forwarded-For', '203.0.113.1').send({ key: 'a', name: 'A' }).expect(201);
    await request(behindProxy).post('/api/flags').set('X-Forwarded-For', '203.0.113.2').send({ key: 'b', name: 'B' }).expect(201);
    await request(behindProxy).post('/api/flags').set('X-Forwarded-For', '203.0.113.1').send({ key: 'c', name: 'C' }).expect(429);
  });

  it('never trusts every proxy', () => {
    expect(makeApp().app.get('trust proxy')).toBe(false);
    expect(makeApp({ trustProxy: 2 }).app.get('trust proxy')).toBe(2);
  });
});

describe('CORS', () => {
  it('is off by default, even for a request that names an origin', async () => {
    const res = await request(makeApp().app).get('/api/flags').set('Origin', 'https://evil.test');
    expect(res.status).toBe(200);
    expect(res.headers['access-control-allow-origin']).toBeUndefined();
    const preflight = await request(makeApp().app).options('/api/flags')
      .set('Origin', 'https://evil.test').set('Access-Control-Request-Method', 'POST');
    expect(preflight.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('allows only the listed origins and never reflects other ones or null', async () => {
    const { app } = makeApp({ corsOrigins: ['https://app.example.com'] });
    const allowed = await request(app).get('/api/flags').set('Origin', 'https://app.example.com');
    expect(allowed.headers['access-control-allow-origin']).toBe('https://app.example.com');
    expect(allowed.headers['access-control-expose-headers']).toMatch(/ETag/);
    for (const origin of ['https://evil.test', 'null', 'https://app.example.com.evil.test', 'http://app.example.com']) {
      const res = await request(app).get('/api/flags').set('Origin', origin);
      expect(res.headers['access-control-allow-origin'], origin).toBeUndefined();
    }
    const preflight = await request(app).options('/api/flags/a/rollout')
      .set('Origin', 'https://app.example.com').set('Access-Control-Request-Method', 'PATCH')
      .set('Access-Control-Request-Headers', 'content-type,if-match');
    expect(preflight.status).toBe(204);
    expect(preflight.headers['access-control-allow-headers']).toMatch(/If-Match/i);
  });
});
