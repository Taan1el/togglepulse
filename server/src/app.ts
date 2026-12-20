import express, { Express, Request, Response, NextFunction } from 'express';
import cors from 'cors';
import helmet from 'helmet';
import { pinoHttp } from 'pino-http';
import path from 'node:path';
import fs from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { createDatabase } from './db/database.js';
import { initializeSchema } from './db/schema.js';
import { seedDatabase } from './db/seed.js';
import { FlagRepository } from './repositories/flag.repository.js';
import { EvaluationEngine } from './services/evaluation-engine.js';
import { FlagService } from './services/flag.service.js';
import { FlagController } from './controllers/flag.controller.js';
import { createApiRouter } from './routes/api.routes.js';
import { readConfig, type ServerConfig } from './config.js';
import { assignRequestId, createLogger, httpSerializers, type Logger } from './logger.js';
import { noStore, requireJsonBody } from './http/body.js';
import { createRateLimits } from './http/limits.js';
import { respondWithError, sendProblem } from './http/problem.js';

export interface AppContext {
  app: Express;
  db: DatabaseSync;
  repo: FlagRepository;
  engine: EvaluationEngine;
  service: FlagService;
  controller: FlagController;
  logger: Logger;
  /** Flipped by the shutdown handler; /readyz answers 503 once it is set. */
  lifecycle: { shuttingDown: boolean };
}

export type AppOptions = Partial<ServerConfig> & { logger?: Logger };

// The same policy the GitHub Pages build injects (client/localBuild.ts), plus the two
// directives a meta tag cannot carry. A test keeps the two in step.
export const CONTENT_SECURITY_POLICY = {
  defaultSrc: ["'self'"],
  connectSrc: ["'self'"],
  imgSrc: ["'self'", 'data:', 'blob:'],
  styleSrc: ["'self'", "'unsafe-inline'"],
  fontSrc: ["'self'"],
  scriptSrc: ["'self'"],
  baseUri: ["'self'"],
  formAction: ["'none'"],
  objectSrc: ["'none'"],
  frameAncestors: ["'none'"],
};

const PERMISSIONS_POLICY = 'camera=(), microphone=(), geolocation=()';

export function createApp(dbPath?: string, shouldSeed = true, options: AppOptions = {}): AppContext {
  const config = { ...readConfig(), ...options };
  const logger = options.logger ?? createLogger(config.logLevel);
  const lifecycle = { shuttingDown: false };

  const app = express();
  app.disable('x-powered-by');
  // Only the flag routes send an ETag, and it is a strong one; Express would add weak ones to every body.
  app.set('etag', false);
  // A hop count from TRUST_PROXY, never "true": a client must not be able to pick its own address.
  app.set('trust proxy', config.trustProxy);

  app.use((req, res, next) => {
    assignRequestId(req, res);
    if (lifecycle.shuttingDown) res.setHeader('Connection', 'close');
    next();
  });
  app.use(pinoHttp({
    logger,
    serializers: httpSerializers,
    genReqId: (req) => String((req as { id?: unknown }).id),
    autoLogging: { ignore: (req) => req.url === '/livez' || req.url === '/readyz' },
    customLogLevel: (req, res, err) => {
      if (err || res.statusCode >= 500) return 'error';
      if (res.statusCode >= 400) return 'warn';
      // Evaluation is called constantly; its successes are logged at debug only.
      return req.url?.endsWith('/evaluate') ? 'debug' : 'info';
    },
    customProps: (_req, res) => {
      const code = (res as unknown as { locals?: { problemCode?: string } }).locals?.problemCode;
      return code ? { code } : {};
    },
  }));
  app.use(helmet({
    contentSecurityPolicy: { useDefaults: false, directives: CONTENT_SECURITY_POLICY },
    strictTransportSecurity: { maxAge: 31536000, includeSubDomains: true },
    referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
    crossOriginOpenerPolicy: { policy: 'same-origin' },
    xPoweredBy: false,
  }));
  app.use((_req, res, next) => {
    res.setHeader('Permissions-Policy', PERMISSIONS_POLICY);
    next();
  });

  // Browsers from other origins are refused unless CORS_ORIGINS lists them exactly.
  if (config.corsOrigins.length > 0) {
    app.use('/api', cors({
      origin: config.corsOrigins,
      methods: ['GET', 'POST', 'PATCH', 'DELETE'],
      allowedHeaders: ['Content-Type', 'If-Match', 'If-None-Match', 'X-Request-Id'],
      exposedHeaders: ['ETag', 'Retry-After', 'X-Request-Id'],
      maxAge: 600,
    }));
  }

  const db = createDatabase(dbPath);
  initializeSchema(db);
  if (shouldSeed) {
    seedDatabase(db, logger);
  }

  const repo = new FlagRepository(db);
  const engine = new EvaluationEngine();
  const service = new FlagService(repo, engine);
  const controller = new FlagController(service);
  const limits = createRateLimits(config.rateLimits.adminPerMinute, config.rateLimits.bulkPerMinute);

  // Probes: livez touches nothing, readyz asks the database and turns to 503 while shutting down.
  app.get('/livez', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json({ status: 'alive' });
  });
  app.get('/readyz', (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    if (lifecycle.shuttingDown) {
      sendProblem(req, res, 503, 'SERVICE_UNAVAILABLE', 'The server is shutting down');
      return;
    }
    try {
      db.prepare('SELECT 1').get();
    } catch (err) {
      req.log.error({ err }, 'readiness check failed');
      sendProblem(req, res, 503, 'SERVICE_UNAVAILABLE', 'The database is not available');
      return;
    }
    res.json({ status: 'ready' });
  });

  // Mount API
  app.use('/api', noStore, requireJsonBody, createApiRouter(controller, limits));
  app.use('/api', (req: Request, res: Response) => {
    sendProblem(req, res, 404, 'NOT_FOUND', 'Route not found');
  });

  // Serve client bundle in production
  const candidateDistPaths = [
    path.resolve(process.cwd(), 'client/dist'),
    path.resolve(process.cwd(), '../client/dist'),
  ];
  const clientDist = candidateDistPaths.find((p) => fs.existsSync(p));
  if (clientDist) {
    app.use(express.static(clientDist));
    app.get('*', (req: Request, res: Response, next: NextFunction) => {
      if (req.path.startsWith('/api')) return next();
      res.sendFile(path.join(clientDist, 'index.html'));
    });
  }

  // Global error handler: every error leaves as a problem response without stack, SQL or paths.
  app.use((err: unknown, req: Request, res: Response, next: NextFunction) => {
    if (res.headersSent) {
      next(err);
      return;
    }
    respondWithError(req, res, err);
  });

  return {
    app,
    db,
    repo,
    engine,
    service,
    controller,
    logger,
    lifecycle,
  };
}
