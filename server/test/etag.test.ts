import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { flagEtag, ifMatchAllows, MalformedIfMatchError } from '../src/http/etag.js';

let ctx: ReturnType<typeof createApp>;
beforeEach(async () => {
  ctx = createApp(':memory:', false);
  await request(ctx.app).post('/api/flags').send({ key: 'checkout', name: 'Checkout' }).expect(201);
});
afterEach(() => { ctx.db.close(); });

const etagOf = async () => (await request(ctx.app).get('/api/flags/checkout').expect(200)).headers.etag as string;
const rollout = (value: number) => request(ctx.app).patch('/api/flags/checkout/rollout').send({ environment: 'production', rolloutPercentage: value });

describe('ETag and If-Match on flag edits', () => {
  it('sends a strong ETag with a flag, a created flag and an edited flag', async () => {
    const created = await request(ctx.app).post('/api/flags').send({ key: 'second', name: 'Second' }).expect(201);
    expect(created.headers.etag).toMatch(/^"[A-Za-z0-9_-]{32}"$/);
    const first = await etagOf();
    expect(first).toMatch(/^"[A-Za-z0-9_-]{32}"$/);
    const edited = await rollout(10).expect(200);
    expect(edited.headers.etag).toBe(await etagOf());
    expect(edited.headers.etag).not.toBe(first);
  });

  it('applies an edit that carries the current ETag and returns the next one', async () => {
    const tag = await etagOf();
    const res = await request(ctx.app).patch('/api/flags/checkout/rollout').set('If-Match', tag)
      .send({ environment: 'production', rolloutPercentage: 20 }).expect(200);
    expect(res.body.data.environments.production.rolloutPercentage).toBe(20);
    expect(res.headers.etag).not.toBe(tag);
  });

  it('answers 412 with a problem when another client edited the flag first, and changes nothing', async () => {
    const mine = await etagOf();
    await rollout(30).expect(200);
    const res = await request(ctx.app).patch('/api/flags/checkout/rollout').set('If-Match', mine)
      .send({ environment: 'production', rolloutPercentage: 70 });
    expect(res.status).toBe(412);
    expect(res.headers['content-type']).toMatch(/^application\/problem\+json/);
    expect(res.body).toMatchObject({ success: false, code: 'PRECONDITION_FAILED', status: 412 });
    expect((await request(ctx.app).get('/api/flags/checkout')).body.data.environments.production.rolloutPercentage).toBe(30);
    const kill = await request(ctx.app).post('/api/flags/checkout/killswitch').set('If-Match', mine).send({ active: true });
    expect(kill.status).toBe(412);
    const del = await request(ctx.app).delete('/api/flags/checkout').set('If-Match', mine);
    expect(del.status).toBe(412);
    await request(ctx.app).get('/api/flags/checkout').expect(200);
    const changes = await request(ctx.app).get('/api/changes?flagKey=checkout').expect(200);
    expect(changes.body.data).toHaveLength(2);
  });

  it('does not require If-Match, so existing clients keep working', async () => {
    await rollout(5).expect(200);
    await request(ctx.app).post('/api/flags/checkout/killswitch').send({ active: true }).expect(200);
    await request(ctx.app).delete('/api/flags/checkout').expect(200);
  });

  it('keeps the ETag when only evaluation counters change, so edits do not fail under traffic', async () => {
    const tag = await etagOf();
    for (let i = 0; i < 3; i += 1) {
      await request(ctx.app).post('/api/flags/checkout/evaluate').send({ context: { userId: `u${i}` } }).expect(200);
    }
    expect(await etagOf()).toBe(tag);
    await request(ctx.app).patch('/api/flags/checkout/rollout').set('If-Match', tag)
      .send({ environment: 'production', rolloutPercentage: 1 }).expect(200);
  });

  it('accepts * and a list of tags, and refuses weak or malformed values', async () => {
    const tag = await etagOf();
    await rollout(2).set('If-Match', '*').expect(200);
    const next = await etagOf();
    await rollout(3).set('If-Match', `"stale", ${next}`).expect(200);
    const after = await etagOf();
    expect((await rollout(4).set('If-Match', `W/${after}`)).status).toBe(412);
    expect((await rollout(4).set('If-Match', tag)).status).toBe(412);
    const malformed = await rollout(4).set('If-Match', 'not-a-tag');
    expect(malformed.status).toBe(400);
    expect(malformed.body.code).toBe('VALIDATION_ERROR');
  });

  it('answers 304 to a repeated read with If-None-Match', async () => {
    const tag = await etagOf();
    await request(ctx.app).get('/api/flags/checkout').set('If-None-Match', tag).expect(304);
  });

  it('refuses a conditional delete of a flag that no longer exists', async () => {
    const tag = await etagOf();
    await request(ctx.app).delete('/api/flags/checkout').set('If-Match', tag).expect(200);
    await request(ctx.app).delete('/api/flags/checkout').set('If-Match', tag).expect(412);
  });

  it('computes tags from the configuration only', () => {
    const base = {
      key: 'a', name: 'A', description: '', tags: [], evaluationCount: 0, createdAt: 'x', updatedAt: 'y',
      environments: { production: { enabled: true, killSwitchActive: false, rolloutPercentage: 1, rules: [] } },
    };
    expect(flagEtag(base)).toBe(flagEtag({ ...base, evaluationCount: 9, updatedAt: 'z' }));
    expect(flagEtag(base)).not.toBe(flagEtag({ ...base, name: 'B' }));
    expect(ifMatchAllows('*', '"x"')).toBe(true);
    expect(ifMatchAllows('"y", "x"', '"x"')).toBe(true);
    expect(ifMatchAllows('W/"x"', '"x"')).toBe(false);
    expect(() => ifMatchAllows('x', '"x"')).toThrow(MalformedIfMatchError);
  });
});
