import pino from 'pino';
import env from '../config/env.js';

const logger = pino({
  level: env.nodeEnv === 'test' ? 'silent' : env.logLevel,
  base: { service: 'krishimitra-server' },
});

export default logger;
