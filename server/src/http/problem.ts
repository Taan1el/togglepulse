import { STATUS_CODES } from 'node:http';
import type { Request, Response } from 'express';
import { ValidationError, NotFoundError, PreconditionFailedError } from '../errors.js';

export const PROBLEM_CONTENT_TYPE = 'application/problem+json';

export type ProblemCode =
  | 'VALIDATION_ERROR' | 'INVALID_JSON' | 'NOT_FOUND' | 'PRECONDITION_FAILED'
  | 'PAYLOAD_TOO_LARGE' | 'UNSUPPORTED_MEDIA_TYPE' | 'RATE_LIMITED'
  | 'INTERNAL_ERROR' | 'SERVICE_UNAVAILABLE';

export interface Problem {
  success: false;
  /** Kept from earlier versions so existing clients keep working. */
  code: ProblemCode;
  error: string;
  type: string;
  title: string;
  status: number;
  detail: string;
  instance?: string;
}

const typeFor = (code: ProblemCode) => `urn:togglepulse:problem:${code.toLowerCase().replace(/_/g, '-')}`;

export function requestIdOf(req: Request): string | undefined {
  const id = (req as Request & { id?: unknown }).id;
  return typeof id === 'string' ? id : undefined;
}

export function problemFor(req: Request, status: number, code: ProblemCode, message: string): Problem {
  const id = requestIdOf(req);
  return {
    success: false,
    code,
    error: message,
    type: typeFor(code),
    title: STATUS_CODES[status] ?? 'Error',
    status,
    detail: message,
    ...(id ? { instance: `urn:request:${id}` } : {}),
  };
}

export function sendProblem(req: Request, res: Response, status: number, code: ProblemCode, message: string): void {
  res.locals.problemCode = code;
  res.status(status).type(PROBLEM_CONTENT_TYPE).send(JSON.stringify(problemFor(req, status, code, message)));
}

const BODY_PARSER_ERRORS: Record<string, [number, ProblemCode, string]> = {
  'entity.parse.failed': [400, 'INVALID_JSON', 'Malformed JSON body'],
  'entity.too.large': [413, 'PAYLOAD_TOO_LARGE', 'Request body is too large'],
  'charset.unsupported': [415, 'UNSUPPORTED_MEDIA_TYPE', 'Send the body as UTF-8 JSON'],
  'encoding.unsupported': [415, 'UNSUPPORTED_MEDIA_TYPE', 'Send the body without content encoding'],
  'request.aborted': [400, 'INVALID_JSON', 'The request body was not fully received'],
  'request.size.invalid': [400, 'INVALID_JSON', 'The request body did not match its Content-Length'],
};

/**
 * The one place an error becomes a response. Known errors keep their message; anything
 * else is logged with its stack and answered with a generic body that carries no details.
 */
export function respondWithError(req: Request, res: Response, err: unknown, fallbackMessage = 'Internal Server Error'): void {
  if (err instanceof ValidationError) return sendProblem(req, res, 400, err.code, err.message);
  if (err instanceof NotFoundError) return sendProblem(req, res, 404, err.code, err.message);
  if (err instanceof PreconditionFailedError) return sendProblem(req, res, 412, err.code, err.message);

  const type = (err as { type?: unknown } | null)?.type;
  const parser = typeof type === 'string' ? BODY_PARSER_ERRORS[type] : undefined;
  if (parser) return sendProblem(req, res, parser[0], parser[1], parser[2]);
  if (err instanceof SyntaxError) return sendProblem(req, res, 400, 'INVALID_JSON', 'Malformed JSON body');
  // Express itself reports an undecodable path such as /api/flags/%E0%A4%A as a 400.
  if (err instanceof URIError || (err as { status?: unknown } | null)?.status === 400) {
    return sendProblem(req, res, 400, 'VALIDATION_ERROR', 'The request could not be understood');
  }

  const log = (req as Request & { log?: { error: (...args: unknown[]) => void } }).log;
  log?.error({ err }, fallbackMessage);
  sendProblem(req, res, 500, 'INTERNAL_ERROR', fallbackMessage);
}
