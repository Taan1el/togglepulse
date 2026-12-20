import { createHash } from 'node:crypto';
import type { FeatureFlag } from '../../../shared/types.js';

/**
 * A strong ETag for the configuration of a flag: key, name, description, tags and every
 * environment. The evaluation counter and timestamps are left out on purpose. Evaluations
 * change them all day, and an edit that was based on the current configuration should not
 * fail because someone evaluated the flag in between.
 */
export function flagEtag(flag: FeatureFlag): string {
  const digest = createHash('sha256')
    .update(JSON.stringify([flag.key, flag.name, flag.description, flag.tags, flag.environments]))
    .digest('base64url');
  return `"${digest.slice(0, 32)}"`;
}

export class MalformedIfMatchError extends Error {
  constructor() {
    super('If-Match must be * or a list of quoted entity tags');
    this.name = 'MalformedIfMatchError';
  }
}

/** True when an If-Match header allows the write. Weak tags never match (strong comparison). */
export function ifMatchAllows(header: string, current: string): boolean {
  const value = header.trim();
  if (value === '*') return true;
  const tags = value.split(',').map((part) => part.trim());
  if (!tags.length || !tags.every((tag) => /^(?:W\/)?"[\x21\x23-\x7e]*"$/.test(tag))) throw new MalformedIfMatchError();
  return tags.some((tag) => tag === current);
}
