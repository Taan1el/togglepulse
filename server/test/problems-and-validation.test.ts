import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.js';

let ctx: ReturnType<typeof createApp>;
beforeEach(async () => {
  ctx = createApp(':memory:', false);
  await request(ctx.app).post('/api/flags').send({ key: 'checkout', name: 'Checkout' }).expect(201);
});
afterEach(() => { vi.restoreAllMocks(); ctx.db.close(); });

describe('problem responses', () => {
  it('describes a bad request as application/problem+json and keeps the earlier fields', async () => {
    const res = await request(ctx.app).post('/api/flags').set('X-Request-Id', 'req-from-caller-1').send({ key: '', name: '' });
    expect(res.status).toBe(400);
    expect(res.headers['content-type']).toMatch(/^application\/problem\+json/);
    expect(res.body).toEqual({
      success: false,
      code: 'VALIDATION_ERROR',
      error: 'Key and Name are required',
      type: 'urn:togglepulse:problem:validation-error',
      title: 'Bad Request',
      status: 400,
      detail: 'Key and Name are required',
      instance: 'urn:request:req-from-caller-1',
    });
  });

  it.each([
    ['unknown flag', () => request(ctx.app).get('/api/flags/nope'), 404, 'NOT_FOUND'],
    ['unknown route', () => request(ctx.app).get('/api/nope'), 404, 'NOT_FOUND'],
    ['broken JSON', () => request(ctx.app).post('/api/flags').set('Content-Type', 'application/json').send('{"key":'), 400, 'INVALID_JSON'],
  ])('answers %s as a problem', async (_name, call, status, code) => {
    const res = await call();
    expect(res.status).toBe(status);
    expect(res.headers['content-type']).toMatch(/^application\/problem\+json/);
    expect(res.body).toMatchObject({ success: false, code, status });
    expect(res.body.instance).toBe(`urn:request:${res.headers['x-request-id']}`);
  });

  it('answers an unexpected failure with a generic body and keeps the details in the log', async () => {
    const secret = 'SELECT * FROM feature_flags WHERE key = secret at C:\\app\\server\\db.sqlite';
    vi.spyOn(ctx.service, 'getAllFlags').mockImplementation(() => { throw new Error(secret); });
    const res = await request(ctx.app).get('/api/flags');
    expect(res.status).toBe(500);
    expect(res.headers['content-type']).toMatch(/^application\/problem\+json/);
    expect(res.body).toMatchObject({ success: false, code: 'INTERNAL_ERROR', error: 'Failed to list flags', status: 500, title: 'Internal Server Error' });
    const text = JSON.stringify(res.body);
    expect(text).not.toMatch(/SELECT|sqlite|C:\\|\.ts|\.js|stack|at /);
  });

  it('answers a path that cannot be decoded as a 400 problem, not a 500', async () => {
    const res = await request(ctx.app).get('/api/flags/%E0%A4%A');
    expect(res.status).toBe(400);
    expect(res.headers['content-type']).toMatch(/^application\/problem\+json/);
    expect(res.body).toMatchObject({ success: false, code: 'VALIDATION_ERROR', status: 400 });
    expect(JSON.stringify(res.body)).not.toMatch(/decode|node_modules|stack/);
  });
});

