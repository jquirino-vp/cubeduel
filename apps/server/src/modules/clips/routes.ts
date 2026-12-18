import crypto from "node:crypto";
import type { FastifyInstance } from "fastify";
import type { AppEnv } from "../../config/env.js";
import type { DataStore } from "../../db/types.js";
import { createAuthGuards } from "../auth/guard.js";
import type { ClipStorage } from "./storage.js";

export function registerClipRoutes(
  app: FastifyInstance,
  store: DataStore,
  storage: ClipStorage,
  env: AppEnv
): void {
  const { requireUser } = createAuthGuards(store, env.JWT_SECRET);
  const maxBytes = env.MAX_CLIP_SIZE_MB * 1024 * 1024;

  // Accepts raw binary or multipart chunks for a player's solve clip.
  app.post("/api/clips/:matchId/chunk", async (request, reply) => {
    const user = await requireUser(request, reply);
    if (!user) return;

    const { matchId } = request.params as { matchId: string };
    const match = await store.findMatchById(matchId);
    if (!match || (match.playerAId !== user.id && match.playerBId !== user.id)) {
      return reply.code(403).send({ error: "Not authorized for this match" });
    }

    const file = await request.file();
    if (!file) {
      return reply.code(400).send({ error: "Missing clip chunk file" });
    }

    const chunkBuffer = await file.toBuffer();
    const uploadKey = `${matchId}_${user.id}`;
    const totalSize = await storage.appendChunk(uploadKey, chunkBuffer);
    if (totalSize > maxBytes) {
      return reply.code(413).send({ error: `Clip exceeds ${env.MAX_CLIP_SIZE_MB}MB limit` });
    }

    return reply.send({ ok: true, sizeBytes: totalSize });
  });

  app.post("/api/clips/:matchId/complete", async (request, reply) => {
    const user = await requireUser(request, reply);
    if (!user) return;

    const { matchId } = request.params as { matchId: string };
    const match = await store.findMatchById(matchId);
    if (!match || (match.playerAId !== user.id && match.playerBId !== user.id)) {
      return reply.code(403).send({ error: "Not authorized for this match" });
    }

    const body = (request.body ?? {}) as { mimeType?: string };
    const mimeType =
      typeof body.mimeType === "string" && body.mimeType.startsWith("video/")
        ? body.mimeType
        : "video/webm";

    const uploadKey = `${matchId}_${user.id}`;
    const ext = mimeType.includes("mp4") ? "mp4" : "webm";
    const finalKey = `clips/${matchId}/${user.id}_${crypto.randomBytes(4).toString("hex")}.${ext}`;

    try {
      const { sizeBytes } = await storage.finalizeUpload(uploadKey, finalKey, mimeType);
      const expiresAt = new Date(Date.now() + env.CLIP_RETENTION_DAYS * 24 * 60 * 60 * 1000);
      const clip = await store.createEvidenceClip({
        matchId,
        userId: user.id,
        storageKey: finalKey,
        mimeType,
        sizeBytes,
        expiresAt,
      });

      return reply.code(201).send({
        clip: {
          id: clip.id,
          matchId: clip.matchId,
          userId: clip.userId,
          mimeType: clip.mimeType,
          sizeBytes: clip.sizeBytes,
          expiresAt: clip.expiresAt.toISOString(),
        },
      });
    } catch {
      return reply.code(400).send({ error: "No uploaded chunks found for this match" });
    }
  });

  app.get("/api/clips/:clipId/stream", async (request, reply) => {
    const user = await requireUser(request, reply);
    if (!user) return;

    const { clipId } = request.params as { clipId: string };
    const clip = await store.findEvidenceClipById(clipId);
    if (!clip || clip.deletedAt !== null) {
      return reply.code(404).send({ error: "Clip not found" });
    }

    const match = await store.findMatchById(clip.matchId);
    const isParticipant =
      match !== null && (match.playerAId === user.id || match.playerBId === user.id);
    if (!isParticipant && user.role !== "ADMIN") {
      return reply.code(403).send({ error: "Forbidden" });
    }

    try {
      const { stream, sizeBytes } = await storage.openReadStream(clip.storageKey);
      reply.header("Content-Type", clip.mimeType);
      if (sizeBytes !== undefined) {
        reply.header("Content-Length", String(sizeBytes));
      }
      return reply.send(stream);
    } catch {
      return reply.code(404).send({ error: "Clip file unavailable" });
    }
  });
}
