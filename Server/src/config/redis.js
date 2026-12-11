import IORedis from 'ioredis';
import env from './env.js';
import logger from '../utils/logger.js';

let queueConnection = null;
const activeConnections = new Set();

function buildRedisOptions({ isWorker = false } = {}) {
  const baseOptions = {
    connectTimeout: env.redis.connectTimeoutMs,
    // BullMQ requires maxRetriesPerRequest: null for blocking worker commands
    // and recommends it for queue connections to avoid MaxRetriesPerRequestError.
    maxRetriesPerRequest: null,
    enableReadyCheck: true,
    lazyConnect: true,
    retryStrategy(times) {
      const delayMs = Math.min(times * 250, 5000);
      logger.warn(
        { attempt: times, delayMs, role: isWorker ? 'worker' : 'queue' },
        'Redis reconnecting'
      );
      return delayMs;
    },
  };

  if (env.redis.tls) {
    baseOptions.tls = {};
  }

  return baseOptions;
}

function attachRedisListeners(client, role) {
  client.on('connect', () => {
    logger.info({ role, db: env.redis.db }, 'Redis TCP connection established');
  });

  client.on('ready', () => {
    logger.info({ role, db: env.redis.db }, 'Redis client ready');
  });

  client.on('error', (err) => {
    logger.error({ role, err: { message: err.message, code: err.code } }, 'Redis connection error');
  });

  client.on('close', () => {
    logger.info({ role }, 'Redis connection closed');
  });
}

function instantiateClient({ isWorker = false } = {}) {
  const options = buildRedisOptions({ isWorker });
  const client = env.redis.url
    ? new IORedis(env.redis.url, options)
    : new IORedis({
        host: env.redis.host,
        port: env.redis.port,
        password: env.redis.password,
        db: env.redis.db,
        ...options,
      });

  attachRedisListeners(client, isWorker ? 'worker' : 'queue');
  activeConnections.add(client);

  client.on('end', () => {
    activeConnections.delete(client);
  });

  return client;
}

/**
 * Returns the shared Redis connection for queue producers and readiness checks.
 */
export function getQueueRedisConnection() {
  if (!queueConnection) {
    queueConnection = instantiateClient({ isWorker: false });
  }
  return queueConnection;
}

/**
 * Creates a dedicated Redis connection for a BullMQ Worker (blocking commands).
 */
export function createWorkerRedisConnection() {
  return instantiateClient({ isWorker: true });
}

/**
 * Checks Redis readiness with a bounded timeout without leaking credentials or host details.
 */
export async function checkRedisReadiness(timeoutMs = 1500) {
  const client = getQueueRedisConnection();
  let connectTimer;
  let pingTimer;
  try {
    if (client.status === 'wait') {
      await Promise.race([
        client.connect(),
        new Promise((_, reject) => {
          connectTimer = setTimeout(() => reject(new Error('Redis connect timeout')), timeoutMs);
          if (typeof connectTimer.unref === 'function') connectTimer.unref();
        }),
      ]);
    }

    const start = Date.now();
    const pong = await Promise.race([
      client.ping(),
      new Promise((_, reject) => {
        pingTimer = setTimeout(() => reject(new Error('Redis ping timeout')), timeoutMs);
        if (typeof pingTimer.unref === 'function') pingTimer.unref();
      }),
    ]);

    return {
      status: pong === 'PONG' ? 'up' : 'down',
      latencyMs: Date.now() - start,
    };
  } catch (err) {
    logger.warn({ err: { message: err.message, code: err.code } }, 'Redis readiness check failed');
    return {
      status: 'down',
      latencyMs: null,
    };
  } finally {
    clearTimeout(connectTimer);
    clearTimeout(pingTimer);
  }
}

/**
 * Gracefully closes all tracked Redis connections.
 */
export async function closeAllRedisConnections() {
  const clients = Array.from(activeConnections);
  await Promise.allSettled(
    clients.map(async (client) => {
      try {
        if (client.status !== 'end') {
          await client.quit();
        }
      } catch {
        client.disconnect();
      }
    })
  );
  queueConnection = null;
  activeConnections.clear();
}
