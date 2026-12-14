import express from 'express';
import mongoose from 'mongoose';
import { authenticate } from '../middlewares/auth.middleware.js';
import { checkRedisReadiness } from '../config/redis.js';
import farmRoutes from '../modules/farms/farm.routes.js';
import conversationRoutes from '../modules/conversations/conversation.routes.js';
import boundaryRoutes from '../modules/boundaries/boundary.routes.js';
import baselineRoutes from '../modules/baselines/baseline.routes.js';
import informationGatheringRoutes from '../modules/information-gathering/informationGathering.routes.js';
import intelligenceRoutes from '../modules/intelligence/intelligence.routes.js';
import soilHealthRoutes from '../modules/advisors/soilHealth.routes.js';
import cropCycleRoutes from '../modules/crop-cycles/cropCycle.routes.js';
import companionPlantingRoutes from '../modules/advisors/companionPlanting.routes.js';
import cropRotationRoutes from '../modules/advisors/cropRotation.routes.js';
import soilRestorationRoutes from '../modules/advisors/soilRestoration.routes.js';
import advisorCatalogRoutes from '../modules/advisors/advisorCatalog.routes.js';
import authRoutes from '../modules/auth/auth.routes.js';

const router = express.Router();

const DB_STATES = {
  0: 'disconnected',
  1: 'connected',
  2: 'connecting',
  3: 'disconnecting',
};

/**
 * Liveness probe: confirms the HTTP server process is responsive.
 */
router.get('/health', (_req, res) => {
  const dbReadyState = mongoose.connection.readyState;

  res.status(200).json({
    success: true,
    status: 'ok',
    service: 'krishimitra-server',
    database: DB_STATES[dbReadyState] || 'unknown',
    timestamp: new Date().toISOString(),
  });
});

/**
 * Readiness probe: verifies required dependencies (MongoDB and Redis) are reachable.
 * Never exposes credentials or internal infrastructure hostnames.
 */
router.get('/health/ready', async (_req, res) => {
  const dbUp = mongoose.connection.readyState === 1;
  const redis = await checkRedisReadiness();
  const ready = dbUp && redis.status === 'up';

  res.status(ready ? 200 : 503).json({
    success: ready,
    status: ready ? 'ready' : 'not_ready',
    dependencies: {
      database: dbUp ? 'up' : 'down',
      redis: redis.status,
    },
    timestamp: new Date().toISOString(),
  });
});

router.use('/auth', authRoutes);
router.use('/advisors', authenticate, advisorCatalogRoutes);
router.use('/farms', authenticate, farmRoutes);
router.use('/farms/:farmId/conversations', authenticate, conversationRoutes);
router.use('/farms/:farmId/boundaries', authenticate, boundaryRoutes);
router.use('/farms/:farmId', authenticate, baselineRoutes);
router.use('/farms/:farmId', authenticate, informationGatheringRoutes);
router.use('/farms/:farmId', authenticate, intelligenceRoutes);
router.use('/farms/:farmId', authenticate, soilHealthRoutes);
router.use('/farms/:farmId', authenticate, cropCycleRoutes);
router.use('/farms/:farmId', authenticate, companionPlantingRoutes);
router.use('/farms/:farmId', authenticate, cropRotationRoutes);
router.use('/farms/:farmId', authenticate, soilRestorationRoutes);

export default router;
