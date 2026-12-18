import crypto from "node:crypto";
import { PrismaClient, Prisma } from "@prisma/client";
import type {
  AdminAuditLogRecord,
  DataStore,
  EloHistoryRecord,
  EvidenceClipRecord,
  MatchRecord,
  ReportRecord,
  SolveRecord,
  UserRecord,
} from "./types.js";
import type { MatchState, UserRole, UserStatus } from "@cubeduel/shared";

export class PrismaDataStore implements DataStore {
  private readonly prisma: PrismaClient;

  constructor(prisma?: PrismaClient) {
    this.prisma = prisma ?? new PrismaClient();
  }

  async createUser(input: {
    email: string;
    username: string;
    passwordHash: string;
    role?: UserRole;
  }): Promise<UserRecord> {
    return this.prisma.user.create({
      data: {
        email: input.email.toLowerCase(),
        username: input.username,
        passwordHash: input.passwordHash,
        role: input.role ?? "USER",
      },
    });
  }

  async findUserByEmail(email: string): Promise<UserRecord | null> {
    return this.prisma.user.findUnique({ where: { email: email.toLowerCase() } });
  }

  async findUserByUsername(username: string): Promise<UserRecord | null> {
    return this.prisma.user.findUnique({ where: { username } });
  }

  async findUserById(id: string): Promise<UserRecord | null> {
    return this.prisma.user.findUnique({ where: { id } });
  }

  async updateUserStatus(id: string, status: UserStatus): Promise<UserRecord> {
    return this.prisma.user.update({ where: { id }, data: { status } });
  }

  async acceptCameraConsent(id: string): Promise<UserRecord> {
    return this.prisma.user.update({
      where: { id },
      data: { cameraConsentAt: new Date() },
    });
  }

  async markUserDualCamVerified(id: string): Promise<UserRecord> {
    return this.prisma.user.update({
      where: { id },
      data: { dualCamVerified: true },
    });
  }

  async incrementUnrankedGames(id: string): Promise<UserRecord> {
    return this.prisma.user.update({
      where: { id },
      data: { unrankedGamesPlayed: { increment: 1 } },
    });
  }

  async updateUserAverageTime(id: string, averageTimeMs: number | null): Promise<UserRecord> {
    return this.prisma.user.update({
      where: { id },
      data: { averageTimeMs },
    });
  }

  async anonymizeAndDeleteUser(id: string): Promise<void> {
    const suffix = crypto.randomBytes(6).toString("hex");
    await this.prisma.user.update({
      where: { id },
      data: {
        email: `deleted_${suffix}@deleted.local`,
        username: `deleted_${suffix}`,
        passwordHash: "DELETED",
        status: "DELETED",
        cameraConsentAt: null,
        dualCamVerified: false,
      },
    });
  }

  async getEloHistory(userId: string): Promise<EloHistoryRecord[]> {
    return this.prisma.eloHistory.findMany({
      where: { userId },
      orderBy: { createdAt: "asc" },
    });
  }

  async createMatch(input: {
    playerAId: string;
    playerBId: string;
    scramble: string;
    state: MatchState;
    ranked?: boolean;
    rematchOfId?: string | null;
  }): Promise<MatchRecord> {
    return this.prisma.match.create({
      data: {
        playerAId: input.playerAId,
        playerBId: input.playerBId,
        scramble: input.scramble,
        state: input.state,
        ranked: input.ranked ?? true,
        rematchOfId: input.rematchOfId ?? null,
      },
    });
  }

  async findMatchById(id: string): Promise<MatchRecord | null> {
    return this.prisma.match.findUnique({ where: { id } });
  }

  async listUserMatches(userId: string, limit = 20): Promise<MatchRecord[]> {
    return this.prisma.match.findMany({
      where: {
        OR: [{ playerAId: userId }, { playerBId: userId }],
      },
      orderBy: { createdAt: "desc" },
      take: limit,
    });
  }

  async updateMatch(
    id: string,
    patch: Partial<
      Pick<
        MatchRecord,
        "state" | "endedAt" | "winnerId" | "eloDeltaA" | "eloDeltaB" | "eloApplied" | "dualCamVerified"
      >
    >
  ): Promise<MatchRecord> {
    return this.prisma.match.update({ where: { id }, data: patch });
  }

