import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.js';

describe('Initial environment configuration', () => {
  let ctx: ReturnType<typeof createApp>;

  beforeEach(() => { ctx = createApp(':memory:', false); });
  afterEach(() => { ctx.db.close(); });

  const invalidEnvironments: unknown[] = [null, [], 'production', false, 12];
  for (const environment of ['production', 'staging', 'development']) {
    for (const config of [null, [], 'enabled', false, 12,
      { enabled: 'false' }, { enabled: 0 }, { enabled: null },
      { killSwitchActive: 'false' }, { killSwitchActive: 1 }, { killSwitchActive: null },
      { rolloutPercentage: '50' }, { rolloutPercentage: null },
      { rolloutPercentage: false }, { rolloutPercentage: -1 }, { rolloutPercentage: 101 },
      { rolloutPercentage: 23.5 }, { rolloutPercentage: 0.1 }, { rolloutPercentage: 99.9 }]) {
      invalidEnvironments.push({ [environment]: config });
    }
  }

  it.each(invalidEnvironments.map(environments => ({ environments })))(
    'rejects invalid environment input $environments without creating a flag', async ({ environments }) => {
      const response = await request(ctx.app).post('/api/flags').send({
        key: 'checkout', name: 'Checkout', environments,
      }).expect(400);
      expect(response.body).toMatchObject({ success: false, code: 'VALIDATION_ERROR' });
      await request(ctx.app).get('/api/flags/checkout').expect(404);
    }
  );

  it('preserves defaults when environments are omitted', async () => {
    const created = await request(ctx.app).post('/api/flags')
      .send({ key: 'checkout', name: 'Checkout' }).expect(201);
    for (const [environment, percentage] of [['production', 0], ['staging', 100], ['development', 100]]) {
      expect(created.body.data.environments[environment]).toEqual({
        enabled: true, killSwitchActive: false, rolloutPercentage: percentage, rules: [],
      });
    }
  });

  it.each([0, 24, 100])('persists valid partial settings and evaluates a %s percent rollout', async (rolloutPercentage) => {
    const created = await request(ctx.app).post('/api/flags').send({
      key: 'checkout', name: 'Checkout', environments: {
        production: { enabled: true, killSwitchActive: false, rolloutPercentage },
        staging: { enabled: false }, development: { killSwitchActive: true },
      },
    }).expect(201);
    const stored = await request(ctx.app).get('/api/flags/checkout').expect(200);
    expect(stored.body.data.environments).toEqual(created.body.data.environments);
    const evaluate = (environment: string) => request(ctx.app).post('/api/flags/checkout/evaluate')
      .send({ environment, context: { userId: 'customer' } }).expect(200);
    const production = await evaluate('production');
    expect(production.body.data.enabled).toBe(production.body.data.bucket < rolloutPercentage);
    expect((await evaluate('staging')).body.data.reason).toBe('DISABLED');
    expect((await evaluate('development')).body.data.reason).toBe('KILL_SWITCH');
  });

  it('says why a fractional rollout is refused', async () => {
    const response = await request(ctx.app).post('/api/flags').send({
      key: 'checkout', name: 'Checkout', environments: { staging: { rolloutPercentage: 0.1 } },
    }).expect(400);
    expect(response.body.error).toMatch(/staging\.rolloutPercentage 0\.1 is not a whole percent/);
    expect(response.body.error).toMatch(/whole number between 0 and 100/);
  });

  it('refuses a fractional rollout on update and keeps the stored value', async () => {
    await request(ctx.app).post('/api/flags').send({ key: 'checkout', name: 'Checkout' }).expect(201);
    for (const rolloutPercentage of [12.5, 0.1, 100.5]) {
      const response = await request(ctx.app).patch('/api/flags/checkout/rollout')
        .send({ environment: 'production', rolloutPercentage }).expect(400);
      expect(response.body).toMatchObject({ success: false, code: 'VALIDATION_ERROR' });
    }
    const stored = await request(ctx.app).get('/api/flags/checkout').expect(200);
    expect(stored.body.data.environments.production.rolloutPercentage).toBe(0);
    const changes = await request(ctx.app).get('/api/changes?flagKey=checkout').expect(200);
    expect(changes.body.data).toHaveLength(1);
  });

  it('still loads and evaluates a flag stored with a fractional rollout by an earlier version', async () => {
    ctx.repo.createFlag({
      key: 'legacy', name: 'Legacy', description: '', tags: [], evaluationCount: 0,
      createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z',
      environments: { production: { enabled: true, killSwitchActive: false, rolloutPercentage: 0.1, rules: [] } },
    });
    const stored = await request(ctx.app).get('/api/flags/legacy').expect(200);
    expect(stored.body.data.environments.production.rolloutPercentage).toBe(0.1);
    await request(ctx.app).get('/api/flags').expect(200);
    await request(ctx.app).post('/api/flags/legacy/evaluate')
      .send({ context: { userId: 'someone' } }).expect(200);
    // Changing another field of that environment is still allowed.
    await request(ctx.app).post('/api/flags/legacy/killswitch').send({ active: true }).expect(200);
  });
});
