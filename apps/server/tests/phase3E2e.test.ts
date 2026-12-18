import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import argon2 from "argon2";
import { io as createClient, type Socket } from "socket.io-client";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { SOLVED_COLOR_FACELETS, type MatchSnapshot } from "@cubeduel/shared";
import { loadEnv } from "../src/config/env.js";
import { InMemoryDataStore } from "../src/db/memoryStore.js";
import { InMemoryQueueStore } from "../src/modules/matchmaking/queueStore.js";
import { MockLiveKitService } from "../src/modules/livekit/service.js";
import { LocalClipStorage } from "../src/modules/clips/storage.js";
import { purgeExpiredClipsOnce } from "../src/modules/clips/retentionJob.js";
import { computeExpectedSignature } from "../src/modules/verification/verify.js";
import { buildServer, type CubeDuelServer } from "../src/server.js";

const TINY_JPEG_DATA_URL =
  "data:image/jpeg;base64,/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=";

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

describe("Phase 3 E2E: auto-stop, cube-swap hold, dual-cam, unranked, Glicko-2, privacy, audit", () => {
  let server: CubeDuelServer;
  let baseUrl: string;
  let tmpUploadDir: string;
  let store: InMemoryDataStore;

  beforeAll(async () => {
    tmpUploadDir = await fs.mkdtemp(path.join(os.tmpdir(), "cubeduel-p3-"));
    store = new InMemoryDataStore();

    const adminHash = await argon2.hash("admin_pass_1234", { type: argon2.argon2id });
    await store.createUser({
      email: "admin3@cubeduel.test",
      username: "admin_p3",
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
      RATING_SYSTEM: "glicko2",
    });

    server = await buildServer({
      env,
      store,
      queueStore: new InMemoryQueueStore(),
      liveKit: new MockLiveKitService(),
      clipStorage: new LocalClipStorage(tmpUploadDir),
      matchmakerTickMs: 80,
    });

    baseUrl = await server.app.listen({ port: 0, host: "127.0.0.1" });
  });

  afterAll(async () => {
    await server?.close();
    if (tmpUploadDir) {
      await fs.rm(tmpUploadDir, { recursive: true, force: true });
    }
  });

  async function registerUser(email: string, username: string) {
    const res = await fetch(`${baseUrl}/api/auth/register`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, username, password: "password123" }),
    });
    expect(res.status).toBe(201);
    const cookie = extractCookie(res);
    const body = (await res.json()) as { user: { id: string; username: string; elo: number } };
    return { cookie, user: body.user };
  }

  async function loginAdmin() {
    const res = await fetch(`${baseUrl}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "admin3@cubeduel.test", password: "admin_pass_1234" }),
    });
    expect(res.status).toBe(200);
    return extractCookie(res);
  }

  it("blocks ranked queue before 10 unranked games, then completes a ranked Glicko-2 match once unlocked", async () => {
    const p1 = await registerUser("auto1@test.local", "auto_one");
    const p2 = await registerUser("auto2@test.local", "auto_two");

    // Accept camera consent first
    const consentRes = await fetch(`${baseUrl}/api/users/me/consent`, {
      method: "POST",
      headers: { cookie: p1.cookie },
    });
    expect(consentRes.status).toBe(200);

    const s1 = createClient(baseUrl, { extraHeaders: { cookie: p1.cookie } });
    const s2 = createClient(baseUrl, { extraHeaders: { cookie: p2.cookie } });

    try {
      await Promise.all([waitForEvent(s1, "connect"), waitForEvent(s2, "connect")]);

      // Ranked queue must reject fresh accounts with < 10 unranked games.
      const lockedAck = await new Promise<{ ok: boolean; error?: string }>((resolve) =>
        s1.emit("queue:join", { ranked: true }, resolve)
      );
      expect(lockedAck.ok).toBe(false);
      expect(lockedAck.error).toContain("10 unranked games");

      // Complete 10 unranked games for both accounts -> Ranked unlocks.
      for (let i = 0; i < 10; i += 1) {
        await store.incrementUnrankedGames(p1.user.id);
        await store.incrementUnrankedGames(p2.user.id);
      }

      const found = waitForEvent<{ matchId: string }>(s1, "match:found");
      s1.emit("queue:join", { ranked: true });
      s2.emit("queue:join", { ranked: true });
      const { matchId } = await found;

      const joinSnap = await new Promise<{ ok: boolean; snapshot: MatchSnapshot }>((res) =>
        s1.emit("match:join", { matchId }, res)
      );
      await new Promise((res) => s2.emit("match:join", { matchId }, res));

      // Pair phone side-camera via QR token
      const pairTokenRes = await fetch(`${baseUrl}/api/matches/${matchId}/dualcam-token`, {
        method: "POST",
        headers: { cookie: p1.cookie },
      });
      expect(pairTokenRes.status).toBe(200);
      const { pairToken } = (await pairTokenRes.json()) as { pairToken: string };

      const dualJoinRes = await fetch(`${baseUrl}/api/dualcam/join`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token: pairToken }),
      });
      expect(dualJoinRes.status).toBe(200);

      // Complete liveness challenges + camera ready
      const chA = joinSnap.snapshot.livenessChallengeA!;
      const chB = joinSnap.snapshot.livenessChallengeB!;
      s1.emit("match:liveness_result", {
        matchId,
        challengeId: chA.id,
        passed: true,
        observedColor: chA.targetColor,
        confidence: 0.92,
      });
      s2.emit("match:liveness_result", {
        matchId,
        challengeId: chB.id,
        passed: true,
        observedColor: chB.targetColor,
        confidence: 0.91,
      });

      const scramWait = waitForEvent<MatchSnapshot>(s1, "match:state", (s) => s.state === "SCRAMBLE_VERIFY");
      s1.emit("match:camera_ready", { matchId });
      s2.emit("match:camera_ready", { matchId });
      const scramSnap = await scramWait;
      expect(scramSnap.dualCamVerified).toBe(true);

      const inspWait = waitForEvent<MatchSnapshot>(s1, "match:state", (s) => s.state === "INSPECTION");
      s1.emit("match:scramble_ready", { matchId });
      s2.emit("match:scramble_ready", { matchId });
      await inspWait;

      // Both complete with auto-stop timing mode
      const resultWait = waitForEvent<MatchSnapshot>(s1, "match:state", (s) => s.state === "RESULT");
      s1.emit("match:submit_solve", {
        matchId,
        timeMs: 11100,
        penalty: "NONE",
        timingMode: "auto",
        autoStopMs: 11100,
        manualStopMs: 11180,
        autoStopLatencyFrames: 4,
      });
      s2.emit("match:submit_solve", {
        matchId,
        timeMs: 13400,
        penalty: "NONE",
        timingMode: "auto",
        autoStopMs: 13400,
        manualStopMs: 13490,
        autoStopLatencyFrames: 4,
      });
      const resultSnap = await resultWait;

      expect(resultSnap.winnerId).toBe(p1.user.id);
      expect(resultSnap.eloApplied).toBe(true);
      expect(resultSnap.dualCamVerified).toBe(true);
      expect((resultSnap.eloDeltaA ?? 0)).toBeGreaterThan(0);

      // Verify Glicko-2 shrank rating deviation & profile carries dualCamVerified badge
      const u1 = await store.findUserById(p1.user.id);
      expect(u1?.dualCamVerified).toBe(true);
      expect(u1?.ratingDeviation).toBeLessThan(350);
    } finally {
      s1.disconnect();
      s2.disconnect();
    }
  });

  it("plays an unranked 1v1 match cleanly without modifying Elo ratings", async () => {
    const p1 = await registerUser("casual1@test.local", "casual_one");
    const p2 = await registerUser("casual2@test.local", "casual_two");

    const s1 = createClient(baseUrl, { extraHeaders: { cookie: p1.cookie } });
    const s2 = createClient(baseUrl, { extraHeaders: { cookie: p2.cookie } });

    try {
      await Promise.all([waitForEvent(s1, "connect"), waitForEvent(s2, "connect")]);
      const found = waitForEvent<{ matchId: string }>(s1, "match:found");
      s1.emit("queue:join", { ranked: false });
      s2.emit("queue:join", { ranked: false });
      const { matchId } = await found;

      await Promise.all([
        new Promise((res) => s1.emit("match:join", { matchId }, res)),
        new Promise((res) => s2.emit("match:join", { matchId }, res)),
      ]);

      const scramWait = waitForEvent<MatchSnapshot>(s1, "match:state", (s) => s.state === "SCRAMBLE_VERIFY");
      s1.emit("match:camera_ready", { matchId });
      s2.emit("match:camera_ready", { matchId });
      const scramSnap = await scramWait;
      expect(scramSnap.ranked).toBe(false);

      const inspWait = waitForEvent<MatchSnapshot>(s1, "match:state", (s) => s.state === "INSPECTION");
      s1.emit("match:scramble_ready", { matchId });
      s2.emit("match:scramble_ready", { matchId });
      await inspWait;

      const resultWait = waitForEvent<MatchSnapshot>(s1, "match:state", (s) => s.state === "RESULT");
      s1.emit("match:submit_solve", { matchId, timeMs: 12000, penalty: "NONE" });
      s2.emit("match:submit_solve", { matchId, timeMs: 15000, penalty: "NONE" });
      const resSnap = await resultWait;

      expect(resSnap.ranked).toBe(false);
      expect(resSnap.winnerId).toBe(p1.user.id);
      expect(resSnap.eloApplied).toBe(false);
      const updatedP1 = await store.findUserById(p1.user.id);
      expect(updatedP1?.elo).toBe(1200);
      expect(updatedP1?.unrankedGamesPlayed).toBe(1);
      expect(updatedP1?.averageTimeMs).toBe(12000);
    } finally {
      s1.disconnect();
      s2.disconnect();
    }
  });

  it("flags simulated cube swap as high-risk DISPUTE and surfaces evidence timeline + audit log to admin", async () => {
    const p1 = await registerUser("swap3a@test.local", "swap_suspect");
    const p2 = await registerUser("swap3b@test.local", "honest_cuber");
    for (let i = 0; i < 10; i += 1) {
      await store.incrementUnrankedGames(p1.user.id);
      await store.incrementUnrankedGames(p2.user.id);
    }

    const s1 = createClient(baseUrl, { extraHeaders: { cookie: p1.cookie } });
    const s2 = createClient(baseUrl, { extraHeaders: { cookie: p2.cookie } });

    try {
      await Promise.all([waitForEvent(s1, "connect"), waitForEvent(s2, "connect")]);
      const found = waitForEvent<{ matchId: string }>(s1, "match:found");
      s1.emit("queue:join", { ranked: true });
      s2.emit("queue:join", { ranked: true });
      const { matchId } = await found;

      await Promise.all([
        new Promise((res) => s1.emit("match:join", { matchId }, res)),
        new Promise((res) => s2.emit("match:join", { matchId }, res)),
      ]);

      const scramWait = waitForEvent<MatchSnapshot>(s1, "match:state", (s) => s.state === "SCRAMBLE_VERIFY");
      s1.emit("match:camera_ready", { matchId });
      s2.emit("match:camera_ready", { matchId });
      const scramSnap = await scramWait;

      const inspWait = waitForEvent<MatchSnapshot>(s1, "match:state", (s) => s.state === "INSPECTION");
      s1.emit("match:scramble_ready", { matchId });
      s2.emit("match:scramble_ready", { matchId });
      await inspWait;

      // Player 1 submits with simulated cube swap presence event -> HIGH risk -> DISPUTE
      const verifyWait = waitForEvent<MatchSnapshot>(s1, "match:state", (s) => s.state === "SOLVE_VERIFY");
      s1.emit("match:submit_solve", {
        matchId,
        timeMs: 9200,
        penalty: "NONE",
        awaitSolveScan: true,
        presenceEvents: [
          {
            type: "CUBE_SWAP_SUSPECTED",
            timestampMs: Date.now(),
            durationMs: 2200,
            details: "Simulated cube left frame for 2200ms and re-entered.",
          },
        ],
      });
      s2.emit("match:submit_solve", {
        matchId,
        timeMs: 14100,
        penalty: "NONE",
        awaitSolveScan: true,
      });
      await verifyWait;

      // Upload keyframes via solve scan
      const ts = Date.now();
      const sig1 = computeExpectedSignature({
        nonce: scramSnap.verificationNonce!,
        matchId,
        kind: "solved",
        facelets: SOLVED_COLOR_FACELETS,
        timestampMs: ts,
      });
      const sig2 = computeExpectedSignature({
        nonce: scramSnap.verificationNonce!,
        matchId,
        kind: "solved",
        facelets: SOLVED_COLOR_FACELETS,
        timestampMs: ts,
      });

      const disputeWait = waitForEvent<MatchSnapshot>(s1, "match:state", (s) => s.state === "DISPUTE");
      await Promise.all([
        new Promise((res) =>
          s1.emit(
            "match:submit_solve_scan",
            {
              matchId,
              kind: "solved",
              facelets: SOLVED_COLOR_FACELETS,
              perFaceConfidence: { U: 0.9, R: 0.9, F: 0.9, D: 0.9, L: 0.9, B: 0.9 },
              timestampMs: ts,
              nonce: scramSnap.verificationNonce!,
              signature: sig1,
              keyframes: [{ face: "F", dataUrl: TINY_JPEG_DATA_URL, capturedAtMs: ts }],
            },
            res
          )
        ),
        new Promise((res) =>
          s2.emit(
            "match:submit_solve_scan",
            {
              matchId,
              kind: "solved",
              facelets: SOLVED_COLOR_FACELETS,
              perFaceConfidence: { U: 0.9, R: 0.9, F: 0.9, D: 0.9, L: 0.9, B: 0.9 },
              timestampMs: ts,
              nonce: scramSnap.verificationNonce!,
              signature: sig2,
              keyframes: [{ face: "F", dataUrl: TINY_JPEG_DATA_URL, capturedAtMs: ts }],
            },
            res
          )
        ),
      ]);

      const disputeSnap = await disputeWait;
      expect(disputeSnap.state).toBe("DISPUTE");
      expect(disputeSnap.eloApplied).toBe(false);

      // Admin queue surfaces the high-risk report first with keyframe timeline and writes audit log
      const adminCookie = await loginAdmin();
      const queueRes = await fetch(`${baseUrl}/api/admin/reports`, {
        headers: { cookie: adminCookie },
      });
      const queueData = (await queueRes.json()) as {
        reports: Array<{ id: string; matchId: string; maxRiskScore: number; clips: unknown[] }>;
      };
      const top = queueData.reports[0]!;
      expect(top.matchId).toBe(matchId);
      expect(top.maxRiskScore).toBeGreaterThanOrEqual(70);
      expect(top.clips.length).toBeGreaterThanOrEqual(2);

      const resolveRes = await fetch(`${baseUrl}/api/admin/reports/${top.id}/resolve`, {
        method: "POST",
        headers: { cookie: adminCookie, "Content-Type": "application/json" },
        body: JSON.stringify({
          decision: "INVALID",
          resolution: "Cube swap confirmed in presence timeline",
          banUserId: p1.user.id,
        }),
      });
      expect(resolveRes.status).toBe(200);

      const auditRes = await fetch(`${baseUrl}/api/admin/audit-logs`, {
        headers: { cookie: adminCookie },
      });
      const auditData = (await auditRes.json()) as {
        logs: Array<{ action: string; targetId: string }>;
      };
      expect(auditData.logs.some((l) => l.action === "RESOLVE_INVALID" && l.targetId === top.id)).toBe(
        true
      );
    } finally {
      s1.disconnect();
      s2.disconnect();
    }
  });

  it("serves observability metrics, exports user data, purges expired clips, and deletes accounts", async () => {
    const u = await registerUser("privacy@test.local", "privacy_cuber");

    const metricsRes = await fetch(`${baseUrl}/api/metrics`);
    expect(metricsRes.status).toBe(200);
    const metrics = (await metricsRes.json()) as { totalMatchesCompleted: number; ratingSystem: string };
    expect(metrics.totalMatchesCompleted).toBeGreaterThanOrEqual(2);
    expect(metrics.ratingSystem).toBe("glicko2");

    // Seed an already-expired clip and verify retention job purges it
    await server.clipStorage.appendChunk("exp_clip", Buffer.from("expired-bytes"));
    await server.clipStorage.finalizeUpload("exp_clip", "clips/expired.webm", "video/webm");
    await store.createEvidenceClip({
      matchId: "mat_expired",
      userId: u.user.id,
      storageKey: "clips/expired.webm",
      mimeType: "video/webm",
      sizeBytes: 13,
      expiresAt: new Date(Date.now() - 10_000),
    });
    const purged = await purgeExpiredClipsOnce(store, server.clipStorage);
    expect(purged).toBe(1);

    const exportRes = await fetch(`${baseUrl}/api/users/me/export`, {
      headers: { cookie: u.cookie },
    });
    expect(exportRes.status).toBe(200);
    const exported = (await exportRes.json()) as { account: { username: string } };
    expect(exported.account.username).toBe("privacy_cuber");

    const delRes = await fetch(`${baseUrl}/api/users/me`, {
      method: "DELETE",
      headers: { cookie: u.cookie },
    });
    expect(delRes.status).toBe(200);

    const after = await store.findUserById(u.user.id);
    expect(after?.status).toBe("DELETED");
  });
});
