import type { FastifyInstance } from "fastify";
import { adminResolveReportSchema, calculateMatchElo } from "@cubeduel/shared";
import type { DataStore } from "../../db/types.js";
import { createAuthGuards } from "../auth/guard.js";

export function registerAdminRoutes(
  app: FastifyInstance,
  store: DataStore,
  jwtSecret: string
): void {
  const { requireAdmin } = createAuthGuards(store, jwtSecret);

  app.get("/api/admin/reports", async (request, reply) => {
    const admin = await requireAdmin(request, reply);
    if (!admin) return;

    const reports = await store.listReports();
    const enriched = await Promise.all(
      reports.map(async (report) => {
        const [match, reporter, solves, clips] = await Promise.all([
          store.findMatchById(report.matchId),
          store.findUserById(report.reporterId),
          store.listMatchSolves(report.matchId),
          store.listMatchClips(report.matchId),
        ]);

        const [playerA, playerB] = match
          ? await Promise.all([
              store.findUserById(match.playerAId),
              store.findUserById(match.playerBId),
            ])
          : [null, null];

        const maxRiskScore = solves.reduce((acc, s) => Math.max(acc, s.riskScore), 0);
        const riskTier = maxRiskScore >= 70 ? "HIGH" : maxRiskScore >= 35 ? "MEDIUM" : "LOW";

        return {
          id: report.id,
          matchId: report.matchId,
          reason: report.reason,
          status: report.status,
          resolution: report.resolution,
          maxRiskScore,
          riskTier,
          createdAt: report.createdAt.toISOString(),
          resolvedAt: report.resolvedAt?.toISOString() ?? null,
          reporter: reporter ? { id: reporter.id, username: reporter.username } : null,
          match: match
            ? {
                id: match.id,
                ranked: match.ranked,
                dualCamVerified: match.dualCamVerified,
                state: match.state,
                scramble: match.scramble,
                winnerId: match.winnerId,
                eloDeltaA: match.eloDeltaA,
                eloDeltaB: match.eloDeltaB,
                eloApplied: match.eloApplied,
                playerA: playerA
                  ? {
                      id: playerA.id,
                      username: playerA.username,
                      elo: playerA.elo,
                      gamesPlayed: playerA.gamesPlayed,
                      status: playerA.status,
                    }
                  : null,
                playerB: playerB
                  ? {
                      id: playerB.id,
                      username: playerB.username,
                      elo: playerB.elo,
                      gamesPlayed: playerB.gamesPlayed,
                      status: playerB.status,
                    }
                  : null,
              }
            : null,
          solves: solves.map((s) => ({
            id: s.id,
            userId: s.userId,
            timeMs: s.timeMs,
            penalty: s.penalty,
            verifiedState: s.verifiedState,
            riskScore: s.riskScore,
            verificationMeta: s.verificationMeta,
          })),
          clips: clips.map((c) => ({
            id: c.id,
            userId: c.userId,
            mimeType: c.mimeType,
            sizeBytes: c.sizeBytes,
            expiresAt: c.expiresAt.toISOString(),
            createdAt: c.createdAt.toISOString(),
            url: `/api/clips/${c.id}/stream`,
          })),
        };
      })
    );

    // Sort open high-risk reports first so moderators triage worst risk immediately.
    enriched.sort((a, b) => {
      if (a.status === "OPEN" && b.status !== "OPEN") return -1;
      if (b.status === "OPEN" && a.status !== "OPEN") return 1;
      if (b.maxRiskScore !== a.maxRiskScore) return b.maxRiskScore - a.maxRiskScore;
      return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
    });

    return reply.send({ reports: enriched });
  });

  app.get("/api/admin/audit-logs", async (request, reply) => {
    const admin = await requireAdmin(request, reply);
    if (!admin) return;

    const logs = await store.listAdminAuditLogs(100);
    const enriched = await Promise.all(
      logs.map(async (log) => {
        const actor = await store.findUserById(log.adminId);
        return {
          id: log.id,
          adminId: log.adminId,
          adminUsername: actor?.username ?? log.adminId,
          action: log.action,
          targetType: log.targetType,
          targetId: log.targetId,
          details: log.details,
          createdAt: log.createdAt.toISOString(),
        };
      })
    );

    return reply.send({ logs: enriched });
  });

  app.post("/api/admin/reports/:reportId/resolve", async (request, reply) => {
    const admin = await requireAdmin(request, reply);
    if (!admin) return;

    const { reportId } = request.params as { reportId: string };
    const parsed = adminResolveReportSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({
        error: parsed.error.issues[0]?.message ?? "Invalid resolution payload",
      });
    }

    const report = await store.findReportById(reportId);
    if (!report) {
      return reply.code(404).send({ error: "Report not found" });
    }

    const match = await store.findMatchById(report.matchId);
    if (!match) {
      return reply.code(404).send({ error: "Associated match not found" });
    }

    let eloReversed = false;
    let eloAppliedNow = false;
    let bannedUserId: string | null = null;

    if (parsed.data.decision === "INVALID") {
      if (parsed.data.reverseElo && match.eloApplied) {
        eloReversed = await store.reverseMatchEloTransaction(match.id);
      }
      await store.updateMatch(match.id, { state: "ABANDONED", endedAt: new Date() });
    } else if (parsed.data.decision === "VALID") {
      if (!match.eloApplied && match.state === "DISPUTE") {
        const [playerA, playerB, solves] = await Promise.all([
          store.findUserById(match.playerAId),
          store.findUserById(match.playerBId),
          store.listMatchSolves(match.id),
        ]);
        const solveA = solves.find((s) => s.userId === match.playerAId);
        const solveB = solves.find((s) => s.userId === match.playerBId);

        if (playerA && playerB && solveA && solveB) {
          await Promise.all([
            store.upsertSolve({
              matchId: match.id,
              userId: solveA.userId,
              timeMs: solveA.timeMs,
              penalty: solveA.penalty,
              verifiedState: "VERIFIED",
              riskScore: solveA.riskScore,
              verificationMeta: { ...solveA.verificationMeta, adminApprovedBy: admin.id },
            }),
            store.upsertSolve({
              matchId: match.id,
              userId: solveB.userId,
              timeMs: solveB.timeMs,
              penalty: solveB.penalty,
              verifiedState: "VERIFIED",
              riskScore: solveB.riskScore,
              verificationMeta: { ...solveB.verificationMeta, adminApprovedBy: admin.id },
            }),
          ]);

          if (match.ranked) {
            const eloRes = calculateMatchElo(
              { id: playerA.id, elo: playerA.elo, gamesPlayed: playerA.gamesPlayed },
              { id: playerB.id, elo: playerB.elo, gamesPlayed: playerB.gamesPlayed },
              { timeMs: solveA.timeMs, penalty: solveA.penalty, verifiedState: "VERIFIED" },
              { timeMs: solveB.timeMs, penalty: solveB.penalty, verifiedState: "VERIFIED" }
            );
            if (eloRes.applied) {
              await store.applyMatchEloTransaction({
                matchId: match.id,
                winnerId: eloRes.winnerId,
                playerAId: playerA.id,
                playerBId: playerB.id,
                eloDeltaA: eloRes.eloDeltaA,
                eloDeltaB: eloRes.eloDeltaB,
                reason: "MATCH_RESULT",
              });
              eloAppliedNow = true;
            }
          } else {
            await store.updateMatch(match.id, { state: "RESULT", endedAt: new Date() });
          }
        }
      }
    }

    if (parsed.data.banUserId) {
      const targetUser = await store.findUserById(parsed.data.banUserId);
      if (targetUser && targetUser.role !== "ADMIN") {
        await store.updateUserStatus(targetUser.id, "BANNED");
        bannedUserId = targetUser.id;
      }
    }

    const nextStatus =
      parsed.data.decision === "VALID"
        ? "RESOLVED_VALID"
        : parsed.data.decision === "INVALID"
          ? "RESOLVED_INVALID"
          : "DISMISSED";

    const updated = await store.updateReport(reportId, {
      status: nextStatus,
      resolution: parsed.data.resolution,
      resolvedById: admin.id,
      resolvedAt: new Date(),
    });

    await store.createAdminAuditLog({
      adminId: admin.id,
      action: `RESOLVE_${parsed.data.decision}`,
      targetType: "REPORT",
      targetId: reportId,
      details: {
        matchId: match.id,
        resolution: parsed.data.resolution,
        eloReversed,
        eloAppliedNow,
        bannedUserId,
      },
    });

    return reply.send({
      report: {
        id: updated.id,
        status: updated.status,
        resolution: updated.resolution,
        resolvedAt: updated.resolvedAt?.toISOString() ?? null,
      },
      eloReversed,
      eloAppliedNow,
      bannedUserId,
    });
  });

  app.post("/api/admin/users/:userId/ban", async (request, reply) => {
    const admin = await requireAdmin(request, reply);
    if (!admin) return;

    const { userId } = request.params as { userId: string };
    const target = await store.findUserById(userId);
    if (!target) {
      return reply.code(404).send({ error: "User not found" });
    }
    if (target.role === "ADMIN") {
      return reply.code(400).send({ error: "Cannot ban an admin account" });
    }

    const updated = await store.updateUserStatus(userId, "BANNED");
    await store.createAdminAuditLog({
      adminId: admin.id,
      action: "BAN_USER",
      targetType: "USER",
      targetId: userId,
      details: { username: target.username },
    });
    return reply.send({ user: { id: updated.id, username: updated.username, status: updated.status } });
  });

  app.post("/api/admin/users/:userId/unban", async (request, reply) => {
    const admin = await requireAdmin(request, reply);
    if (!admin) return;

    const { userId } = request.params as { userId: string };
    const target = await store.findUserById(userId);
    if (!target) {
      return reply.code(404).send({ error: "User not found" });
    }

    const updated = await store.updateUserStatus(userId, "ACTIVE");
    await store.createAdminAuditLog({
      adminId: admin.id,
      action: "UNBAN_USER",
      targetType: "USER",
      targetId: userId,
      details: { username: target.username },
    });
    return reply.send({ user: { id: updated.id, username: updated.username, status: updated.status } });
  });
}
