import path from "node:path";
import { fileURLToPath } from "node:url";
import argon2 from "argon2";
import dotenv from "dotenv";
import { loadEnv } from "./config/env.js";
import { InMemoryDataStore } from "./db/memoryStore.js";
import { InMemoryQueueStore } from "./modules/matchmaking/queueStore.js";
import { MockLiveKitService } from "./modules/livekit/service.js";
import { buildServer } from "./server.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(__dirname, "../../../.env") });

async function start() {
  const env = loadEnv(process.env);

  let server;
  if (env.DEV_IN_MEMORY) {
    const store = new InMemoryDataStore();
    const adminEmail = process.env.ADMIN_EMAIL;
    const adminPassword = process.env.ADMIN_PASSWORD;
    const adminUsername = process.env.ADMIN_USERNAME ?? "admin";
    if (adminEmail && adminPassword) {
      const passwordHash = await argon2.hash(adminPassword, { type: argon2.argon2id });
      const adminUser = await store.createUser({
        email: adminEmail,
        username: adminUsername,
        passwordHash,
        role: "ADMIN",
      });
      for (let i = 0; i < 10; i += 1) {
        await store.incrementUnrankedGames(adminUser.id);
      }
    }
    server = await buildServer({
      env,
      store,
      queueStore: new InMemoryQueueStore(),
      liveKit: new MockLiveKitService(),
    });
    console.log("Running in DEV_IN_MEMORY mode (Postgres, Redis, and LiveKit bypassed).");
  } else {
    server = await buildServer({ env });
  }

  await server.app.listen({ port: env.PORT, host: env.HOST });
  console.log(`CubeDuel server listening on http://${env.HOST}:${env.PORT}`);

  const shutdown = async () => {
    await server.close();
    process.exit(0);
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

start().catch((err) => {
  console.error("Failed to start CubeDuel server:", err);
  process.exit(1);
});
