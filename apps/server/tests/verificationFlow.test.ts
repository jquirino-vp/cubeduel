import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { io as createClient, type Socket } from "socket.io-client";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  SOLVED_COLOR_FACELETS,
  applyMoveToFacelets,
  applyScrambleToFacelets,
  getAll24Orientations,
  type MatchSnapshot,
} from "@cubeduel/shared";
import { loadEnv } from "../src/config/env.js";
import { InMemoryDataStore } from "../src/db/memoryStore.js";
import { InMemoryQueueStore } from "../src/modules/matchmaking/queueStore.js";
import { MockLiveKitService } from "../src/modules/livekit/service.js";
import { LocalClipStorage } from "../src/modules/clips/storage.js";
import { computeExpectedSignature } from "../src/modules/verification/verify.js";
import { buildServer, type CubeDuelServer } from "../src/server.js";

const TINY_JPEG_DATA_URL = "data:image/jpeg;base64,/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=";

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

describe("Phase 2 server-side cube verification, keyframes, and Practice Mode APIs", () => {
  let server: CubeDuelServer;
  let baseUrl: string;
  let tmpUploadDir: string;
  let store: InMemoryDataStore;

  beforeAll(async () => {
    tmpUploadDir = await fs.mkdtemp(path.join(os.tmpdir(), "cubeduel-p2-"));
    store = new InMemoryDataStore();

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
    const body = (await res.json()) as { user: { id: string; username: string } };
    for (let i = 0; i < 10; i += 1) {
      await store.incrementUnrankedGames(body.user.id);
    }
    return { cookie, user: body.user };
  }

  function makeSignedPayload(input: {
    matchId: string;
    nonce: string;
    kind: "scramble" | "solved";
    facelets: string;
    confidence?: number;
  }) {
    const timestampMs = Date.now();
    const conf = input.confidence ?? 0.92;
    const signature = computeExpectedSignature({
      nonce: input.nonce,
      matchId: input.matchId,
      kind: input.kind,
      facelets: input.facelets,
      timestampMs,
    });
    return {
      matchId: input.matchId,
      kind: input.kind,
      facelets: input.facelets,
      perFaceConfidence: { U: conf, R: conf, F: conf, D: conf, L: conf, B: conf },
      avgFrameMs: 4.2,
      timestampMs,
      nonce: input.nonce,
      signature,
      keyframes: [{ face: "F" as const, dataUrl: TINY_JPEG_DATA_URL, capturedAtMs: timestampMs }],
    };
  }

  it("verifies scramble scans (rejecting 1 wrong move, accepting rotated cube) and solved scans before applying Elo", async () => {
    const p1 = await registerUser("scan1@test.local", "scan_one");
    const p2 = await registerUser("scan2@test.local", "scan_two");

    const s1 = createClient(baseUrl, { extraHeaders: { cookie: p1.cookie } });
    const s2 = createClient(baseUrl, { extraHeaders: { cookie: p2.cookie } });

    try {
      await Promise.all([waitForEvent(s1, "connect"), waitForEvent(s2, "connect")]);
      const found = waitForEvent<{ matchId: string }>(s1, "match:found");
      s1.emit("queue:join");
      s2.emit("queue:join");
      const { matchId } = await found;

      await Promise.all([
        new Promise((res) => s1.emit("match:join", { matchId }, res)),
        new Promise((res) => s2.emit("match:join", { matchId }, res)),
      ]);

      const scramWait = waitForEvent<MatchSnapshot>(
        s1,
        "match:state",
        (snap) => snap.state === "SCRAMBLE_VERIFY"
      );
      s1.emit("match:camera_ready", { matchId });
      s2.emit("match:camera_ready", { matchId });
      const scramSnap = await scramWait;

      expect(scramSnap.scramble).toBeTruthy();
      expect(scramSnap.verificationNonce).toBeTruthy();

      const expected = applyScrambleToFacelets(scramSnap.scramble!, SOLVED_COLOR_FACELETS);
      const wrongByOne = applyMoveToFacelets(expected, "R");
      const rotatedOrientation = getAll24Orientations(expected)[7]!;

      // Player 1 submits 1-wrong-move scramble -> rejected with mismatch message
      const badAck = await new Promise<{ ok: boolean; reason?: string }>((res) => {
        s1.emit(
          "match:submit_scramble_scan",
          makeSignedPayload({
            matchId,
            nonce: scramSnap.verificationNonce!,
            kind: "scramble",
            facelets: wrongByOne,
          }),
          res
        );
      });
      expect(badAck.ok).toBe(false);
      expect(badAck.reason?.toLowerCase()).toContain("does not match");

      // Both players submit valid scramble scans (player 2 in a rotated orientation) -> INSPECTION
      const inspWait = waitForEvent<MatchSnapshot>(
        s1,
        "match:state",
        (snap) => snap.state === "INSPECTION"
      );
      const [okAck1, okAck2] = await Promise.all([
        new Promise<{ ok: boolean }>((res) =>
          s1.emit(
            "match:submit_scramble_scan",
            makeSignedPayload({
              matchId,
              nonce: scramSnap.verificationNonce!,
              kind: "scramble",
              facelets: expected,
            }),
            res
          )
        ),
        new Promise<{ ok: boolean }>((res) =>
          s2.emit(
            "match:submit_scramble_scan",
            makeSignedPayload({
              matchId,
              nonce: scramSnap.verificationNonce!,
              kind: "scramble",
              facelets: rotatedOrientation,
            }),
            res
          )
        ),
      ]);
      expect(okAck1.ok).toBe(true);
      expect(okAck2.ok).toBe(true);
      await inspWait;

      // Both submit timed solves with awaitSolveScan=true -> enters SOLVE_VERIFY with 20s timer
      const verifyWait = waitForEvent<MatchSnapshot>(
        s1,
        "match:state",
        (snap) => snap.state === "SOLVE_VERIFY"
      );
      s1.emit("match:submit_solve", { matchId, timeMs: 10500, penalty: "NONE", awaitSolveScan: true });
      s2.emit("match:submit_solve", { matchId, timeMs: 12900, penalty: "NONE", awaitSolveScan: true });
      const verifySnap = await verifyWait;
      expect(verifySnap.solveVerifyEndsAt).toBeTruthy();
      expect(verifySnap.eloApplied).toBe(false);

      // Both submit valid solved scans with keyframes -> RESULT + Elo applied
      const resultWait = waitForEvent<MatchSnapshot>(
        s1,
        "match:state",
        (snap) => snap.state === "RESULT"
      );
      await Promise.all([
        new Promise((res) =>
          s1.emit(
            "match:submit_solve_scan",
            makeSignedPayload({
              matchId,
              nonce: scramSnap.verificationNonce!,
              kind: "solved",
              facelets: SOLVED_COLOR_FACELETS,
            }),
            res
          )
        ),
        new Promise((res) =>
          s2.emit(
            "match:submit_solve_scan",
            makeSignedPayload({
              matchId,
              nonce: scramSnap.verificationNonce!,
              kind: "solved",
              facelets: SOLVED_COLOR_FACELETS,
            }),
            res
          )
        ),
      ]);
      const resultSnap = await resultWait;
      expect(resultSnap.winnerId).toBe(p1.user.id);
      expect(resultSnap.eloApplied).toBe(true);

      // Verify keyframes were persisted as EvidenceClip entries
      const clips = await store.listMatchClips(matchId);
      expect(clips.some((c) => c.mimeType === "image/jpeg")).toBe(true);
    } finally {
      s1.disconnect();
      s2.disconnect();
    }
  });

  it("holds Elo in DISPUTE when a post-solve scan has a swapped pair or borderline confidence", async () => {
    const p3 = await registerUser("swap1@test.local", "swap_one");
    const p4 = await registerUser("swap2@test.local", "swap_two");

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
      const snap = await scramWait;

      const inspWait = waitForEvent<MatchSnapshot>(s3, "match:state", (s) => s.state === "INSPECTION");
      s3.emit("match:scramble_ready", { matchId });
      s4.emit("match:scramble_ready", { matchId });
      await inspWait;

      const verifyWait = waitForEvent<MatchSnapshot>(s3, "match:state", (s) => s.state === "SOLVE_VERIFY");
      s3.emit("match:submit_solve", { matchId, timeMs: 9800, penalty: "NONE", awaitSolveScan: true });
      s4.emit("match:submit_solve", { matchId, timeMs: 11200, penalty: "NONE", awaitSolveScan: true });
      await verifyWait;

      // Construct solved cube with one swapped edge pair (impossible parity)
      const swappedArr = SOLVED_COLOR_FACELETS.split("");
      [swappedArr[7], swappedArr[5]] = [swappedArr[5]!, swappedArr[7]!];
      [swappedArr[19], swappedArr[10]] = [swappedArr[10]!, swappedArr[19]!];
      const swappedPair = swappedArr.join("");

      const disputeWait = waitForEvent<MatchSnapshot>(s3, "match:state", (s) => s.state === "DISPUTE");
      await Promise.all([
        new Promise((res) =>
          s3.emit(
            "match:submit_solve_scan",
            makeSignedPayload({
              matchId,
              nonce: snap.verificationNonce!,
              kind: "solved",
              facelets: swappedPair,
            }),
            res
          )
        ),
        new Promise((res) =>
          s4.emit(
            "match:submit_solve_scan",
            makeSignedPayload({
              matchId,
              nonce: snap.verificationNonce!,
              kind: "solved",
              facelets: SOLVED_COLOR_FACELETS,
            }),
            res
          )
        ),
      ]);
      const disputeSnap = await disputeWait;
      expect(disputeSnap.state).toBe("DISPUTE");
      expect(disputeSnap.eloApplied).toBe(false);
    } finally {
      s3.disconnect();
      s4.disconnect();
    }
  });

  it("supports Practice Mode scramble generation and server verification without affecting Elo", async () => {
    const scramRes = await fetch(`${baseUrl}/api/practice/scramble`, { method: "POST" });
    expect(scramRes.status).toBe(200);
    const { scramble, expectedColorFacelets } = (await scramRes.json()) as {
      scramble: string;
      expectedColorFacelets: string;
    };

    const okScrambleRes = await fetch(`${baseUrl}/api/practice/verify`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ kind: "scramble", scramble, facelets: expectedColorFacelets }),
    });
    const okScramble = (await okScrambleRes.json()) as { ok: boolean };
    expect(okScramble.ok).toBe(true);

    const wrongRes = await fetch(`${baseUrl}/api/practice/verify`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        kind: "scramble",
        scramble,
        facelets: applyMoveToFacelets(expectedColorFacelets, "F"),
      }),
    });
    const wrong = (await wrongRes.json()) as { ok: boolean; validCube: boolean };
    expect(wrong.validCube).toBe(true);
    expect(wrong.ok).toBe(false);

    const solvedRes = await fetch(`${baseUrl}/api/practice/verify`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ kind: "solved", facelets: SOLVED_COLOR_FACELETS }),
    });
    expect(((await solvedRes.json()) as { ok: boolean }).ok).toBe(true);
  });
});
