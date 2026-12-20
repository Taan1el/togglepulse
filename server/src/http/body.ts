import type { NextFunction, Request, Response } from 'express';
import { sendProblem } from './problem.js';

const WITH_BODY = new Set(['POST', 'PUT', 'PATCH']);

/** A request that carries a body must say it is application/json; anything else is a 415. */
export function requireJsonBody(req: Request, res: Response, next: NextFunction): void {
  const length = req.headers['content-length'];
  const hasBody = req.headers['transfer-encoding'] !== undefined || (length !== undefined && Number(length) > 0);
  // A call without a body passes, so a bodiless POST gets the validation message for what is missing.
  if (WITH_BODY.has(req.method) && hasBody && !req.is('application/json')) {
    sendProblem(req, res, 415, 'UNSUPPORTED_MEDIA_TYPE', 'Send the request body as application/json');
    return;
  }
  next();
}

/** API responses describe live configuration, so no cache may keep them. */
export function noStore(_req: Request, res: Response, next: NextFunction): void {
  res.setHeader('Cache-Control', 'no-store');
  next();
}
