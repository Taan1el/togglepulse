import express, { Router } from 'express';
import { FlagController } from '../controllers/flag.controller.js';
import type { RateLimits } from '../http/limits.js';

// Body limits are sized to the largest request each route can legitimately receive.
// A new flag can carry 3 environments of 50 rules with 20 values of 500 characters.
export const BODY_LIMITS = { createFlag: '2mb', evaluate: '64kb', edit: '8kb' } as const;

export function createApiRouter(controller: FlagController, limits: RateLimits): Router {
  const router = Router();
  const createBody = express.json({ limit: BODY_LIMITS.createFlag });
  const evaluateBody = express.json({ limit: BODY_LIMITS.evaluate });
  const editBody = express.json({ limit: BODY_LIMITS.edit });

  router.get('/health', controller.health);
  router.get('/flags', limits.bulk, controller.listFlags);
  router.post('/flags', limits.admin, createBody, controller.createFlag);
  router.get('/flags/:key', controller.getFlag);
  router.patch('/flags/:key/rollout', limits.admin, editBody, controller.updateRollout);
  router.post('/flags/:key/killswitch', limits.admin, editBody, controller.toggleKillSwitch);
  // Evaluation is the hot path: no rate limit here.
  router.post('/flags/:key/evaluate', evaluateBody, controller.evaluate);
  router.delete('/flags/:key', limits.admin, controller.deleteFlag);
  router.get('/flags/:key/stats', limits.bulk, controller.getStats);
  router.get('/audits', limits.bulk, controller.getAudits);
  router.get('/changes', limits.bulk, controller.getChanges);

  return router;
}