  async upsertSolve(input: {
    matchId: string;
    userId: string;
    timeMs: number | null;
    penalty: SolveRecord["penalty"];
    verifiedState: SolveRecord["verifiedState"];
    riskScore?: number;
    verificationMeta: Record<string, unknown>;
  }): Promise<SolveRecord> {
    const row = await this.prisma.solve.upsert({
      where: { matchId_userId: { matchId: input.matchId, userId: input.userId } },
      create: {
        matchId: input.matchId,
        userId: input.userId,
        timeMs: input.timeMs,
        penalty: input.penalty,
        verifiedState: input.verifiedState,
        riskScore: input.riskScore ?? 0,
        verificationMeta: input.verificationMeta as Prisma.InputJsonValue,
      },
      update: {
        timeMs: input.timeMs,
        penalty: input.penalty,
        verifiedState: input.verifiedState,
        ...(input.riskScore !== undefined ? { riskScore: input.riskScore } : {}),
        verificationMeta: input.verificationMeta as Prisma.InputJsonValue,
      },
    });

    return {
      ...row,
      verificationMeta: (row.verificationMeta as Record<string, unknown>) ?? {},
    };
  }

  async listMatchSolves(matchId: string): Promise<SolveRecord[]> {
    const rows = await this.prisma.solve.findMany({ where: { matchId } });
    return rows.map((r) => ({
      ...r,
      verificationMeta: (r.verificationMeta as Record<string, unknown>) ?? {},
    }));
  }

  async listUserVerifiedSolveTimes(userId: string, limit = 25): Promise<number[]> {
    const rows = await this.prisma.solve.findMany({
      where: {
        userId,
        verifiedState: "VERIFIED",
        penalty: { not: "DNF" },
        timeMs: { not: null, gt: 0 },
      },
      orderBy: { createdAt: "desc" },
      take: limit,
      select: { timeMs: true, penalty: true },
    });
    return rows
      .filter((r) => r.timeMs !== null && r.timeMs > 0)
      .map((r) => r.timeMs! + (r.penalty === "PLUS_TWO" ? 2000 : 0));
  }

  async applyMatchEloTransaction(input: {
    matchId: string;
    winnerId: string | null;
    playerAId: string;
    playerBId: string;
    eloDeltaA: number;
    eloDeltaB: number;
    newRdA?: number;
    newRdB?: number;
    newVolatilityA?: number;
    newVolatilityB?: number;
    reason: string;
  }): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      const match = await tx.match.findUnique({ where: { id: input.matchId } });
      if (!match || match.eloApplied) {
        return;
      }

      const [userA, userB] = await Promise.all([
        tx.user.findUniqueOrThrow({ where: { id: input.playerAId } }),
        tx.user.findUniqueOrThrow({ where: { id: input.playerBId } }),
      ]);

      const newEloA = userA.elo + input.eloDeltaA;
      const newEloB = userB.elo + input.eloDeltaB;

      await tx.user.update({
        where: { id: userA.id },
        data: {
          elo: newEloA,
          gamesPlayed: userA.gamesPlayed + 1,
          ...(input.newRdA !== undefined ? { ratingDeviation: input.newRdA } : {}),
          ...(input.newVolatilityA !== undefined
            ? { ratingVolatility: input.newVolatilityA }
            : {}),
        },
      });
      await tx.user.update({
        where: { id: userB.id },
        data: {
          elo: newEloB,
          gamesPlayed: userB.gamesPlayed + 1,
          ...(input.newRdB !== undefined ? { ratingDeviation: input.newRdB } : {}),
          ...(input.newVolatilityB !== undefined
            ? { ratingVolatility: input.newVolatilityB }
            : {}),
        },
      });

      await tx.eloHistory.createMany({
        data: [
          {
            userId: userA.id,
            matchId: input.matchId,
            eloBefore: userA.elo,
            eloAfter: newEloA,
            delta: input.eloDeltaA,
            reason: input.reason,
          },
          {
            userId: userB.id,
            matchId: input.matchId,
            eloBefore: userB.elo,
            eloAfter: newEloB,
            delta: input.eloDeltaB,
            reason: input.reason,
          },
        ],
      });

