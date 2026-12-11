import { describe, it, expect, vi } from 'vitest';
import { describeChange, formatChangeTime } from '../utils/changeText.js';
import type { FlagChange } from '../../../shared/types.js';

const base: FlagChange = { id: 'chg_1', flagKey: 'checkout_v2', action: 'updated', environment: 'production', changes: [], timestamp: '2026-10-01T08:56:00.000Z' };

describe('change text', () => {
  it('names creation and deletion', () => {
    expect(describeChange({ ...base, action: 'created', environment: null })).toBe('Flag created');
    expect(describeChange({ ...base, action: 'deleted', environment: null })).toBe('Flag deleted');
  });

  it('describes each field of an update in one line', () => {
    expect(describeChange({
      ...base,
      changes: [
        { field: 'enabled', from: true, to: false },
        { field: 'killSwitchActive', from: true, to: false },
        { field: 'rolloutPercentage', from: 35, to: 100 },
      ],
    })).toBe('production: disabled, kill switch released, rollout 35% to 100%');
    expect(describeChange({
      ...base,
      environment: 'staging',
      changes: [{ field: 'enabled', from: false, to: true }, { field: 'killSwitchActive', from: false, to: true }],
    })).toBe('staging: enabled, kill switch triggered');
  });

  it('formats times in UTC to the minute and leaves unreadable values alone', () => {
    expect(formatChangeTime('2026-10-01T08:56:42.123Z')).toBe('2026-10-01 08:56 UTC');
    expect(formatChangeTime('2026-10-01T10:56:00+02:00')).toBe('2026-10-01 08:56 UTC');
    expect(formatChangeTime('not a date')).toBe('not a date');
  });
});

describe('fetchChanges', () => {
  it('rejects a response whose data is not a list, so the panel shows its error instead of breaking', async () => {
    const { fetchChanges } = await import('../services/api.js');
    vi.stubGlobal('fetch', vi.fn(() => Promise.resolve({ json: () => Promise.resolve({ success: true, data: {} }) })));
    try {
      await expect(fetchChanges('checkout_v2', 10)).rejects.toThrow('Failed to fetch changes');
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
