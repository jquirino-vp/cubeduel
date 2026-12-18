import type { FastifyInstance } from "fastify";
import type { DataStore } from "../../db/types.js";
import { SESSION_COOKIE_NAME } from "../auth/jwt.js";
import { createAuthGuards, toPublicUser } from "../auth/guard.js";
import type { ClipStorage } from "../clips/storage.js";

export function registerUserRoutes(
  app: FastifyInstance,
  store: DataStore,
  jwtSecret: string,
  clipStorage?: ClipStorage
): void {
  const { requireUser } = createAuthGuards(store, jwtSecret);

  app.get("/api/users/me/profile", async (request, reply) => {
    const user = await requireUser(request, reply);
    if (!user) return;

    const [eloHistory, recentMatches] = await Promise.all([
      store.getEloHistory(user.id),
      store.listUserMatches(user.id, 20),
    ]);

    const enrichedMatches = await Promise.all(
      recentMatches.map(async (match) => {
        const opponentId = match.playerAId === user.id ? match.playerBId : match.playerAId;
        const [opponent, solves] = await Promise.all([
          store.findUserById(opponentId),
          store.listMatchSolves(match.id),
        ]);
        const mySolve = solves.find((s) => s.userId === user.id) ?? null;
        const oppSolve = solves.find((s) => s.userId === opponentId) ?? null;
        const myDelta = match.playerAId === user.id ? match.eloDeltaA : match.eloDeltaB;

        return {
          id: match.id,
          ranked: match.ranked,
          dualCamVerified: match.dualCamVerified,
          state: match.state,
          scramble: match.scramble,
          startedAt: match.startedAt.toISOString(),
          endedAt: match.endedAt?.toISOString() ?? null,
          winnerId: match.winnerId,
          eloApplied: match.eloApplied,
          eloDelta: myDelta,
          opponent: opponent
            ? {
                id: opponent.id,
                username: opponent.username,
                elo: opponent.elo,
                gamesPlayed: opponent.gamesPlayed,
                unrankedGamesPlayed: opponent.unrankedGamesPlayed,
              }
            : { id: opponentId, username: "Unknown", elo: 1200, gamesPlayed: 0, unrankedGamesPlayed: 0 },
          mySolve: mySolve
            ? {
                timeMs: mySolve.timeMs,
                penalty: mySolve.penalty,
                verifiedState: mySolve.verifiedState,
                riskScore: mySolve.riskScore,
              }
            : null,
          opponentSolve: oppSolve
            ? {
                timeMs: oppSolve.timeMs,
                penalty: oppSolve.penalty,
                verifiedState: oppSolve.verifiedState,
                riskScore: oppSolve.riskScore,
              }
            : null,
        };
      })
    );

    return reply.send({
      user: toPublicUser(user),
      eloHistory: eloHistory.map((h) => ({
        id: h.id,
        matchId: h.matchId,
        eloBefore: h.eloBefore,
        eloAfter: h.eloAfter,
        delta: h.delta,
        reason: h.reason,
        createdAt: h.createdAt.toISOString(),
      })),
      recentMatches: enrichedMatches,
    });
  });

  // Explicit first-match camera recording consent endpoint.
  app.post("/api/users/me/consent", async (request, reply) => {
    const user = await requireUser(request, reply);
    if (!user) return;
    const updated = await store.acceptCameraConsent(user.id);
    return reply.send({ user: toPublicUser(updated) });
  });

  // GDPR / privacy data export endpoint.
  app.get("/api/users/me/export", async (request, reply) => {
    const user = await requireUser(request, reply);
    if (!user) return;

    const [eloHistory, matches, reports, clips] = await Promise.all([
      store.getEloHistory(user.id),
      store.listUserMatches(user.id, 500),
      store.listUserReports(user.id),
      store.listUserClips(user.id),
    ]);

    const solvesByMatch = await Promise.all(
      matches.map(async (m) => ({
        matchId: m.id,
        ranked: m.ranked,
        state: m.state,
        startedAt: m.startedAt.toISOString(),
        solves: (await store.listMatchSolves(m.id)).filter((s) => s.userId === user.id),
      }))
    );

    return reply.send({
      exportedAt: new Date().toISOString(),
      account: {
        id: user.id,
        email: user.email,
        username: user.username,
        elo: user.elo,
        gamesPlayed: user.gamesPlayed,
        unrankedGamesPlayed: user.unrankedGamesPlayed,
        averageTimeMs: user.averageTimeMs,
        cameraConsentAt: user.cameraConsentAt?.toISOString() ?? null,
        dualCamVerified: user.dualCamVerified,
        createdAt: user.createdAt.toISOString(),
      },
      eloHistory,
      matches: solvesByMatch,
      reportsFiled: reports,
      evidenceClips: clips.map((c) => ({
        id: c.id,
        matchId: c.matchId,
        mimeType: c.mimeType,
        sizeBytes: c.sizeBytes,
        expiresAt: c.expiresAt.toISOString(),
      })),
    });
  });

  // Account deletion: purges user clips, anonymizes PII, clears session cookie.
  app.delete("/api/users/me", async (request, reply) => {
    const user = await requireUser(request, reply);
    if (!user) return;

    const userClips = await store.listUserClips(user.id);
    for (const clip of userClips) {
      try {
        await clipStorage?.deleteClip(clip.storageKey);
      } catch {
        // Ignore already-missing blobs.
      }
      await store.markClipDeleted(clip.id);
    }

    await store.anonymizeAndDeleteUser(user.id);
    reply.clearCookie(SESSION_COOKIE_NAME, { path: "/" });
    return reply.send({ ok: true, deleted: true });
  });
}
