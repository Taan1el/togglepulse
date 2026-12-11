import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { diffEnvironment, parseChangeLimit } from '../../shared/changes.js';

describe('Configuration change history', () => {
  let ctx: ReturnType<typeof createApp>;
  beforeEach(async () => {
    ctx = createApp(':memory:', false);
    await request(ctx.app).post('/api/flags').send({ key: 'checkout', name: 'Checkout' }).expect(201);
  });
  afterEach(() => { ctx.db.close(); });

  const changes = async (query = '') => (await request(ctx.app).get(`/api/changes${query}`).expect(200)).body.data;

  it('records the creation of a flag', async () => {
    const [created] = await changes('?flagKey=checkout');
    expect(created).toMatchObject({ flagKey: 'checkout', action: 'created', environment: null, changes: [] });
    expect(created.id).toMatch(/^chg_[0-9a-f]{12}$/);
    expect(Number.isNaN(Date.parse(created.timestamp))).toBe(false);
  });

  it('records a rollout change with the value before and after', async () => {
    await request(ctx.app).patch('/api/flags/checkout/rollout')
      .send({ environment: 'staging', rolloutPercentage: 25 }).expect(200);
    const [latest] = await changes('?flagKey=checkout');
    expect(latest).toMatchObject({
      action: 'updated',
      environment: 'staging',
      changes: [{ field: 'rolloutPercentage', from: 100, to: 25 }],
    });
  });

  it('records the clamped value that was stored, not the one sent', async () => {
    await request(ctx.app).patch('/api/flags/checkout/rollout').send({ rolloutPercentage: 140 }).expect(200);
    const [latest] = await changes('?flagKey=checkout');
    expect(latest.changes).toEqual([{ field: 'rolloutPercentage', from: 0, to: 100 }]);
  });

  it('records engaging and releasing the kill switch', async () => {
    await request(ctx.app).post('/api/flags/checkout/killswitch').send({ environment: 'production', active: true }).expect(200);
    await request(ctx.app).post('/api/flags/checkout/killswitch').send({ environment: 'production', active: false }).expect(200);
    const [released, engaged] = await changes('?flagKey=checkout');
    expect(engaged.changes).toEqual([{ field: 'killSwitchActive', from: false, to: true }]);
    expect(released.changes).toEqual([{ field: 'killSwitchActive', from: true, to: false }]);
    expect(released.environment).toBe('production');
  });

  it('lists every field one request changed in a single record', async () => {
    await request(ctx.app).patch('/api/flags/checkout/rollout')
      .send({ environment: 'development', enabled: false, rolloutPercentage: 10 }).expect(200);
    const [latest] = await changes('?flagKey=checkout');
    expect(latest.changes).toEqual([
      { field: 'enabled', from: true, to: false },
      { field: 'rolloutPercentage', from: 100, to: 10 },
    ]);
  });

  it('records nothing when a request leaves every value as it was', async () => {
    await request(ctx.app).patch('/api/flags/checkout/rollout').send({ rolloutPercentage: 0 }).expect(200);
    expect(await changes('?flagKey=checkout')).toHaveLength(1);
  });

  it('records nothing for a rejected update', async () => {
    await request(ctx.app).patch('/api/flags/checkout/rollout').send({ enabled: 'yes' }).expect(400);
    await request(ctx.app).patch('/api/flags/missing/rollout').send({ rolloutPercentage: 5 }).expect(404);
    expect(await changes()).toHaveLength(1);
  });

  it('keeps the history of a deleted flag and records the deletion', async () => {
    await request(ctx.app).patch('/api/flags/checkout/rollout').send({ rolloutPercentage: 5 }).expect(200);
    await request(ctx.app).delete('/api/flags/checkout').expect(200);
    const history = await changes('?flagKey=checkout');
    expect(history.map((c: { action: string }) => c.action)).toEqual(['deleted', 'updated', 'created']);
  });

  it('does not record deleting a flag that does not exist', async () => {
    await request(ctx.app).delete('/api/flags/missing').expect(200);
    expect(await changes('?flagKey=missing')).toEqual([]);
  });

  it('filters by flag and lists the newest change first across flags', async () => {
    await request(ctx.app).post('/api/flags').send({ key: 'search', name: 'Search' }).expect(201);
    await request(ctx.app).patch('/api/flags/checkout/rollout').send({ rolloutPercentage: 50 }).expect(200);
    const all = await changes();
    expect(all.map((c: { flagKey: string; action: string }) => `${c.flagKey}:${c.action}`))
      .toEqual(['checkout:updated', 'search:created', 'checkout:created']);
    expect((await changes('?flagKey=search')).map((c: { flagKey: string }) => c.flagKey)).toEqual(['search']);
  });

  it('applies the limit', async () => {
    for (const pct of [1, 2, 3]) {
      await request(ctx.app).patch('/api/flags/checkout/rollout').send({ rolloutPercentage: pct }).expect(200);
    }
    const two = await changes('?limit=2');
    expect(two.map((c: { changes: { to: number }[] }) => c.changes[0].to)).toEqual([3, 2]);
  });

  it.each(['0', '501', '2.5', 'ten', '-1'])('rejects limit=%s', async (limit) => {
    const res = await request(ctx.app).get(`/api/changes?limit=${limit}`).expect(400);
    expect(res.body).toMatchObject({ success: false, code: 'VALIDATION_ERROR' });
  });

  it('rejects a repeated flagKey', async () => {
    const res = await request(ctx.app).get('/api/changes?flagKey=a&flagKey=b').expect(400);
    expect(res.body.code).toBe('VALIDATION_ERROR');
  });

  it('records the seeded sample flags as created', async () => {
    const seeded = createApp(':memory:', true);
    try {
      const res = await request(seeded.app).get('/api/changes').expect(200);
      const flags = (await request(seeded.app).get('/api/flags').expect(200)).body.data;
      expect(res.body.data).toHaveLength(flags.length);
      expect(res.body.data.every((c: { action: string }) => c.action === 'created')).toBe(true);
    } finally {
      seeded.db.close();
    }
  });
});

describe('Shared change helpers', () => {
  const base = { enabled: true, killSwitchActive: false, rolloutPercentage: 10, rules: [] };

  it('lists changed fields in a fixed order and ignores rules', () => {
    expect(diffEnvironment(base, { ...base, rules: [{ id: 'r', attribute: 'a', operator: 'EQUALS', values: ['x'], serveValue: true }] })).toEqual([]);
    expect(diffEnvironment(base, { ...base, rolloutPercentage: 20, killSwitchActive: true })).toEqual([
      { field: 'killSwitchActive', from: false, to: true },
      { field: 'rolloutPercentage', from: 10, to: 20 },
    ]);
  });

  it('reads the limit with a default and bounds', () => {
    expect(parseChangeLimit(undefined)).toBe(50);
    expect(parseChangeLimit('')).toBe(50);
    expect(parseChangeLimit('500')).toBe(500);
    expect(parseChangeLimit(7)).toBe(7);
    expect(() => parseChangeLimit(['1', '2'])).toThrow('limit must be a whole number from 1 to 500');
  });
});
