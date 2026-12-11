import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import pinoHttp from 'pino-http';
import env from './config/env.js';
import logger from './utils/logger.js';
import routes from './routes/index.js';
import internalLlmRoutes from './modules/llm/internalLlm.routes.js';
import { notFoundHandler, errorHandler } from './middlewares/error.middleware.js';

const app = express();

app.use(helmet());
app.use(
  cors({
    origin: env.clientUrl,
    credentials: true,
  })
);

if (env.nodeEnv !== 'test') {
  app.use(
    rateLimit({
      windowMs: 15 * 60 * 1000,
      max: 300,
      standardHeaders: true,
      legacyHeaders: false,
    })
  );
  app.use(pinoHttp({ logger }));
}

app.use(express.json({ limit: '1mb' }));

app.use('/api', routes);
app.use('/internal/llm', internalLlmRoutes);

app.use(notFoundHandler);
app.use(errorHandler);

export default app;
