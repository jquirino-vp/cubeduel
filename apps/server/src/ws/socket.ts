import type { Server as HttpServer } from "node:http";
import { Server as SocketIOServer, type Socket } from "socket.io";
import {
  RANKED_UNLOCK_UNRANKED_GAMES,
  cameraStateEventSchema,
  isRankedUnlocked,
  livenessResultSchema,
  matchActionSchema,
  playerStatusUpdateSchema,
  queueJoinSchema,
  scanVerificationPayloadSchema,
  submitSolveSchema,
  type QueueStatusPayload,
} from "@cubeduel/shared";
import type { DataStore, UserRecord } from "../db/types.js";
import type { ClipStorage } from "../modules/clips/storage.js";
import type { ObservabilityTracker } from "../modules/observability/metrics.js";
import { SESSION_COOKIE_NAME, verifySessionToken } from "../modules/auth/jwt.js";
import {
  findMatchablePairs,
  getAllowedEloWindow,
  getAllowedTimeWindowMs,
  isHighRankMatchmaking,
  type QueueStore,
} from "../modules/matchmaking/queueStore.js";
import { MatchManager } from "../modules/matches/manager.js";

function parseCookies(cookieHeader: string | undefined): Record<string, string> {
  if (!cookieHeader) return {};
  const result: Record<string, string> = {};
  for (const part of cookieHeader.split(";")) {
    const idx = part.indexOf("=");
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const val = decodeURIComponent(part.slice(idx + 1).trim());
    result[key] = val;
  }
  return result;
}

export interface SocketGateway {
  io: SocketIOServer;
  matchManager: MatchManager;
  close(): Promise<void>;
}

