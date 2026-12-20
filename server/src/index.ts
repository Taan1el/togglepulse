import { createApp } from './app.js';
import { ConfigError, readConfig } from './config.js';
import { createLogger } from './logger.js';
import { createShutdown } from './shutdown.js';

let config;
try {
  config = readConfig();
} catch (err) {
  // The logger needs a valid config, so a bad one is reported by a minimal logger.
  const bootstrap = createLogger('error');
  bootstrap.error({ err: err instanceof ConfigError ? err.message : err }, 'invalid configuration');
  process.exit(1);
}

const logger = createLogger(config.logLevel);
const { app, db, lifecycle } = createApp(undefined, true, { ...config, logger });

const server = app.listen(config.port, () => {
  logger.info({ port: config.port, trustProxy: config.trustProxy, cors: config.corsOrigins.length > 0 }, 'server started');
});

const shutdown = createShutdown({ server, database: db, lifecycle, logger, exit: (code) => process.exit(code) });
process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('SIGINT', () => void shutdown('SIGINT'));