describe('closed request shapes', () => {
  const post = (path: string, body: unknown) => request(ctx.app).post(path).send(body as object);
  const patch = (path: string, body: unknown) => request(ctx.app).patch(path).send(body as object);

  it.each([
    ['an unknown flag field', { key: 'a', name: 'A', owner: 'me' }],
    ['an unknown environment', { key: 'a', name: 'A', environments: { qa: {} } }],
    ['an unknown environment field', { key: 'a', name: 'A', environments: { production: { percent: 1 } } }],
    ['an unknown rule field', { key: 'a', name: 'A', environments: { production: { rules: [{ id: 'r', attribute: 'x', operator: 'IN', values: ['1'], serveValue: true, extra: 1 }] } } }],
    ['a body that is not an object', ['a']],
    ['a key over 100 characters', { key: 'k'.repeat(101), name: 'A' }],
    ['a name over 200 characters', { key: 'a', name: 'n'.repeat(201) }],
    ['a description over 1000 characters', { key: 'a', name: 'A', description: 'd'.repeat(1001) }],
    ['a description that is not text', { key: 'a', name: 'A', description: 5 }],
    ['more than 20 tags', { key: 'a', name: 'A', tags: Array.from({ length: 21 }, (_, i) => `t${i}`) }],
    ['a tag that is not text', { key: 'a', name: 'A', tags: [1] }],
    ['a tag over 100 characters', { key: 'a', name: 'A', tags: ['t'.repeat(101)] }],
    ['more than 50 rules', { key: 'a', name: 'A', environments: { production: { rules: Array.from({ length: 51 }, (_, i) => ({ id: `r${i}`, attribute: 'x', operator: 'IN', values: ['1'], serveValue: true })) } } }],
    ['more than 20 values in a rule', { key: 'a', name: 'A', environments: { production: { rules: [{ id: 'r', attribute: 'x', operator: 'IN', values: Array.from({ length: 21 }, (_, i) => `${i}`), serveValue: true }] } } }],
    ['a rule value over 500 characters', { key: 'a', name: 'A', environments: { production: { rules: [{ id: 'r', attribute: 'x', operator: 'IN', values: ['v'.repeat(501)], serveValue: true }] } } }],
    ['a reserved rule attribute', { key: 'a', name: 'A', environments: { production: { rules: [{ id: 'r', attribute: '__proto__', operator: 'IN', values: ['1'], serveValue: true }] } } }],
  ])('rejects %s when creating a flag', async (_name, body) => {
    const res = await post('/api/flags', body).expect(400);
    expect(res.body.code).toBe('VALIDATION_ERROR');
  });

  it.each([
    ['an unknown field', { rolloutPercentage: 5, note: 'x' }],
    ['an environment that is not text', { environment: 3 }],
    ['an environment over 100 characters', { environment: 'e'.repeat(101) }],
    ['a body that is not an object', [1]],
  ])('rejects %s on a rollout update', async (_name, body) => {
    const res = await patch('/api/flags/checkout/rollout', body).expect(400);
    expect(res.body.code).toBe('VALIDATION_ERROR');
  });

  it.each([
    ['no active value', {}],
    ['an unknown field', { active: true, reason: 'x' }],
  ])('rejects %s on a kill switch request', async (_name, body) => {
    await post('/api/flags/checkout/killswitch', body).expect(400);
    const stored = await request(ctx.app).get('/api/flags/checkout').expect(200);
    expect(stored.body.data.environments.production.killSwitchActive).toBe(false);
  });

  it.each([
    ['an unknown field', { context: { userId: 'u' }, debug: true }],
    ['an unknown context field', { context: { userId: 'u', role: 'x' } }],
    ['a userId over 500 characters', { context: { userId: 'u'.repeat(501) } }],
    ['attributes that are not an object', { context: { userId: 'u', attributes: ['a'] } }],
    ['more than 50 attributes', { context: { userId: 'u', attributes: Object.fromEntries(Array.from({ length: 51 }, (_, i) => [`a${i}`, 'x'])) } }],
    ['a nested attribute', { context: { userId: 'u', attributes: { a: { b: 1 } } } }],
    ['an attribute value over 500 characters', { context: { userId: 'u', attributes: { a: 'x'.repeat(501) } } }],
    ['a reserved attribute name', { context: { userId: 'u', attributes: JSON.parse('{"__proto__": "x"}') } }],
    ['an environment that is not text', { environment: [], context: { userId: 'u' } }],
  ])('rejects %s when evaluating', async (_name, body) => {
    const res = await post('/api/flags/checkout/evaluate', body).expect(400);
    expect(res.body.code).toBe('VALIDATION_ERROR');
    expect((await request(ctx.app).get('/api/flags/checkout/stats')).body.data.totalEvaluations).toBe(0);
  });

  it('still evaluates a normal request, including an environment with no configuration', async () => {
    const ok = await post('/api/flags/checkout/evaluate', { environment: 'production', context: { userId: 'u', attributes: { plan: 'pro', beta: true, seats: 4 } } });
    expect(ok.status).toBe(200);
    const unknown = await post('/api/flags/checkout/evaluate', { environment: 'qa', context: { userId: 'u' } });
    expect(unknown.body.data.reason).toBe('DEFAULT_OFF');
  });

  it.each([
    ['/api/audits?flagKey=a&flagKey=b', 'repeated'],
    ['/api/audits?color=red', 'unknown'],
    ['/api/changes?color=red', 'unknown'],
    ['/api/changes?flagKey[a]=1', 'nested'],
    [`/api/audits?flagKey=${'k'.repeat(201)}`, 'too long'],
  ])('rejects the query string %s (%s)', async (path) => {
    const res = await request(ctx.app).get(path).expect(400);
    expect(res.body.code).toBe('VALIDATION_ERROR');
  });

  it('rejects a flag key parameter over 200 characters', async () => {
    await request(ctx.app).get(`/api/flags/${'k'.repeat(201)}`).expect(400);
  });

  it('keeps the accepted queries working', async () => {
    await request(ctx.app).get('/api/audits?flagKey=checkout&limit=5').expect(200);
    await request(ctx.app).get('/api/changes?flagKey=checkout&limit=5').expect(200);
    await request(ctx.app).get('/api/changes?limit=0').expect(400);
  });
});

describe('queries are parameterized', () => {
  it('has no SQL built with template values in the repository or schema code', async () => {
    const { readFileSync } = await import('node:fs');
    const { fileURLToPath } = await import('node:url');
    const dir = fileURLToPath(new URL('../src/', import.meta.url));
    const repository = readFileSync(`${dir}repositories/flag.repository.ts`, 'utf8');
    expect(repository).not.toMatch(/(prepare|exec)\(\s*`[^`]*\$\{/);
    expect(repository).not.toMatch(/sql \+= .*\$\{/);
  });

  it('treats quotes in a flag key as data', async () => {
    const key = "x' OR '1'='1";
    await request(ctx.app).get(`/api/flags/${encodeURIComponent(key)}`).expect(404);
    await request(ctx.app).get(`/api/audits?flagKey=${encodeURIComponent(key)}`).expect(200).then((res) => expect(res.body.data).toEqual([]));
  });
});
