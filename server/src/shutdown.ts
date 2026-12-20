import type { Logger } from './logger.js';

export const SHUTDOWN_TIMEOUT_MS = 10_000;

interface Closable {
  close(callback?: (err?: Error) => void): unknown;
  closeIdleConnections?(): void;
  closeAllConnections?(): void;
}

export interface ShutdownDeps {
  server: Closable;
  database: { close(): void };
  lifecycle: { shuttingDown: boolean };
  logger: Pick<Logger, 'info' | 'warn' | 'error'>;
  exit: (code: number) => void;
  timeoutMs?: number;
}

/**
 * Returns the function to call on SIGTERM or SIGINT. The first call stops being ready,
 * stops accepting connections, closes idle keep-alive connections, closes the database and
 * exits. If that takes longer than the timeout, remaining connections are cut and the
 * process exits with 1. Later calls do nothing. The returned promise settles when the
 * shutdown has finished, which lets tests wait for it without ending their own process.
 */
export function createShutdown(deps: ShutdownDeps): (signal: string) => Promise<void> {
  const { server, database, lifecycle, logger, exit, timeoutMs = SHUTDOWN_TIMEOUT_MS } = deps;
  let running: Promise<void> | undefined;

  return (signal: string) => {
    if (running) return running;
    lifecycle.shuttingDown = true;
    logger.info({ signal }, 'shutdown started');

    running = new Promise<void>((resolve) => {
      let finished = false;
      const finish = (code: number) => {
        if (finished) return;
        finished = true;
        clearTimeout(timer);
        exit(code);
        resolve();
      };
      const timer = setTimeout(() => {
        logger.error({ timeoutMs }, 'shutdown timed out, cutting remaining connections');
        server.closeAllConnections?.();
        try { database.close(); } catch { /* already closed */ }
        finish(1);
      }, timeoutMs);
      timer.unref?.();

      server.close((err) => {
        if (err) logger.warn({ err }, 'server was not listening');
        try {
          database.close();
        } catch (closeError) {
          logger.error({ err: closeError }, 'database did not close cleanly');
          finish(1);
          return;
        }
        logger.info('shutdown finished');
        finish(0);
      });
      server.closeIdleConnections?.();
    });
    return running;
  };
}
