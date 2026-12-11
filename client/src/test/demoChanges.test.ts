import { describe, it, expect, beforeEach } from 'vitest';
import {
  createFlag,
  deleteFlag,
  fetchChanges,
  resetDemoData,
  toggleKillSwitch,
  updateRollout,
} from '../services/demoApi.js';
import { SAMPLE_FLAGS } from '../../../shared/sample-flags.js';

describe('demoApi change history', () => {
  beforeEach(() => {
    resetDemoData();
  });

  it('starts with one created record per sample flag at its sample time, newest first', async () => {
    const changes = await fetchChanges();
    expect(changes).toHaveLength(SAMPLE_FLAGS.length);
    expect(changes.map((c) => c.flagKey)).toEqual(SAMPLE_FLAGS.map((f) => f.key).reverse());
    expect(changes.every((c) => c.action === 'created' && c.environment === null && c.changes.length === 0)).toBe(true);
    expect(changes.at(-1)?.timestamp).toBe('2026-10-01T08:56:00.000Z');
    expect(changes.every((c) => /^chg_[0-9a-f]{12}$/.test(c.id))).toBe(true);
  });

  it('records rollout, enabled and kill switch changes with values before and after', async () => {
    await updateRollout('checkout_v2', { environment: 'production', rolloutPercentage: 140, enabled: false });
    await toggleKillSwitch('checkout_v2', 'staging', true);
    const [kill, rollout] = await fetchChanges('checkout_v2');
    expect(rollout).toMatchObject({
      action: 'updated',
      environment: 'production',
      changes: [
        { field: 'enabled', from: true, to: false },
        { field: 'rolloutPercentage', from: 35, to: 100 },
      ],
    });
    expect(kill).toMatchObject({ environment: 'staging', changes: [{ field: 'killSwitchActive', from: false, to: true }] });
  });

  it('records nothing for an update that changes nothing or is rejected', async () => {
    await updateRollout('checkout_v2', { rolloutPercentage: 35 });
    await expect(updateRollout('checkout_v2', { environment: 'qa', rolloutPercentage: 1 })).rejects.toThrow();
    expect(await fetchChanges('checkout_v2')).toHaveLength(1);
  });

  it('records creation and deletion, and keeps the history of a deleted flag', async () => {
    await createFlag({ key: 'new_flag', name: 'New', description: '', tags: [] });
    await updateRollout('new_flag', { rolloutPercentage: 5 });
    await deleteFlag('new_flag');
    await deleteFlag('new_flag');
    expect((await fetchChanges('new_flag')).map((c) => c.action)).toEqual(['deleted', 'updated', 'created']);
  });

  it('applies the same limit rules as the server', async () => {
    expect(await fetchChanges(undefined, 2)).toHaveLength(2);
    await expect(fetchChanges(undefined, 0)).rejects.toThrow('limit must be a whole number from 1 to 500');
    await expect(fetchChanges(undefined, 501)).rejects.toThrow('limit must be a whole number from 1 to 500');
  });

  it('returns copies, so callers cannot change the stored history', async () => {
    await updateRollout('checkout_v2', { rolloutPercentage: 40 });
    const [latest] = await fetchChanges('checkout_v2');
    latest.changes[0].to = 99;
    expect((await fetchChanges('checkout_v2'))[0].changes[0].to).toBe(40);
  });

  it('starts over on reset', async () => {
    await updateRollout('checkout_v2', { rolloutPercentage: 40 });
    resetDemoData();
    expect(await fetchChanges('checkout_v2')).toHaveLength(1);
  });
});
