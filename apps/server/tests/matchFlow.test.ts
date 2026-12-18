import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import argon2 from "argon2";
import { io as createClient, type Socket } from "socket.io-client";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { isValidWca333Scramble, type MatchSnapshot } from "@cubeduel/shared";
import { loadEnv } from "../src/config/env.js";
import { InMemoryDataStore } from "../src/db/memoryStore.js";
import { InMemoryQueueStore } from "../src/modules/matchmaking/queueStore.js";
import { MockLiveKitService } from "../src/modules/livekit/service.js";
import { LocalClipStorage } from "../src/modules/clips/storage.js";
import { buildServer, type CubeDuelServer } from "../src/server.js";

function extractCookie(res: Response): string {
  const raw = res.headers.get("set-cookie");
  if (!raw) throw new Error("Expected set-cookie header");
  return raw.split(";")[0]!;
}

function waitForEvent<T>(socket: Socket, event: string, predicate?: (data: T) => boolean): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.off(event, onEvent);
      reject(new Error(`Timed out waiting for socket event "${event}"`));
    }, 8000);

    function onEvent(data: T) {
      if (!predicate || predicate(data)) {
        clearTimeout(timer);
        socket.off(event, onEvent);
        resolve(data);
      }
    }

    socket.on(event, onEvent);
  });
}

