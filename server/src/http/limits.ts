import type { Request, RequestHandler, Response } from 'express';
import { rateLimit } from 'express-rate-limit';
import { sendProblem } from './problem.js';

const WINDOW_MS = 60_000;

export interface RateLimits {
  /** Routes that change flags. */
  admin: RequestHandler;
  /** Reads that scan or aggregate: the flag list, audits, changes and stats. */
  bulk: RequestHandler;
}

function limiter(limit: number, what: string): RequestHandler {
  return rateLimit({
    windowMs: WINDOW_MS,
    limit,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    handler: (req: Request, res: Response) => {
      const resetTime = (req as Request & { rateLimit?: { resetTime?: Date } }).rateLimit?.resetTime;
      const seconds = resetTime ? Math.ceil((resetTime.getTime() - Date.now()) / 1000) : WINDOW_MS / 1000;
      res.setHeader('Retry-After', String(Math.min(Math.max(seconds, 1), WINDOW_MS / 1000)));
      (req as Request & { log?: { warn: (...args: unknown[]) => void } }).log?.warn({ limit, what }, 'rate limit reached');
      sendProblem(req, res, 429, 'RATE_LIMITED', `Too many ${what} requests. Try again in ${Math.min(Math.max(seconds, 1), WINDOW_MS / 1000)} seconds.`);
    },
  });
}

/**
 * Evaluation is the hot path and has no limit here. Limits sit on the routes that change
 * data and on the reads that cost the most. Each app builds its own counters.
 */
export function createRateLimits(adminPerMinute: number, bulkPerMinute: number): RateLimits {
  return { admin: limiter(adminPerMinute, 'admin'), bulk: limiter(bulkPerMinute, 'bulk read') };
}
