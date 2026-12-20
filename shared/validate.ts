// Input validation shared by the Express server and the browser demo, so both
// reject the same flag payloads with the same messages.
import { ENVIRONMENTS, RULE_OPERATORS } from './evaluate.js';
import type { CreateFlagPayload } from './types.js';

export class ValidationError extends Error {
  code = 'VALIDATION_ERROR' as const;

  constructor(message: string) {
    super(message);
    this.name = 'ValidationError';
  }
}

const isPlainObject = (value: unknown): value is Record<string, any> =>
  !!value && typeof value === 'object' && !Array.isArray(value);

/** Size limits for flag input. They match what the browser workspace accepts when it imports flags.json. */
export const LIMITS = {
  key: 100,
  name: 200,
  description: 1000,
  tags: 20,
  tag: 100,
  rulesPerEnvironment: 50,
  ruleId: 100,
  attribute: 100,
  valuesPerRule: 20,
  value: 500,
} as const;

export const RESERVED_NAMES = ['__proto__', 'constructor', 'prototype'];

/** Throws when an object carries a field outside the allowed list; unknown fields are rejected, not stripped. */
export function rejectUnknownFields(value: object, allowed: readonly string[], where: string): void {
  const extra = Object.keys(value).find((field) => !allowed.includes(field));
  if (extra !== undefined) {
    throw new ValidationError(`${where} has an unknown field "${extra.slice(0, 40)}". Allowed fields: ${allowed.join(', ')}`);
  }
}

function limitedString(value: unknown, where: string, max: number): string {
  if (typeof value !== 'string' || value.length > max) {
    throw new ValidationError(`${where} must be a string of at most ${max} characters`);
  }
  return value;
}

export function normalizeFlagKey(key: string): string {
  return key.trim().toLowerCase().replace(/[^a-z0-9_-]/g, '_');
}

/**
 * Rollout percentages are whole percents. A user is on when bucket < percentage and
 * buckets are whole numbers, so 0.1 would serve exactly the users that 1 serves.
 * The browser workspace already refuses fractions; the server and the demo do the same.
 * Stored values written before this check are read as they are.
 */
export function assertWholePercent(value: unknown, where: string): asserts value is number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new ValidationError(`${where} must be a whole number between 0 and 100`);
  }
  if (!Number.isInteger(value)) {
    throw new ValidationError(`${where} ${value} is not a whole percent. Buckets are whole percents, so use a whole number between 0 and 100`);
  }
}

function validateRules(rules: unknown, environment: string): void {
  const where = `environments.${environment}.rules`;
  if (!Array.isArray(rules)) {
    throw new ValidationError(`${where} must be an array`);
  }
  if (rules.length > LIMITS.rulesPerEnvironment) {
    throw new ValidationError(`${where} can hold at most ${LIMITS.rulesPerEnvironment} rules`);
  }
  const seen = new Set<string>();
  for (const rule of rules) {
    if (!isPlainObject(rule)) {
      throw new ValidationError(`${where} entries must be objects`);
    }
    rejectUnknownFields(rule, ['id', 'attribute', 'operator', 'values', 'serveValue'], `${where} entries`);
    if (typeof rule.id !== 'string' || !rule.id || rule.id.length > LIMITS.ruleId || seen.has(rule.id)) {
      throw new ValidationError(`${where} entries need a unique string id of at most ${LIMITS.ruleId} characters`);
    }
    seen.add(rule.id);
    if (typeof rule.attribute !== 'string' || !rule.attribute || rule.attribute.length > LIMITS.attribute) {
      throw new ValidationError(`${where} entries need an attribute of at most ${LIMITS.attribute} characters`);
    }
    if (RESERVED_NAMES.includes(rule.attribute)) {
      throw new ValidationError(`${where} attribute cannot be ${rule.attribute}`);
    }
    if (!RULE_OPERATORS.includes(rule.operator)) {
      throw new ValidationError(`${where} operator must be one of ${RULE_OPERATORS.join(', ')}`);
    }
    if (!Array.isArray(rule.values) || rule.values.some((v: unknown) => typeof v !== 'string')) {
      throw new ValidationError(`${where} values must be an array of strings`);
    }
    if (rule.values.length > LIMITS.valuesPerRule || rule.values.some((v: string) => v.length > LIMITS.value)) {
      throw new ValidationError(`${where} values can hold at most ${LIMITS.valuesPerRule} strings of at most ${LIMITS.value} characters`);
    }
    if (typeof rule.serveValue !== 'boolean') {
      throw new ValidationError(`${where} serveValue must be a boolean`);
    }
  }
}

/** Throws ValidationError for a bad payload; returns the normalized key and trimmed name. */
export function validateCreateFlagPayload(payload: CreateFlagPayload): { key: string; name: string } {
  if (!isPlainObject(payload)) {
    throw new ValidationError('Request body must be a JSON object');
  }
  rejectUnknownFields(payload, ['key', 'name', 'description', 'tags', 'environments'], 'Flag');
  const trimmedKey = typeof payload.key === 'string' ? payload.key.trim() : '';
  const trimmedName = typeof payload.name === 'string' ? payload.name.trim() : '';
  if (!trimmedKey || !trimmedName) {
    throw new ValidationError('Key and Name are required');
  }

  if (trimmedKey.length > LIMITS.key) {
    throw new ValidationError(`Key can be at most ${LIMITS.key} characters`);
  }
  if (trimmedName.length > LIMITS.name) {
    throw new ValidationError(`Name can be at most ${LIMITS.name} characters`);
  }
  if (payload.description !== undefined) limitedString(payload.description, 'description', LIMITS.description);

  if (payload.tags !== undefined) {
    if (!Array.isArray(payload.tags)) {
      throw new ValidationError('Tags must be an array of strings');
    }
    if (payload.tags.length > LIMITS.tags || payload.tags.some((tag) => typeof tag !== 'string' || tag.length > LIMITS.tag)) {
      throw new ValidationError(`Tags must be an array of at most ${LIMITS.tags} strings of at most ${LIMITS.tag} characters`);
    }
  }

  if (payload.environments !== undefined) {
    if (!isPlainObject(payload.environments)) {
      throw new ValidationError('environments must be an object');
    }
    rejectUnknownFields(payload.environments, ENVIRONMENTS, 'environments');
    for (const environment of ENVIRONMENTS) {
      const config = payload.environments[environment];
      if (config === undefined) continue;
      if (!isPlainObject(config)) {
        throw new ValidationError(`environments.${environment} must be an object`);
      }
      rejectUnknownFields(config, ['enabled', 'killSwitchActive', 'rolloutPercentage', 'rules'], `environments.${environment}`);
      for (const field of ['enabled', 'killSwitchActive'] as const) {
        if (config[field] !== undefined && typeof config[field] !== 'boolean') {
          throw new ValidationError(`environments.${environment}.${field} must be a boolean`);
        }
      }
      const percentage = config.rolloutPercentage;
      if (percentage !== undefined) {
        const where = `environments.${environment}.rolloutPercentage`;
        assertWholePercent(percentage, where);
        if (percentage < 0 || percentage > 100) {
          throw new ValidationError(`${where} must be a whole number between 0 and 100`);
        }
      }
      if (config.rules !== undefined) {
        validateRules(config.rules, environment);
      }
    }
  }

  return { key: normalizeFlagKey(trimmedKey), name: trimmedName };
}