describe("Two-client match integration over HTTP + Socket.IO", () => {
  let server: CubeDuelServer;
  let baseUrl: string;
  let tmpUploadDir: string;
  let store: InMemoryDataStore;

  beforeAll(async () => {
    tmpUploadDir = await fs.mkdtemp(path.join(os.tmpdir(), "cubeduel-clips-"));
    store = new InMemoryDataStore();

    const adminHash = await argon2.hash("admin_pass_1234", { type: argon2.argon2id });
    await store.createUser({
      email: "admin@cubeduel.test",
      username: "mod_admin",
      passwordHash: adminHash,
      role: "ADMIN",
    });

    const env = loadEnv({
      NODE_ENV: "test",
      PORT: "0",
      HOST: "127.0.0.1",
      CORS_ORIGIN: "http://127.0.0.1",
      JWT_SECRET: "test_secret_at_least_32_characters_long",
      LOCAL_UPLOAD_DIR: tmpUploadDir,
    });

    server = await buildServer({
      env,
      store,
      queueStore: new InMemoryQueueStore(),
      liveKit: new MockLiveKitService(),
      clipStorage: new LocalClipStorage(tmpUploadDir),
      matchmakerTickMs: 80,
    });

    const address = await server.app.listen({ port: 0, host: "127.0.0.1" });
    baseUrl = address;
  });

  afterAll(async () => {
    await server?.close();
    if (tmpUploadDir) {
      await fs.rm(tmpUploadDir, { recursive: true, force: true });
    }
  });

  async function registerUser(email: string, username: string, password: string) {
    const res = await fetch(`${baseUrl}/api/auth/register`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, username, password }),
    });
    expect(res.status).toBe(201);
    const cookie = extractCookie(res);
    const body = (await res.json()) as { user: { id: string; username: string; elo: number } };
    return { cookie, user: body.user };
  }

  async function loginUser(email: string, password: string) {
    const res = await fetch(`${baseUrl}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, password }),
    });
    expect(res.status).toBe(200);
    return extractCookie(res);
  }

  it("completes a full match, updates Elo, uploads clip, reports, and allows admin reversal", async () => {
    const p1 = await registerUser("cuber1@test.local", "cuber_one", "password123");
    const p2 = await registerUser("cuber2@test.local", "cuber_two", "password123");

    // Unlock ranked for both players (10 unranked games completed).
    for (let i = 0; i < 10; i += 1) {
      await store.incrementUnrankedGames(p1.user.id);
      await store.incrementUnrankedGames(p2.user.id);
    }

    const s1 = createClient(baseUrl, { extraHeaders: { cookie: p1.cookie } });
    const s2 = createClient(baseUrl, { extraHeaders: { cookie: p2.cookie } });

    try {
      await Promise.all([waitForEvent(s1, "connect"), waitForEvent(s2, "connect")]);

      const found1 = waitForEvent<{ matchId: string }>(s1, "match:found");
      const found2 = waitForEvent<{ matchId: string }>(s2, "match:found");

      s1.emit("queue:join");
      s2.emit("queue:join");

      const [m1, m2] = await Promise.all([found1, found2]);
      expect(m1.matchId).toBe(m2.matchId);
      const matchId = m1.matchId;

      // Both players fetch LiveKit tokens
      const lkRes = await fetch(`${baseUrl}/api/matches/${matchId}/livekit-token`, {
        method: "POST",
        headers: { cookie: p1.cookie },
      });
      expect(lkRes.status).toBe(200);
      const lkData = (await lkRes.json()) as { token: string; roomName: string };
      expect(lkData.roomName).toContain(matchId);

      // Join match room
      await Promise.all([
        new Promise((res) => s1.emit("match:join", { matchId }, res)),
        new Promise((res) => s2.emit("match:join", { matchId }, res)),
      ]);

      // Complete camera check -> scramble issued
      const scrambleStatePromise = waitForEvent<MatchSnapshot>(
        s1,
        "match:state",
        (snap) => snap.state === "SCRAMBLE_VERIFY"
      );
      s1.emit("match:camera_ready", { matchId });
      s2.emit("match:camera_ready", { matchId });

      const scrambleSnap = await scrambleStatePromise;
      expect(scrambleSnap.scramble).toBeTruthy();
      expect(isValidWca333Scramble(scrambleSnap.scramble!)).toBe(true);

      // Complete scramble ready -> synchronized countdown + inspection
      const inspectionPromise = waitForEvent<MatchSnapshot>(
        s2,
        "match:state",
        (snap) => snap.state === "INSPECTION"
      );
      s1.emit("match:scramble_ready", { matchId });
      s2.emit("match:scramble_ready", { matchId });
      const inspSnap = await inspectionPromise;
      expect(inspSnap.countdownEndsAt).toBeTruthy();
      expect(inspSnap.inspectionEndsAt).toBeTruthy();

      // Player 1 starts solving & submits first -> solves MUST stay hidden until player 2 submits
      const solvingPromise = waitForEvent<MatchSnapshot>(
        s2,
        "match:state",
        (snap) => snap.state === "SOLVING"
      );
      s1.emit("match:status", { matchId, status: "solving" });
      await solvingPromise;

      const afterP1SubmitPromise = waitForEvent<MatchSnapshot>(
        s2,
        "match:state",
        (snap) =>
          (snap.playerA.userId === p1.user.id && snap.playerA.liveStatus === "finished") ||
          (snap.playerB.userId === p1.user.id && snap.playerB.liveStatus === "finished")
      );
      s1.emit("match:submit_solve", { matchId, timeMs: 11420, penalty: "NONE" });
      const midSnap = await afterP1SubmitPromise;
      expect(midSnap.solves).toBeNull(); // Opponent time hidden until both finish

      // Player 2 submits slower time -> RESULT + Elo applied
      const resultPromise = waitForEvent<MatchSnapshot>(
        s1,
        "match:state",
        (snap) => snap.state === "RESULT"
      );
      s2.emit("match:submit_solve", { matchId, timeMs: 14100, penalty: "NONE" });
      const resultSnap = await resultPromise;

      expect(resultSnap.winnerId).toBe(p1.user.id);
      expect(resultSnap.eloApplied).toBe(true);
      expect(resultSnap.solves).toHaveLength(2);

      // Verify profile Elo history updated
      const profRes = await fetch(`${baseUrl}/api/users/me/profile`, {
        headers: { cookie: p1.cookie },
      });
      const prof = (await profRes.json()) as { user: { elo: number }; eloHistory: unknown[] };
      expect(prof.user.elo).toBe(1220);
      expect(prof.eloHistory).toHaveLength(1);

      // Upload clip chunk + finalize
      const form = new FormData();
      form.append("chunk", new Blob([Buffer.from("fake-webm-bytes")], { type: "video/webm" }), "chunk.webm");
      const chunkRes = await fetch(`${baseUrl}/api/clips/${matchId}/chunk`, {
        method: "POST",
        headers: { cookie: p1.cookie },
        body: form,
      });
      expect(chunkRes.status).toBe(200);

      const completeRes = await fetch(`${baseUrl}/api/clips/${matchId}/complete`, {
        method: "POST",
        headers: { cookie: p1.cookie, "Content-Type": "application/json" },
        body: JSON.stringify({ mimeType: "video/webm" }),
      });
      expect(completeRes.status).toBe(201);
      const { clip } = (await completeRes.json()) as { clip: { id: string } };

      // Player 2 files a report
      const repRes = await fetch(`${baseUrl}/api/reports`, {
        method: "POST",
        headers: { cookie: p2.cookie, "Content-Type": "application/json" },
        body: JSON.stringify({ matchId, reason: "Suspected incorrect scramble applied" }),
      });
      expect(repRes.status).toBe(201);
      const { report } = (await repRes.json()) as { report: { id: string; attachedClipCount: number } };
      expect(report.attachedClipCount).toBe(1);

      // Admin reviews, streams clip, marks match invalid & reverses Elo
      const adminCookie = await loginUser("admin@cubeduel.test", "admin_pass_1234");
      const streamRes = await fetch(`${baseUrl}/api/clips/${clip.id}/stream`, {
        headers: { cookie: adminCookie },
      });
      expect(streamRes.status).toBe(200);

      const resolveRes = await fetch(`${baseUrl}/api/admin/reports/${report.id}/resolve`, {
        method: "POST",
        headers: { cookie: adminCookie, "Content-Type": "application/json" },
        body: JSON.stringify({
          decision: "INVALID",
          resolution: "Scramble mismatch confirmed on clip",
          reverseElo: true,
        }),
      });
      expect(resolveRes.status).toBe(200);
      const resolved = (await resolveRes.json()) as { eloReversed: boolean };
      expect(resolved.eloReversed).toBe(true);

      // Elo returned to 1200 after reversal
      const profAfter = await fetch(`${baseUrl}/api/users/me/profile`, {
        headers: { cookie: p1.cookie },
      });
      const profAfterJson = (await profAfter.json()) as { user: { elo: number } };
      expect(profAfterJson.user.elo).toBe(1200);
    } finally {
      s1.disconnect();
      s2.disconnect();
    }
  });

  it("flags implausible sub-3-second solves into DISPUTE and holds Elo", async () => {
    const p3 = await registerUser("fast@test.local", "fast_cuber", "password123");
    const p4 = await registerUser("norm@test.local", "norm_cuber", "password123");
    for (let i = 0; i < 10; i += 1) {
      await store.incrementUnrankedGames(p3.user.id);
      await store.incrementUnrankedGames(p4.user.id);
    }

    const s3 = createClient(baseUrl, { extraHeaders: { cookie: p3.cookie } });
    const s4 = createClient(baseUrl, { extraHeaders: { cookie: p4.cookie } });

    try {
      await Promise.all([waitForEvent(s3, "connect"), waitForEvent(s4, "connect")]);
      const found = waitForEvent<{ matchId: string }>(s3, "match:found");
      s3.emit("queue:join");
      s4.emit("queue:join");
      const { matchId } = await found;

      await Promise.all([
        new Promise((res) => s3.emit("match:join", { matchId }, res)),
        new Promise((res) => s4.emit("match:join", { matchId }, res)),
      ]);

      const scramWait = waitForEvent<MatchSnapshot>(s3, "match:state", (s) => s.state === "SCRAMBLE_VERIFY");
      s3.emit("match:camera_ready", { matchId });
      s4.emit("match:camera_ready", { matchId });
      await scramWait;

      const inspWait = waitForEvent<MatchSnapshot>(s3, "match:state", (s) => s.state === "INSPECTION");
      s3.emit("match:scramble_ready", { matchId });
      s4.emit("match:scramble_ready", { matchId });
      await inspWait;

      const disputeWait = waitForEvent<MatchSnapshot>(s3, "match:state", (s) => s.state === "DISPUTE");
      s3.emit("match:submit_solve", { matchId, timeMs: 1850, penalty: "NONE" }); // <3000ms!
      s4.emit("match:submit_solve", { matchId, timeMs: 13200, penalty: "NONE" });
      const disputeSnap = await disputeWait;

      expect(disputeSnap.state).toBe("DISPUTE");
      expect(disputeSnap.eloApplied).toBe(false);
      expect(disputeSnap.winnerId).toBeNull();
    } finally {
      s3.disconnect();
      s4.disconnect();
    }
  });
});