      await tx.match.update({
        where: { id: input.matchId },
        data: {
          state: "RESULT",
          endedAt: new Date(),
          winnerId: input.winnerId,
          eloDeltaA: input.eloDeltaA,
          eloDeltaB: input.eloDeltaB,
          eloApplied: true,
        },
      });
    });
  }

  async reverseMatchEloTransaction(matchId: string): Promise<boolean> {
    return this.prisma.$transaction(async (tx) => {
      const match = await tx.match.findUnique({ where: { id: matchId } });
      if (!match || !match.eloApplied) {
        return false;
      }

      const deltaA = -(match.eloDeltaA ?? 0);
      const deltaB = -(match.eloDeltaB ?? 0);

      const [userA, userB] = await Promise.all([
        tx.user.findUniqueOrThrow({ where: { id: match.playerAId } }),
        tx.user.findUniqueOrThrow({ where: { id: match.playerBId } }),
      ]);

      const newEloA = userA.elo + deltaA;
      const newEloB = userB.elo + deltaB;

      await tx.user.update({
        where: { id: userA.id },
        data: { elo: newEloA, gamesPlayed: Math.max(0, userA.gamesPlayed - 1) },
      });
      await tx.user.update({
        where: { id: userB.id },
        data: { elo: newEloB, gamesPlayed: Math.max(0, userB.gamesPlayed - 1) },
      });

      await tx.eloHistory.createMany({
        data: [
          {
            userId: userA.id,
            matchId,
            eloBefore: userA.elo,
            eloAfter: newEloA,
            delta: deltaA,
            reason: "ADMIN_REVERSAL",
          },
          {
            userId: userB.id,
            matchId,
            eloBefore: userB.elo,
            eloAfter: newEloB,
            delta: deltaB,
            reason: "ADMIN_REVERSAL",
          },
        ],
      });

      await tx.match.update({
        where: { id: matchId },
        data: {
          eloApplied: false,
          winnerId: null,
        },
      });

      return true;
    });
  }

  async createReport(input: {
    matchId: string;
    reporterId: string;
    reason: string;
  }): Promise<ReportRecord> {
    return this.prisma.report.create({
      data: {
        matchId: input.matchId,
        reporterId: input.reporterId,
        reason: input.reason,
      },
    });
  }

  async findReportById(id: string): Promise<ReportRecord | null> {
    return this.prisma.report.findUnique({ where: { id } });
  }

  async listReports(): Promise<ReportRecord[]> {
    return this.prisma.report.findMany({ orderBy: { createdAt: "desc" } });
  }

  async listUserReports(userId: string): Promise<ReportRecord[]> {
    return this.prisma.report.findMany({
      where: { reporterId: userId },
      orderBy: { createdAt: "desc" },
    });
  }

  async updateReport(
    id: string,
    patch: Partial<Pick<ReportRecord, "status" | "resolution" | "resolvedById" | "resolvedAt">>
  ): Promise<ReportRecord> {
    return this.prisma.report.update({ where: { id }, data: patch });
  }

  async createEvidenceClip(input: {
    matchId: string;
    userId: string;
    storageKey: string;
    mimeType: string;
    sizeBytes: number;
    expiresAt: Date;
  }): Promise<EvidenceClipRecord> {
    return this.prisma.evidenceClip.create({ data: input });
  }

  async findEvidenceClipById(id: string): Promise<EvidenceClipRecord | null> {
    return this.prisma.evidenceClip.findUnique({ where: { id } });
  }

  async listMatchClips(matchId: string): Promise<EvidenceClipRecord[]> {
    return this.prisma.evidenceClip.findMany({
      where: { matchId, deletedAt: null },
      orderBy: { createdAt: "asc" },
    });
  }

  async listUserClips(userId: string): Promise<EvidenceClipRecord[]> {
    return this.prisma.evidenceClip.findMany({
      where: { userId, deletedAt: null },
      orderBy: { createdAt: "asc" },
    });
  }

  async listExpiredClips(now: Date): Promise<EvidenceClipRecord[]> {
    return this.prisma.evidenceClip.findMany({
      where: { deletedAt: null, expiresAt: { lte: now } },
    });
  }

  async markClipDeleted(id: string): Promise<void> {
    await this.prisma.evidenceClip.update({
      where: { id },
      data: { deletedAt: new Date() },
    });
  }

  async createAdminAuditLog(input: {
    adminId: string;
    action: string;
    targetType: string;
    targetId: string;
    details: Record<string, unknown>;
  }): Promise<AdminAuditLogRecord> {
    const row = await this.prisma.adminAuditLog.create({
      data: {
        adminId: input.adminId,
        action: input.action,
        targetType: input.targetType,
        targetId: input.targetId,
        details: input.details as Prisma.InputJsonValue,
      },
    });
    return {
      ...row,
      details: (row.details as Record<string, unknown>) ?? {},
    };
  }

  async listAdminAuditLogs(limit = 50): Promise<AdminAuditLogRecord[]> {
    const rows = await this.prisma.adminAuditLog.findMany({
      orderBy: { createdAt: "desc" },
      take: limit,
    });
    return rows.map((r) => ({
      ...r,
      details: (r.details as Record<string, unknown>) ?? {},
    }));
  }

  async close(): Promise<void> {
    await this.prisma.$disconnect();
  }
}
