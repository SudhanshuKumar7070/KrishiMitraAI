import app from './app.js';
import env from './config/env.js';
import { connectDB, disconnectDB } from './config/db.js';
import { closeAllRedisConnections } from './config/redis.js';
import { closeAllQueues } from './queues/queueRegistry.js';
import logger from './utils/logger.js';

let server;
let isShuttingDown = false;

async function startServer() {
  try {
    await connectDB(env.mongoUri);
    server = app.listen(env.port, () => {
      logger.info({ port: env.port, env: env.nodeEnv }, 'Krishimitra AI server listening');
    });
  } catch (error) {
    logger.error({ err: error }, 'Failed to start server');
    process.exit(1);
  }
}

async function closeHttpServer() {
  if (!server) return;
  await new Promise((resolve, reject) => {
    server.close((err) => {
      if (err) reject(err);
      else resolve();
    });
  });
}

async function shutdown(signal) {
  if (isShuttingDown) return;
  isShuttingDown = true;

  logger.info({ signal, timeoutMs: env.shutdownTimeoutMs }, 'API shutdown initiated');

  const forceTimer = setTimeout(() => {
    logger.error('API graceful shutdown timed out; forcing exit');
    process.exit(1);
  }, env.shutdownTimeoutMs);
  forceTimer.unref();

  try {
    await closeHttpServer();
    await closeAllQueues();
    await closeAllRedisConnections();
    await disconnectDB();
    clearTimeout(forceTimer);
    logger.info('API server shut down cleanly');
    process.exit(0);
  } catch (err) {
    logger.error({ err }, 'Error during API shutdown');
    process.exit(1);
  }
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));

startServer();
