import jwt from "jsonwebtoken";
import type { FastifyInstance } from "fastify";
import type { DataStore } from "../../db/types.js";
import { createAuthGuards } from "../auth/guard.js";
import type { LiveKitService } from "../livekit/service.js";
import type { MatchManager } from "./manager.js";

interface DualCamPairPayload {
  kind: "dualcam_pair";
  matchId: string;
  userId: string;
  username: string;
}

export function registerMatchRoutes(
  app: FastifyInstance,
  store: DataStore,
  matchManager: MatchManager,
  liveKit: LiveKitService,
  jwtSecret: string
): void {
  const { requireUser } = createAuthGuards(store, jwtSecret);

  app.get("/api/matches/:matchId", async (request, reply) => {
    const user = await requireUser(request, reply);
    if (!user) return;

    const { matchId } = request.params as { matchId: string };
    const snapshot = await matchManager.getSnapshot(
      matchId,
      user.role === "ADMIN" ? undefined : user.id
    );
    if (!snapshot) {
      return reply.code(404).send({ error: "Match not found" });
    }

    const clips = await store.listMatchClips(matchId);
    return reply.send({
      match: snapshot,
      clips: clips.map((c) => ({
        id: c.id,
        userId: c.userId,
        mimeType: c.mimeType,
        sizeBytes: c.sizeBytes,
        expiresAt: c.expiresAt.toISOString(),
        url: `/api/clips/${c.id}/stream`,
      })),
    });
  });

  app.post("/api/matches/:matchId/livekit-token", async (request, reply) => {
    const user = await requireUser(request, reply);
    if (!user) return;

    const { matchId } = request.params as { matchId: string };
    const match = await store.findMatchById(matchId);
    if (!match || (match.playerAId !== user.id && match.playerBId !== user.id)) {
      return reply.code(403).send({ error: "You are not a participant in this match" });
    }

    const tokenResult = await liveKit.createMatchToken({
      matchId,
      userId: user.id,
      username: user.username,
    });

    return reply.send(tokenResult);
  });

  // Issues a short-lived signed pairing token for a phone QR second camera.
  app.post("/api/matches/:matchId/dualcam-token", async (request, reply) => {
    const user = await requireUser(request, reply);
    if (!user) return;

    const { matchId } = request.params as { matchId: string };
    const match = await store.findMatchById(matchId);
    if (!match || (match.playerAId !== user.id && match.playerBId !== user.id)) {
      return reply.code(403).send({ error: "You are not a participant in this match" });
    }

    const pairToken = jwt.sign(
      {
        kind: "dualcam_pair",
        matchId,
        userId: user.id,
        username: user.username,
      } satisfies DualCamPairPayload,
      jwtSecret,
      { expiresIn: "30m" }
    );

    return reply.send({
      pairToken,
      pairPath: `/dualcam?token=${encodeURIComponent(pairToken)}`,
      expiresInSeconds: 1800,
    });
  });

  // Phone opens the QR URL and exchanges the pairing token for a publish-only LiveKit side-cam token.
  app.post("/api/dualcam/join", async (request, reply) => {
    const body = (request.body ?? {}) as { token?: string };
    if (!body.token || typeof body.token !== "string") {
      return reply.code(400).send({ error: "Missing dual-camera pairing token" });
    }

    try {
      const decoded = jwt.verify(body.token, jwtSecret) as Partial<DualCamPairPayload>;
      if (
        decoded.kind !== "dualcam_pair" ||
        !decoded.matchId ||
        !decoded.userId ||
        !decoded.username
      ) {
        return reply.code(401).send({ error: "Invalid dual-camera pairing token" });
      }

      const lk = await liveKit.createSideCamToken({
        matchId: decoded.matchId,
        userId: decoded.userId,
        username: decoded.username,
      });

      await matchManager.markDualCamConnected(decoded.matchId, decoded.userId);
      return reply.send({
        matchId: decoded.matchId,
        username: decoded.username,
        ...lk,
      });
    } catch {
      return reply.code(401).send({ error: "Dual-camera pairing link expired or invalid" });
    }
  });
}
