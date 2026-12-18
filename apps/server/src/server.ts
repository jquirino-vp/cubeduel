import Fastify, { type FastifyInstance } from "fastify";
import cookie from "@fastify/cookie";
import cors from "@fastify/cors";
import multipart from "@fastify/multipart";
import rateLimit from "@fastify/rate-limit";
import { Redis } from "ioredis";
import type { AppEnv } from "./config/env.js";
import type { DataStore } from "./db/types.js";
import { PrismaDataStore } from "./db/prismaStore.js";
import {
  InMemoryQueueStore,
  RedisQueueStore,
  type QueueStore,
} from "./modules/matchmaking/queueStore.js";
import {
  LiveKitTokenService,
  type LiveKitService,
} from "./modules/livekit/service.js";
import {
  LocalClipStorage,
  S3ClipStorage,
  type ClipStorage,
} from "./modules/clips/storage.js";
import { startClipRetentionJob } from "./modules/clips/retentionJob.js";
import { ObservabilityTracker } from "./modules/observability/metrics.js";
import { registerAuthRoutes } from "./modules/auth/routes.js";
import { registerUserRoutes } from "./modules/users/routes.js";
import { registerMatchRoutes } from "./modules/matches/routes.js";
import { registerClipRoutes } from "./modules/clips/routes.js";
import { registerReportRoutes } from "./modules/reports/routes.js";
import { registerAdminRoutes } from "./modules/admin/routes.js";
import { registerPracticeRoutes } from "./modules/practice/routes.js";
import { attachSocketGateway, type SocketGateway } from "./ws/socket.js";

export interface ServerDependencies {
  env: AppEnv;
  store?: DataStore;
  queueStore?: QueueStore;
  liveKit?: LiveKitService;
  clipStorage?: ClipStorage;
  matchmakerTickMs?: number;
}

export interface CubeDuelServer {
  app: FastifyInstance;
  store: DataStore;
  queueStore: QueueStore;
  clipStorage: ClipStorage;
  observability: ObservabilityTracker;
  gateway: SocketGateway;
  close(): Promise<void>;
}

export async function buildServer(deps: ServerDependencies): Promise<CubeDuelServer> {
  const { env } = deps;
  const observability = new ObservabilityTracker(env.ERROR_WEBHOOK_URL);

  const app = Fastify({
    logger: env.NODE_ENV === "test" ? false : { level: "info" },
  });

  app.setErrorHandler((err, _request, reply) => {
    observability.reportError("fastify.errorHandler", err);
    const status = (err as { statusCode?: number }).statusCode ?? 500;
    const message = err instanceof Error ? err.message : "Request failed";
    void reply.code(status).send({
      error: status >= 500 ? "Internal server error" : message,
    });
  });

  await app.register(cors, {
    origin: env.CORS_ORIGIN,
    credentials: true,
  });
  await app.register(cookie);
  await app.register(rateLimit, {
    max: 300,
    timeWindow: "1 minute",
  });
  await app.register(multipart, {
    limits: {
      fileSize: env.MAX_CLIP_SIZE_MB * 1024 * 1024,
      files: 1,
    },
  });

  const store: DataStore = deps.store ?? new PrismaDataStore();

  let queueStore: QueueStore;
  if (deps.queueStore) {
    queueStore = deps.queueStore;
  } else if (env.REDIS_URL) {
    const redis = new Redis(env.REDIS_URL, { maxRetriesPerRequest: 3 });
    queueStore = new RedisQueueStore(redis);
  } else {
    queueStore = new InMemoryQueueStore();
  }

  const liveKit: LiveKitService =
    deps.liveKit ??
    new LiveKitTokenService(env.LIVEKIT_URL, env.LIVEKIT_API_KEY, env.LIVEKIT_API_SECRET);

  const clipStorage: ClipStorage =
    deps.clipStorage ??
    (env.STORAGE_DRIVER === "s3" && env.S3_BUCKET
      ? new S3ClipStorage({
          endpoint: env.S3_ENDPOINT,
          region: env.S3_REGION,
          bucket: env.S3_BUCKET,
          accessKeyId: env.S3_ACCESS_KEY_ID,
          secretAccessKey: env.S3_SECRET_ACCESS_KEY,
          stagingDir: env.LOCAL_UPLOAD_DIR,
        })
      : new LocalClipStorage(env.LOCAL_UPLOAD_DIR));

  const retentionJob = startClipRetentionJob(store, clipStorage, env.RETENTION_JOB_INTERVAL_MIN);

  const gateway = attachSocketGateway({
    httpServer: app.server,
    corsOrigin: env.CORS_ORIGIN,
    jwtSecret: env.JWT_SECRET,
    store,
    queueStore,
    clipStorage,
    retentionDays: env.CLIP_RETENTION_DAYS,
    ratingSystem: env.RATING_SYSTEM,
    observability,
    matchmakerTickMs: deps.matchmakerTickMs,
  });

  app.get("/api/health", async () => ({
    status: "ok",
    service: "cubeduel-server",
    ratingSystem: env.RATING_SYSTEM,
  }));

  app.get("/api/metrics", async () => ({
    ...observability.getSnapshot(),
    activeMatches: gateway.matchManager.getActiveMatchCount(),
    queueSize: await queueStore.size(),
    ratingSystem: env.RATING_SYSTEM,
  }));

  registerAuthRoutes(app, store, env);
  registerUserRoutes(app, store, env.JWT_SECRET, clipStorage);
  registerMatchRoutes(app, store, gateway.matchManager, liveKit, env.JWT_SECRET);
  registerClipRoutes(app, store, clipStorage, env);
  registerReportRoutes(app, store, env.JWT_SECRET);
  registerAdminRoutes(app, store, env.JWT_SECRET);
  registerPracticeRoutes(app);

  return {
    app,
    store,
    queueStore,
    clipStorage,
    observability,
    gateway,
    async close() {
      retentionJob.stop();
      await gateway.close();
      await app.close();
      await queueStore.close();
      await store.close();
    },
  };
}
