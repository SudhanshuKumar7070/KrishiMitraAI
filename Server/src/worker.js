import env from './config/env.js';
import { connectDB, disconnectDB } from './config/db.js';
import { closeAllRedisConnections } from './config/redis.js';
import { closeAllQueues } from './queues/queueRegistry.js';
import { startWorkers, stopWorkers } from './workers/workerRegistry.js';
import logger from './utils/logger.js';

let isShuttingDown = false;

async function startWorkerProcess() {
  try {
    await connectDB(env.mongoUri);
    startWorkers();
    logger.info({ env: env.nodeEnv }, 'Krishimitra AI worker process running');
  } catch (error) {
    logger.error({ err: error }, 'Failed to start worker process');
    process.exit(1);
  }
}

async function shutdown(signal) {
  if (isShuttingDown) return;
  isShuttingDown = true;

  logger.info({ signal, timeoutMs: env.shutdownTimeoutMs }, 'Worker shutdown initiated');

  const forceTimer = setTimeout(() => {
    logger.error('Worker graceful shutdown timed out; forcing exit');
    process.exit(1);
  }, env.shutdownTimeoutMs);
  forceTimer.unref();

  try {
    await stopWorkers();
    await closeAllQueues();
    await closeAllRedisConnections();
    await disconnectDB();
    clearTimeout(forceTimer);
    logger.info('Worker process shut down cleanly');
    process.exit(0);
  } catch (err) {
    logger.error({ err }, 'Error during worker shutdown');
    process.exit(1);
  }
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));

startWorkerProcess();
