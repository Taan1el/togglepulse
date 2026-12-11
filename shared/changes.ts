// Configuration change records shared by the Express server and the browser
// demo, so both describe a change with the same fields and apply the same
// limit rules to GET /api/changes.
import type { ChangedField, EnvironmentConfig, FieldChange } from './types.js';
import { ValidationError } from './validate.js';

const TRACKED_FIELDS: ChangedField[] = ['enabled', 'killSwitchActive', 'rolloutPercentage'];

export const DEFAULT_CHANGE_LIMIT = 50;
export const MAX_CHANGE_LIMIT = 500;

// The tracked fields that differ between two versions of one environment, in a
// fixed order. An update that changes nothing returns an empty list.
export function diffEnvironment(before: EnvironmentConfig, after: EnvironmentConfig): FieldChange[] {
  return TRACKED_FIELDS.filter((field) => before[field] !== after[field]).map((field) => ({
    field,
    from: before[field],
    to: after[field],
  }));
}

// Reads the optional `limit` query value. Missing means the default; anything
// that is not a whole number from 1 to MAX_CHANGE_LIMIT is rejected.
export function parseChangeLimit(raw: unknown): number {
  if (raw === undefined || raw === '') return DEFAULT_CHANGE_LIMIT;
  const text = typeof raw === 'number' ? String(raw) : raw;
  if (typeof text !== 'string' || !/^\d+$/.test(text)) {
    throw new ValidationError(`limit must be a whole number from 1 to ${MAX_CHANGE_LIMIT}`);
  }
  const limit = Number(text);
  if (limit < 1 || limit > MAX_CHANGE_LIMIT) {
    throw new ValidationError(`limit must be a whole number from 1 to ${MAX_CHANGE_LIMIT}`);
  }
  return limit;
}
