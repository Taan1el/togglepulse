import { Request, Response } from 'express';
import { FlagService } from '../services/flag.service.js';
import { parseChangeLimit } from '../../../shared/changes.js';
import type { FeatureFlag } from '../../../shared/types.js';
import { flagEtag } from '../http/etag.js';
import { respondWithError, sendProblem } from '../http/problem.js';
import {
  parseEvaluateBody,
  parseKeyParam,
  parseKillSwitchBody,
  parseQuery,
  parseRolloutBody,
  requireObject,
} from '../http/validate.js';
import type { CreateFlagPayload } from '../../../shared/types.js';

const ifMatchOf = (req: Request): string | undefined => {
  const header = req.headers['if-match'];
  return typeof header === 'string' ? header : undefined;
};

export class FlagController {
  constructor(private flagService: FlagService) {}

  private handleError(err: unknown, req: Request, res: Response, fallbackMessage: string): void {
    respondWithError(req, res, err, fallbackMessage);
  }

  private sendFlag(res: Response, flag: FeatureFlag, status = 200): void {
    res.setHeader('ETag', flagEtag(flag));
    res.status(status).json({ success: true, data: flag });
  }

  health = (_req: Request, res: Response): void => {
    res.json({
      status: 'healthy',
      service: 'togglepulse-engine',
      timestamp: new Date().toISOString(),
    });
  };

  listFlags = (req: Request, res: Response): void => {
    try {
      const flags = this.flagService.getAllFlags();
      res.json({ success: true, data: flags });
    } catch (err) {
      this.handleError(err, req, res, 'Failed to list flags');
    }
  };

  getFlag = (req: Request, res: Response): void => {
    try {
      const key = parseKeyParam(req.params.key);
      const flag = this.flagService.getFlag(key);

      if (!flag) {
        sendProblem(req, res, 404, 'NOT_FOUND', `Flag not found: ${key}`);
        return;
      }

      this.sendFlag(res, flag);
    } catch (err) {
      this.handleError(err, req, res, 'Failed to get flag');
    }
  };

  createFlag = (req: Request, res: Response): void => {
    try {
      const flag = this.flagService.createFlag(requireObject(req.body) as unknown as CreateFlagPayload);
      req.log.info({ flagKey: flag.key }, 'flag created');
      this.sendFlag(res, flag, 201);
    } catch (err) {
      this.handleError(err, req, res, 'Failed to create flag');
    }
  };

  updateRollout = (req: Request, res: Response): void => {
    try {
      const key = parseKeyParam(req.params.key);
      const updated = this.flagService.updateRollout(key, parseRolloutBody(req.body), ifMatchOf(req));
      req.log.info({ flagKey: key }, 'flag rollout updated');
      this.sendFlag(res, updated);
    } catch (err) {
      this.handleError(err, req, res, 'Failed to update rollout');
    }
  };

  toggleKillSwitch = (req: Request, res: Response): void => {
    try {
      const key = parseKeyParam(req.params.key);
      const { environment, active } = parseKillSwitchBody(req.body);
      const updated = this.flagService.toggleKillSwitch(key, environment, active, ifMatchOf(req));
      req.log.info({ flagKey: key, environment, active }, 'kill switch changed');
      this.sendFlag(res, updated);
    } catch (err) {
      this.handleError(err, req, res, 'Failed to toggle kill switch');
    }
  };

  evaluate = (req: Request, res: Response): void => {
    try {
      const key = parseKeyParam(req.params.key);
      const { environment, context } = parseEvaluateBody(req.body);
      const result = this.flagService.evaluate(key, environment, context);
      res.json({ success: true, data: result });
    } catch (err) {
      this.handleError(err, req, res, 'Failed to evaluate flag');
    }
  };

  deleteFlag = (req: Request, res: Response): void => {
    try {
      const key = parseKeyParam(req.params.key);
      const deleted = this.flagService.deleteFlag(key, ifMatchOf(req));
      if (deleted) req.log.info({ flagKey: key }, 'flag deleted');
      res.json({ success: true, data: { deleted } });
    } catch (err) {
      this.handleError(err, req, res, 'Failed to delete flag');
    }
  };

  getAudits = (req: Request, res: Response): void => {
    try {
      const query = parseQuery(req.query, ['flagKey', 'limit']);
      const parsed = parseInt(query.limit ?? '', 10);
      const limit = Number.isFinite(parsed) && parsed > 0 ? Math.min(parsed, 500) : 50;
      const audits = this.flagService.getRecentAudits(query.flagKey, limit);
      res.json({ success: true, data: audits });
    } catch (err) {
      this.handleError(err, req, res, 'Failed to get audits');
    }
  };

  getChanges = (req: Request, res: Response): void => {
    try {
      const query = parseQuery(req.query, ['flagKey', 'limit']);
      const limit = parseChangeLimit(query.limit);
      const changes = this.flagService.getRecentChanges(query.flagKey || undefined, limit);
      res.json({ success: true, data: changes });
    } catch (err) {
      this.handleError(err, req, res, 'Failed to get changes');
    }
  };

  getStats = (req: Request, res: Response): void => {
    try {
      const key = parseKeyParam(req.params.key);
      const stats = this.flagService.getFlagStats(key);
      res.json({ success: true, data: stats });
    } catch (err) {
      this.handleError(err, req, res, 'Failed to get stats');
    }
  };
}
