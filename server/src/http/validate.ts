// Allowlist checks for what reaches each route. Every shape is closed: a field that is not
// listed is rejected with a 400 instead of being ignored.
import type { EvaluationContext, UpdateRolloutPayload } from '../../../shared/types.js';
import { LIMITS, RESERVED_NAMES, ValidationError, rejectUnknownFields } from '../../../shared/validate.js';

const isObject = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value);

const MAX_ENVIRONMENT = 100;
const MAX_USER_ID = 500;
const MAX_ATTRIBUTES = 50;
const MAX_FLAG_KEY_PARAM = 200;

function body(value: unknown, allowed: readonly string[], where: string): Record<string, unknown> {
  if (!isObject(value)) throw new ValidationError(`${where} must be a JSON object`);
  rejectUnknownFields(value, allowed, where);
  return value;
}

function environmentName(value: unknown, where = 'environment'): string | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== 'string' || !value || value.length > MAX_ENVIRONMENT) {
    throw new ValidationError(`${where} must be a string of 1 to ${MAX_ENVIRONMENT} characters`);
  }
  return value;
}

/** The :key path parameter. Unknown keys are a 404 later; this only bounds what is searched for. */
export function parseKeyParam(value: unknown): string {
  if (typeof value !== 'string' || !value || value.length > MAX_FLAG_KEY_PARAM) {
    throw new ValidationError(`Flag key must be 1 to ${MAX_FLAG_KEY_PARAM} characters`);
  }
  return value;
}

export function parseRolloutBody(value: unknown): UpdateRolloutPayload {
  const input = body(value, ['environment', 'rolloutPercentage', 'enabled', 'killSwitchActive'], 'Rollout update');
  // The values themselves (whole percent, booleans) are checked by the service, which every caller shares.
  return {
    environment: environmentName(input.environment),
    rolloutPercentage: input.rolloutPercentage as number | undefined,
    enabled: input.enabled as boolean | undefined,
    killSwitchActive: input.killSwitchActive as boolean | undefined,
  };
}

export function parseKillSwitchBody(value: unknown): { environment: string; active: boolean } {
  const input = body(value, ['environment', 'active'], 'Kill switch request');
  if (typeof input.active !== 'boolean') throw new ValidationError('active must be true or false');
  return { environment: environmentName(input.environment) ?? 'production', active: input.active };
}

function parseContext(value: unknown): EvaluationContext {
  if (!isObject(value) || typeof value.userId !== 'string' || !value.userId) {
    throw new ValidationError('Context with userId is required for evaluation');
  }
  rejectUnknownFields(value, ['userId', 'attributes'], 'context');
  if (value.userId.length > MAX_USER_ID) {
    throw new ValidationError(`context.userId can be at most ${MAX_USER_ID} characters`);
  }
  if (value.attributes === undefined) return { userId: value.userId };
  if (!isObject(value.attributes) || Object.keys(value.attributes).length > MAX_ATTRIBUTES) {
    throw new ValidationError(`context.attributes must be an object of at most ${MAX_ATTRIBUTES} attributes`);
  }
  for (const [name, item] of Object.entries(value.attributes)) {
    if (!name || name.length > LIMITS.attribute || RESERVED_NAMES.includes(name)) {
      throw new ValidationError(`context.attributes names must be 1 to ${LIMITS.attribute} characters and not ${RESERVED_NAMES.join(', ')}`);
    }
    const ok = (typeof item === 'string' && item.length <= LIMITS.value)
      || typeof item === 'boolean' || (typeof item === 'number' && Number.isFinite(item));
    if (!ok) {
      throw new ValidationError(`context.attributes.${name.slice(0, 40)} must be a string of at most ${LIMITS.value} characters, a finite number or a boolean`);
    }
  }
  return { userId: value.userId, attributes: value.attributes as EvaluationContext['attributes'] };
}

export function parseEvaluateBody(value: unknown): { environment: string; context: EvaluationContext } {
  const input = body(value, ['environment', 'context'], 'Evaluation request');
  return { environment: environmentName(input.environment) ?? 'production', context: parseContext(input.context) };
}

/** A query string with only the listed names, each given once. Returns the single string value of each. */
export function parseQuery(query: unknown, allowed: readonly string[]): Record<string, string | undefined> {
  if (!isObject(query)) return {};
  rejectUnknownFields(query, allowed, 'Query string');
  const out: Record<string, string | undefined> = {};
  for (const name of allowed) {
    const raw = query[name];
    if (raw === undefined) continue;
    if (typeof raw !== 'string' || raw.length > MAX_FLAG_KEY_PARAM) {
      throw new ValidationError(`${name} must be a single value of at most ${MAX_FLAG_KEY_PARAM} characters`);
    }
    out[name] = raw;
  }
  return out;
}

/** The pass-through shape used by the create route, so it also gets the not-an-object check. */
export function requireObject(value: unknown): Record<string, unknown> {
  if (!isObject(value)) throw new ValidationError('Request body must be a JSON object');
  return value;
}
