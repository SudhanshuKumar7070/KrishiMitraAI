import dotenv from 'dotenv';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

dotenv.config({ path: path.resolve(__dirname, '../../.env') });

const env = {
  port: parseInt(process.env.PORT || '5000', 10),
  nodeEnv: process.env.NODE_ENV || 'development',
  mongoUri:
    process.env.MONGODB_URI ||
    process.env.DB_URI ||
    'mongodb://localhost:27017/krishimitra_ai',
  dbName: process.env.DB_NAME || 'krishimitra_ai',
  clientUrl: process.env.CLIENT_URL || 'http://localhost:3000',
  logLevel: process.env.LOG_LEVEL || 'info',
  shutdownTimeoutMs: parseInt(process.env.SHUTDOWN_TIMEOUT_MS || '10000', 10),
  redis: {
    url: process.env.REDIS_URL || '',
    host: process.env.REDIS_HOST || '127.0.0.1',
    port: parseInt(process.env.REDIS_PORT || '6379', 10),
    password: process.env.REDIS_PASSWORD || undefined,
    db: parseInt(process.env.REDIS_DB || '0', 10),
    connectTimeoutMs: parseInt(process.env.REDIS_CONNECT_TIMEOUT_MS || '5000', 10),
    tls: process.env.REDIS_TLS === 'true',
  },
  geospatialService: {
    url: process.env.GEOSPATIAL_SERVICE_URL || 'http://127.0.0.1:8000',
    timeoutMs: parseInt(process.env.GEOSPATIAL_SERVICE_TIMEOUT_MS || '5000', 10),
    rasterTimeoutMs: parseInt(process.env.GEOSPATIAL_RASTER_TIMEOUT_MS || '60000', 10),
  },
  artifactReconciliation: {
    staleThresholdMinutes: parseInt(process.env.ARTIFACT_STALE_THRESHOLD_MINUTES || '60', 10),
    batchSize: parseInt(process.env.ARTIFACT_RECONCILIATION_BATCH_SIZE || '25', 10),
  },
  providers: {
    requestTimeoutMs: parseInt(process.env.PROVIDER_REQUEST_TIMEOUT_MS || '15000', 10),
    cdse: {
      clientId: process.env.CDSE_CLIENT_ID || '',
      clientSecret: process.env.CDSE_CLIENT_SECRET || '',
      tokenUrl:
        process.env.CDSE_TOKEN_URL ||
        'https://identity.dataspace.copernicus.eu/auth/realms/CDSE/protocol/openid-connect/token',
      stacSearchUrl:
        process.env.CDSE_STAC_SEARCH_URL ||
        'https://stac.dataspace.copernicus.eu/v1/search',
      processUrl:
        process.env.CDSE_PROCESS_URL ||
        'https://sh.dataspace.copernicus.eu/process/v1',
      maxCloudCoverPercent: parseInt(process.env.SENTINEL2_MAX_CLOUD_COVER || '30', 10),
      lookbackDays: parseInt(process.env.SENTINEL2_LOOKBACK_DAYS || '30', 10),
      demInstance: process.env.COPERNICUS_DEM_INSTANCE || 'COPERNICUS_30',
    },
    agroMonitoring: {
      apiKey: process.env.AGROMONITORING_API_KEY || '',
      accountId: process.env.AGROMONITORING_ACCOUNT_ID || 'default',
      baseUrl:
        process.env.AGROMONITORING_BASE_URL ||
        'https://api.agromonitoring.com/agro/1.0',
      minAreaHa: parseFloat(process.env.AGROMONITORING_MIN_AREA_HA || '1'),
      maxAreaHa: parseFloat(process.env.AGROMONITORING_MAX_AREA_HA || '3000'),
    },
  },
  llm: {
    primaryProvider: (process.env.LLM_PRIMARY_PROVIDER || 'openrouter').trim().toLowerCase(),
    fallbackProviders: (process.env.LLM_FALLBACK_PROVIDERS ?? 'gemini')
      .split(',')
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean),
    totalDeadlineMs: parseInt(process.env.LLM_TOTAL_DEADLINE_MS || '45000', 10),
    enabled: process.env.OPENROUTER_ENABLED !== 'false',
    apiKey: (process.env.OPENROUTER_API_KEY || '').trim(),
    baseUrl: (process.env.OPENROUTER_BASE_URL || 'https://openrouter.ai/api/v1').trim(),
    defaultModel: (process.env.OPENROUTER_MODEL || 'openrouter/free').trim(),
    models: {
      soil_health: (process.env.SOIL_HEALTH_MODEL || '').trim(),
      companion_planting: (process.env.COMPANION_PLANTING_MODEL || '').trim(),
      crop_rotation: (process.env.CROP_ROTATION_MODEL || '').trim(),
      soil_restoration: (process.env.SOIL_RESTORATION_MODEL || '').trim(),
    },
    timeoutMs: parseInt(process.env.OPENROUTER_TIMEOUT_MS || '30000', 10),
    maxOutputTokens: parseInt(process.env.OPENROUTER_MAX_OUTPUT_TOKENS || '2500', 10),
    maxRetries: parseInt(process.env.OPENROUTER_MAX_RETRIES ?? '2', 10),
    gemini: {
      enabled: process.env.GEMINI_ENABLED !== 'false',
      apiKey: (process.env.GEMINI_API_KEY || '').trim(),
      baseUrl: (
        process.env.GEMINI_BASE_URL || 'https://generativelanguage.googleapis.com/v1beta'
      ).trim(),
      defaultModel: (process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite').trim(),
      models: {
        soil_health: (process.env.GEMINI_SOIL_HEALTH_MODEL || '').trim(),
        companion_planting: (process.env.GEMINI_COMPANION_PLANTING_MODEL || '').trim(),
        crop_rotation: (process.env.GEMINI_CROP_ROTATION_MODEL || '').trim(),
        soil_restoration: (process.env.GEMINI_SOIL_RESTORATION_MODEL || '').trim(),
      },
      timeoutMs: parseInt(process.env.GEMINI_TIMEOUT_MS || '20000', 10),
      maxOutputTokens: parseInt(process.env.GEMINI_MAX_OUTPUT_TOKENS || '2500', 10),
      maxRetries: parseInt(process.env.GEMINI_MAX_RETRIES ?? '1', 10),
    },
    internalSecret: process.env.INTERNAL_LLM_SECRET || 'krishimitra-internal-llm-dev',
  },
  auth: {
    jwtAccessSecret:
      process.env.JWT_ACCESS_SECRET || 'krishimitra-dev-access-secret-change-me',
    jwtRefreshSecret:
      process.env.JWT_REFRESH_SECRET || 'krishimitra-dev-refresh-secret-change-me',
    accessTokenExpiresIn: process.env.JWT_ACCESS_EXPIRES_IN || '15m',
    refreshTokenExpiresIn: process.env.JWT_REFRESH_EXPIRES_IN || '7d',
  },
};

export default env;
