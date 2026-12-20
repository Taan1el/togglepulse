import crypto from 'node:crypto';
import type {
  FeatureFlag,
  CreateFlagPayload,
  UpdateRolloutPayload,
  EvaluationContext,
  EvaluationResult,
  FlagStats,
  FlagChange,
  ChangeAction,
  FieldChange,
} from '../../../shared/types.js';
import { FlagRepository } from '../repositories/flag.repository.js';
import { EvaluationEngine } from './evaluation-engine.js';
import { ValidationError, NotFoundError, PreconditionFailedError } from '../errors.js';
import { flagEtag, ifMatchAllows, MalformedIfMatchError } from '../http/etag.js';
import { ENVIRONMENTS, defaultEnvironments } from '../../../shared/evaluate.js';
import { assertWholePercent, validateCreateFlagPayload } from '../../../shared/validate.js';
import { diffEnvironment } from '../../../shared/changes.js';

function changeRecord(
  flagKey: string,
  action: ChangeAction,
  environment: string | null,
  changes: FieldChange[]
): FlagChange {
  return {
    id: `chg_${crypto.randomBytes(6).toString('hex')}`,
    flagKey,
    action,
    environment,
    changes,
    timestamp: new Date().toISOString(),
  };
}

export class FlagService {
  constructor(
    private flagRepo: FlagRepository,
    private engine: EvaluationEngine
  ) {}

  // A caller that sends If-Match only changes the flag if it still has the configuration it read.
  // The database calls are synchronous, so nothing can change the flag between this check and the write.
  private assertIfMatch(flag: FeatureFlag | null, ifMatch: string | undefined): void {
    if (ifMatch === undefined) return;
    let allowed = false;
    try {
      allowed = flag !== null && ifMatchAllows(ifMatch, flagEtag(flag));
    } catch (err) {
      if (err instanceof MalformedIfMatchError) throw new ValidationError(err.message);
      throw err;
    }
    if (!allowed) {
      throw new PreconditionFailedError('The flag changed since you read it. Fetch it again and repeat the change.');
    }
  }

  createFlag(payload: CreateFlagPayload): FeatureFlag {
    const { key: cleanKey, name: trimmedName } = validateCreateFlagPayload(payload);

    const existing = this.flagRepo.getFlagByKey(cleanKey);
    if (existing) {
      throw new ValidationError(`Flag with key "${cleanKey}" already exists`);
    }

    const defaults = defaultEnvironments();
    const mergedEnvs = {
      production: { ...defaults.production, ...(payload.environments?.production || {}) },
      staging: { ...defaults.staging, ...(payload.environments?.staging || {}) },
      development: { ...defaults.development, ...(payload.environments?.development || {}) },
    };

    const now = new Date().toISOString();
    const flag: FeatureFlag = {
      key: cleanKey,
      name: trimmedName,
      description: payload.description || '',
      tags: payload.tags || [],
      environments: mergedEnvs,
      evaluationCount: 0,
      createdAt: now,
      updatedAt: now,
    };

    this.flagRepo.transaction(() => {
      this.flagRepo.createFlag(flag);
      this.flagRepo.recordChange(changeRecord(flag.key, 'created', null, []));
    });
    return flag;
  }

  getFlag(key: string): FeatureFlag | null {
    return this.flagRepo.getFlagByKey(key);
  }

  getAllFlags(): FeatureFlag[] {
    return this.flagRepo.getAllFlags();
  }

  updateRollout(key: string, payload: UpdateRolloutPayload, ifMatch?: string): FeatureFlag {
    const flag = this.flagRepo.getFlagByKey(key);
    if (!flag) throw new NotFoundError(`Flag not found: ${key}`);
    this.assertIfMatch(flag, ifMatch);

    if (payload.rolloutPercentage !== undefined) {
      assertWholePercent(payload.rolloutPercentage, 'rolloutPercentage');
    }

    if (payload.enabled !== undefined && typeof payload.enabled !== 'boolean') {
      throw new ValidationError('enabled must be a boolean');
    }

    if (payload.killSwitchActive !== undefined && typeof payload.killSwitchActive !== 'boolean') {
      throw new ValidationError('killSwitchActive must be a boolean');
    }

    const env = payload.environment ?? 'production';
    if (!(ENVIRONMENTS as readonly string[]).includes(env)) {
      throw new ValidationError(`environment must be one of ${ENVIRONMENTS.join(', ')}`);
    }
    const currentEnv = flag.environments[env] || {
      enabled: true,
      killSwitchActive: false,
      rolloutPercentage: 0,
      rules: [],
    };

    const updatedEnv = {
      ...currentEnv,
      rolloutPercentage:
        payload.rolloutPercentage !== undefined
          ? Math.min(100, Math.max(0, payload.rolloutPercentage))
          : currentEnv.rolloutPercentage,
      enabled: payload.enabled !== undefined ? payload.enabled : currentEnv.enabled,
      killSwitchActive:
        payload.killSwitchActive !== undefined
          ? payload.killSwitchActive
          : currentEnv.killSwitchActive,
    };

    const changes = diffEnvironment(currentEnv, updatedEnv);
    flag.environments[env] = updatedEnv;
    this.flagRepo.transaction(() => {
      this.flagRepo.updateFlagEnvironments(key, flag.environments);
      // A request that leaves every value as it was is not a change worth recording.
      if (changes.length > 0) this.flagRepo.recordChange(changeRecord(key, 'updated', env, changes));
    });

    return this.flagRepo.getFlagByKey(key)!;
  }

  toggleKillSwitch(key: string, environment = 'production', active: unknown, ifMatch?: string): FeatureFlag {
    return this.updateRollout(key, {
      environment,
      killSwitchActive: active as boolean,
    }, ifMatch);
  }

  evaluate(
    key: string,
    environment = 'production',
    context: EvaluationContext
  ): EvaluationResult {
    const flag = this.flagRepo.getFlagByKey(key);
    if (!flag) {
      throw new NotFoundError(`Flag not found: ${key}`);
    }

    const result = this.engine.evaluateFlag(flag, environment, context);

    // Increment evaluation metrics
    this.flagRepo.incrementEvaluationCount(key);
    this.flagRepo.recordEvaluationAudit({
      id: `aud_${crypto.randomBytes(6).toString('hex')}`,
      flagKey: key,
      environment,
      userId: context.userId,
      result: result.enabled,
      reason: result.reason,
      context: context.attributes || {},
      timestamp: result.evaluatedAt,
    });

    return result;
  }

  deleteFlag(key: string, ifMatch?: string): boolean {
    this.assertIfMatch(this.flagRepo.getFlagByKey(key), ifMatch);
    return this.flagRepo.transaction(() => {
      const deleted = this.flagRepo.deleteFlag(key);
      if (deleted) this.flagRepo.recordChange(changeRecord(key, 'deleted', null, []));
      return deleted;
    });
  }

  getRecentChanges(flagKey: string | undefined, limit: number): FlagChange[] {
    return this.flagRepo.getRecentChanges(flagKey, limit);
  }

  getRecentAudits(flagKey?: string, limit = 50): any[] {
    return this.flagRepo.getRecentAudits(flagKey, limit);
  }

  getFlagStats(key: string): FlagStats {
    return this.flagRepo.getFlagStats(key);
  }
}