export function attachSocketGateway(deps: {
  httpServer: HttpServer;
  corsOrigin: string;
  jwtSecret: string;
  store: DataStore;
  queueStore: QueueStore;
  clipStorage?: ClipStorage;
  retentionDays?: number;
  ratingSystem?: "elo" | "glicko2";
  observability?: ObservabilityTracker;
  matchmakerTickMs?: number;
}): SocketGateway {
  const io = new SocketIOServer(deps.httpServer, {
    cors: {
      origin: deps.corsOrigin,
      credentials: true,
    },
    maxHttpBufferSize: 2 * 1024 * 1024,
  });

  const userSockets = new Map<string, Set<string>>();

  const matchManager = new MatchManager(
    deps.store,
    {
      emitMatchSnapshot(matchId, snapshot) {
        io.to(`match:${matchId}`).emit("match:state", snapshot);
      },
      emitMatchWarning(matchId, payload) {
        io.to(`match:${matchId}`).emit("match:warning", payload);
      },
      emitRematchCreated(userAId, userBId, newMatchId) {
        io.to(`user:${userAId}`).emit("match:found", { matchId: newMatchId });
        io.to(`user:${userBId}`).emit("match:found", { matchId: newMatchId });
      },
    },
    {
      clipStorage: deps.clipStorage,
      retentionDays: deps.retentionDays,
      ratingSystem: deps.ratingSystem,
      observability: deps.observability,
    }
  );

  io.use(async (socket, next) => {
    try {
      const cookies = parseCookies(socket.handshake.headers.cookie);
      const token =
        cookies[SESSION_COOKIE_NAME] ??
        (typeof socket.handshake.auth?.token === "string" ? socket.handshake.auth.token : undefined);

      if (!token) {
        return next(new Error("Authentication required"));
      }
      const payload = verifySessionToken(token, deps.jwtSecret);
      if (!payload) {
        return next(new Error("Invalid session"));
      }
      const user = await deps.store.findUserById(payload.sub);
      if (!user || user.status !== "ACTIVE") {
        return next(new Error("Account unavailable"));
      }
      socket.data.user = user;
      return next();
    } catch {
      return next(new Error("Authentication failed"));
    }
  });

  const tickMs = deps.matchmakerTickMs ?? 1500;
  const matchmakerTimer = setInterval(async () => {
    try {
      const now = Date.now();
      const entries = await deps.queueStore.getAll();
      const queueSize = entries.length;

      for (const entry of entries) {
        const sameModeCount = entries.filter((e) => e.ranked === entry.ranked).length;
        const highRank = isHighRankMatchmaking(entry.elo);
        const status: QueueStatusPayload = {
          inQueue: true,
          ranked: entry.ranked,
          waitSeconds: Math.floor(Math.max(0, now - entry.joinedAt) / 1000),
          currentWindow: getAllowedEloWindow(entry.joinedAt, now),
          currentTimeWindowMs:
            highRank || entry.averageTimeMs === null
              ? null
              : getAllowedTimeWindowMs(entry.joinedAt, now),
          matchingMode: highRank ? "elo_only_high_rank" : "elo_and_time",
          queueSize: sameModeCount,
        };
        io.to(`user:${entry.userId}`).emit("queue:status", status);
      }

      const pairs = findMatchablePairs(entries, now);
      for (const [a, b] of pairs) {
        await Promise.all([deps.queueStore.dequeue(a.userId), deps.queueStore.dequeue(b.userId)]);
        const snapshot = await matchManager.createMatch(a.userId, b.userId, null, a.ranked);
        io.to(`user:${a.userId}`).emit("match:found", { matchId: snapshot.matchId });
        io.to(`user:${b.userId}`).emit("match:found", { matchId: snapshot.matchId });
      }
    } catch (err) {
      console.error("Matchmaker tick error:", err);
    }
  }, tickMs);
  matchmakerTimer.unref?.();

  io.on("connection", (socket: Socket) => {
    const user = socket.data.user as UserRecord;
    socket.join(`user:${user.id}`);

    const set = userSockets.get(user.id) ?? new Set<string>();
    set.add(socket.id);
    userSockets.set(user.id, set);

    // Rejoin any active match automatically on reconnect.
    const existingMatchId = matchManager.getActiveMatchIdForUser(user.id);
    if (existingMatchId) {
      socket.join(`match:${existingMatchId}`);
      void matchManager.handleReconnect(user.id);
    }

    socket.on("queue:join", async (payloadOrAck?: unknown, maybeAck?: (res: { ok: boolean; error?: string }) => void) => {
      const ack =
        typeof payloadOrAck === "function"
          ? (payloadOrAck as (res: { ok: boolean; error?: string }) => void)
          : maybeAck;
      const rawPayload = typeof payloadOrAck === "function" ? {} : (payloadOrAck ?? {});
      const parsedQueue = queueJoinSchema.safeParse(rawPayload);
      const ranked = parsedQueue.success ? parsedQueue.data.ranked : true;

      try {
        const freshUser = await deps.store.findUserById(user.id);
        if (!freshUser || freshUser.status !== "ACTIVE") {
          ack?.({ ok: false, error: "Account unavailable" });
          return;
        }
        if (ranked && !isRankedUnlocked(freshUser.unrankedGamesPlayed, freshUser.gamesPlayed)) {
          ack?.({
            ok: false,
            error: `Ranked unlocks after ${RANKED_UNLOCK_UNRANKED_GAMES} unranked games (${freshUser.unrankedGamesPlayed}/${RANKED_UNLOCK_UNRANKED_GAMES} completed).`,
          });
          return;
        }
        const activeMatchId = matchManager.getActiveMatchIdForUser(user.id);
        if (activeMatchId) {
          socket.emit("match:found", { matchId: activeMatchId });
          ack?.({ ok: true });
          return;
        }

        const existing = await deps.queueStore.get(user.id);
        const joinedAt = existing && existing.ranked === ranked ? existing.joinedAt : Date.now();
        await deps.queueStore.enqueue({
          userId: freshUser.id,
          username: freshUser.username,
          elo: freshUser.elo,
          averageTimeMs: freshUser.averageTimeMs,
          ranked,
          socketId: socket.id,
          joinedAt,
        });

        const all = await deps.queueStore.getAll();
        const queueSize = all.filter((e) => e.ranked === ranked).length;
        const now = Date.now();
        const highRank = isHighRankMatchmaking(freshUser.elo);
        const status: QueueStatusPayload = {
          inQueue: true,
          ranked,
          waitSeconds: Math.floor((now - joinedAt) / 1000),
          currentWindow: getAllowedEloWindow(joinedAt, now),
          currentTimeWindowMs:
            highRank || freshUser.averageTimeMs === null
              ? null
              : getAllowedTimeWindowMs(joinedAt, now),
          matchingMode: highRank ? "elo_only_high_rank" : "elo_and_time",
          queueSize,
        };
        socket.emit("queue:status", status);
        ack?.({ ok: true });
      } catch (err) {
        ack?.({ ok: false, error: err instanceof Error ? err.message : "Failed to join queue" });
      }
    });

    socket.on("queue:leave", async (ack?: (res: { ok: boolean }) => void) => {
      await deps.queueStore.dequeue(user.id);
      const queueSize = await deps.queueStore.size();
      socket.emit("queue:status", {
        inQueue: false,
        ranked: false,
        waitSeconds: 0,
        currentWindow: 0,
        currentTimeWindowMs: null,
        matchingMode: "elo_and_time",
        queueSize,
      } satisfies QueueStatusPayload);
      ack?.({ ok: true });
    });

    socket.on("match:join", async (payload: unknown, ack?: (res: { ok: boolean; snapshot?: unknown; error?: string }) => void) => {
      const parsed = matchActionSchema.safeParse(payload);
      if (!parsed.success) {
        ack?.({ ok: false, error: "Invalid matchId" });
        return;
      }
      const snapshot = await matchManager.getSnapshot(parsed.data.matchId, user.id);
      if (!snapshot) {
        ack?.({ ok: false, error: "Match not found" });
        return;
      }
      socket.join(`match:${parsed.data.matchId}`);
      socket.emit("match:state", snapshot);
      ack?.({ ok: true, snapshot });
    });

    socket.on("match:camera_ready", async (payload: unknown, ack?: (res: { ok: boolean; error?: string }) => void) => {
      const parsed = matchActionSchema.safeParse(payload);
      if (!parsed.success) {
        ack?.({ ok: false, error: "Invalid payload" });
        return;
      }
      try {
        await matchManager.setCameraReady(parsed.data.matchId, user.id);
        ack?.({ ok: true });
      } catch (err) {
        ack?.({ ok: false, error: err instanceof Error ? err.message : "Camera ready failed" });
      }
    });

    socket.on("match:liveness_result", async (payload: unknown, ack?: (res: { ok: boolean; error?: string }) => void) => {
      const parsed = livenessResultSchema.safeParse(payload);
      if (!parsed.success) {
        ack?.({ ok: false, error: "Invalid liveness payload" });
        return;
      }
      try {
        await matchManager.recordLivenessResult(parsed.data.matchId, user.id, {
          challengeId: parsed.data.challengeId,
          passed: parsed.data.passed,
        });
        ack?.({ ok: true });
      } catch (err) {
        ack?.({ ok: false, error: err instanceof Error ? err.message : "Liveness update failed" });
      }
    });

    socket.on("match:camera_state", async (payload: unknown) => {
      const parsed = cameraStateEventSchema.safeParse(payload);
      if (!parsed.success) return;
      try {
        await matchManager.setCameraActive(parsed.data.matchId, user.id, parsed.data.active);
      } catch {
        // Ignore stale match events after finish.
      }
    });

    socket.on("match:scramble_ready", async (payload: unknown, ack?: (res: { ok: boolean; error?: string }) => void) => {
      const parsed = matchActionSchema.safeParse(payload);
      if (!parsed.success) {
        ack?.({ ok: false, error: "Invalid payload" });
        return;
      }
      try {
        await matchManager.setScrambleReady(parsed.data.matchId, user.id);
        ack?.({ ok: true });
      } catch (err) {
        ack?.({ ok: false, error: err instanceof Error ? err.message : "Scramble ready failed" });
      }
    });

    socket.on("match:submit_scramble_scan", async (payload: unknown, ack?: (res: unknown) => void) => {
      const parsed = scanVerificationPayloadSchema.safeParse(payload);
      if (!parsed.success) {
        ack?.({
          ok: false,
          verifiedState: "REJECTED",
          reason: parsed.error.issues[0]?.message ?? "Invalid scramble scan payload",
        });
        return;
      }
      try {
        const result = await matchManager.submitScrambleScan(user.id, parsed.data);
        ack?.(result);
      } catch (err) {
        ack?.({
          ok: false,
          verifiedState: "REJECTED",
          reason: err instanceof Error ? err.message : "Scramble scan verification failed",
        });
      }
    });

    socket.on("match:submit_solve_scan", async (payload: unknown, ack?: (res: unknown) => void) => {
      const parsed = scanVerificationPayloadSchema.safeParse(payload);
      if (!parsed.success) {
        ack?.({
          ok: false,
          verifiedState: "REJECTED",
          reason: parsed.error.issues[0]?.message ?? "Invalid solve scan payload",
        });
        return;
      }
      try {
        const result = await matchManager.submitSolveScan(user.id, parsed.data);
        ack?.(result);
      } catch (err) {
        ack?.({
          ok: false,
          verifiedState: "REJECTED",
          reason: err instanceof Error ? err.message : "Solved scan verification failed",
        });
      }
    });

    socket.on("match:status", async (payload: unknown) => {
      const parsed = playerStatusUpdateSchema.safeParse(payload);
      if (!parsed.success) return;
      try {
        await matchManager.updateLiveStatus(parsed.data.matchId, user.id, parsed.data.status);
      } catch {
        // Ignore out-of-phase updates.
      }
    });

    socket.on("match:submit_solve", async (payload: unknown, ack?: (res: { ok: boolean; error?: string }) => void) => {
      const parsed = submitSolveSchema.safeParse(payload);
      if (!parsed.success) {
        ack?.({ ok: false, error: parsed.error.issues[0]?.message ?? "Invalid solve payload" });
        return;
      }
      try {
        await matchManager.submitSolve(user.id, parsed.data);
        ack?.({ ok: true });
      } catch (err) {
        ack?.({ ok: false, error: err instanceof Error ? err.message : "Failed to submit solve" });
      }
    });

    socket.on("match:rematch_request", async (payload: unknown, ack?: (res: { ok: boolean; newMatchId?: string | null; error?: string }) => void) => {
      const parsed = matchActionSchema.safeParse(payload);
      if (!parsed.success) {
        ack?.({ ok: false, error: "Invalid payload" });
        return;
      }
      try {
        const res = await matchManager.requestRematch(parsed.data.matchId, user.id);
        ack?.({ ok: true, newMatchId: res.newMatchId });
      } catch (err) {
        ack?.({ ok: false, error: err instanceof Error ? err.message : "Rematch request failed" });
      }
    });

    socket.on("match:disconnect_rematch_agree", async (payload: unknown) => {
      const parsed = matchActionSchema.safeParse(payload);
      if (!parsed.success) return;
      try {
        await matchManager.agreeDisconnectRematch(parsed.data.matchId, user.id);
      } catch {
        // Ignore if match already ended.
      }
    });

    socket.on("disconnect", async () => {
      const sockets = userSockets.get(user.id);
      sockets?.delete(socket.id);
      if (!sockets || sockets.size === 0) {
        userSockets.delete(user.id);
        await deps.queueStore.dequeue(user.id);
        await matchManager.handleDisconnect(user.id);
      }
    });
  });

  return {
    io,
    matchManager,
    async close() {
      clearInterval(matchmakerTimer);
      matchManager.dispose();
      await io.close();
    },
  };
}
