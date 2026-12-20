import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { APP_VERSION } from '../version';

describe('footer version', () => {
  it('matches the version in every package.json', () => {
    for (const file of ['../../package.json', '../../../package.json', '../../../server/package.json']) {
      const { version } = JSON.parse(readFileSync(new URL(file, import.meta.url), 'utf8'));
      expect(version).toBe(APP_VERSION);
    }
  });
});
