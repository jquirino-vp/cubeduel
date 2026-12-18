import crypto from "node:crypto";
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

function nextId(prefix: string): string {
  return `${prefix}_${crypto.randomBytes(8).toString("hex")}`;
}

// Used by automated integration tests and optional local runs without Postgres.
export class InMemoryDataStore implements DataStore {
  private readonly users = new Map<string, UserRecord>();
  private readonly matches = new Map<string, MatchRecord>();
  private readonly solves = new Map<string, SolveRecord>();
  private readonly reports = new Map<string, ReportRecord>();
  private readonly clips = new Map<string, EvidenceClipRecord>();
  private readonly eloHistory: EloHistoryRecord[] = [];
  private readonly auditLogs: AdminAuditLogRecord[] = [];

  async createUser(input: {
    email: string;
    username: string;
    passwordHash: string;
    role?: UserRole;
  }): Promise<UserRecord> {
    const email = input.email.toLowerCase();
    for (const u of this.users.values()) {
      if (u.email === email || u.username.toLowerCase() === input.username.toLowerCase()) {
        throw new Error("Unique constraint failed");
      }
    }
    const user: UserRecord = {
      id: nextId("usr"),
      email,
      username: input.username,
      passwordHash: input.passwordHash,
      role: input.role ?? "USER",
      elo: 1200,
      gamesPlayed: 0,
      unrankedGamesPlayed: 0,
      averageTimeMs: null,
      ratingDeviation: 350,
      ratingVolatility: 0.06,
      cameraConsentAt: null,
      dualCamVerified: false,
      status: "ACTIVE",
      createdAt: new Date(),
    };
    this.users.set(user.id, user);
    return { ...user };
  }

  async findUserByEmail(email: string): Promise<UserRecord | null> {
    const lower = email.toLowerCase();
    for (const u of this.users.values()) {
      if (u.email === lower) return { ...u };
    }
    return null;
  }

  async findUserByUsername(username: string): Promise<UserRecord | null> {
    const lower = username.toLowerCase();
    for (const u of this.users.values()) {
      if (u.username.toLowerCase() === lower) return { ...u };
    }
    return null;
  }

  async findUserById(id: string): Promise<UserRecord | null> {
    const user = this.users.get(id);
    return user ? { ...user } : null;
  }

  async updateUserStatus(id: string, status: UserStatus): Promise<UserRecord> {
    const user = this.users.get(id);
    if (!user) throw new Error("User not found");
    user.status = status;
    return { ...user };
  }

  async acceptCameraConsent(id: string): Promise<UserRecord> {
    const user = this.users.get(id);
    if (!user) throw new Error("User not found");
    user.cameraConsentAt = new Date();
    return { ...user };
  }

  async markUserDualCamVerified(id: string): Promise<UserRecord> {
    const user = this.users.get(id);
    if (!user) throw new Error("User not found");
    user.dualCamVerified = true;
    return { ...user };
  }

  async incrementUnrankedGames(id: string): Promise<UserRecord> {
    const user = this.users.get(id);
    if (!user) throw new Error("User not found");
    user.unrankedGamesPlayed += 1;
    return { ...user };
  }

  async updateUserAverageTime(id: string, averageTimeMs: number | null): Promise<UserRecord> {
    const user = this.users.get(id);
    if (!user) throw new Error("User not found");
    user.averageTimeMs = averageTimeMs;
    return { ...user };
  }

  async anonymizeAndDeleteUser(id: string): Promise<void> {
    const user = this.users.get(id);
    if (!user) return;
    const suffix = crypto.randomBytes(6).toString("hex");
    user.email = `deleted_${suffix}@deleted.local`;
    user.username = `deleted_${suffix}`;
    user.passwordHash = "DELETED";
    user.status = "DELETED";
    user.cameraConsentAt = null;
    user.dualCamVerified = false;
  }

  async getEloHistory(userId: string): Promise<EloHistoryRecord[]> {
    return this.eloHistory
      .filter((entry) => entry.userId === userId)
      .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
  }

  async createMatch(input: {
    playerAId: string;
    playerBId: string;
    scramble: string;
    state: MatchState;
    ranked?: boolean;
    rematchOfId?: string | null;
  }): Promise<MatchRecord> {
    const match: MatchRecord = {
      id: nextId("mat"),
      playerAId: input.playerAId,
      playerBId: input.playerBId,
      scramble: input.scramble,
      state: input.state,
      startedAt: new Date(),
      endedAt: null,
      winnerId: null,
      eloDeltaA: null,
      eloDeltaB: null,
      eloApplied: false,
      ranked: input.ranked ?? true,
      dualCamVerified: false,
      rematchOfId: input.rematchOfId ?? null,
      createdAt: new Date(),
    };
    this.matches.set(match.id, match);
    return { ...match };
  }

  async findMatchById(id: string): Promise<MatchRecord | null> {
    const match = this.matches.get(id);
    return match ? { ...match } : null;
  }

  async listUserMatches(userId: string, limit = 20): Promise<MatchRecord[]> {
    return [...this.matches.values()]
      .filter((m) => m.playerAId === userId || m.playerBId === userId)
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
      .slice(0, limit)
      .map((m) => ({ ...m }));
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
    const match = this.matches.get(id);
    if (!match) throw new Error("Match not found");
    Object.assign(match, patch);
    return { ...match };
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
    const key = `${input.matchId}:${input.userId}`;
    const existing = this.solves.get(key);
    const solve: SolveRecord = {
      id: existing?.id ?? nextId("slv"),
      matchId: input.matchId,
      userId: input.userId,
      timeMs: input.timeMs,
      penalty: input.penalty,
      verifiedState: input.verifiedState,
      riskScore: input.riskScore ?? existing?.riskScore ?? 0,
      verificationMeta: input.verificationMeta,
      createdAt: existing?.createdAt ?? new Date(),
    };
    this.solves.set(key, solve);
    return { ...solve };
  }

  async listMatchSolves(matchId: string): Promise<SolveRecord[]> {
    return [...this.solves.values()]
      .filter((s) => s.matchId === matchId)
      .map((s) => ({ ...s }));
  }

  async listUserVerifiedSolveTimes(userId: string, limit = 25): Promise<number[]> {
    return [...this.solves.values()]
      .filter(
        (s) =>
          s.userId === userId &&
          s.verifiedState === "VERIFIED" &&
          s.penalty !== "DNF" &&
          s.timeMs !== null &&
          s.timeMs > 0
      )
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
      .slice(0, limit)
      .map((s) => s.timeMs! + (s.penalty === "PLUS_TWO" ? 2000 : 0));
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
    const match = this.matches.get(input.matchId);
    if (!match || match.eloApplied) return;

    const userA = this.users.get(input.playerAId);
    const userB = this.users.get(input.playerBId);
    if (!userA || !userB) throw new Error("Match player missing");

    const eloBeforeA = userA.elo;
    const eloBeforeB = userB.elo;
    userA.elo += input.eloDeltaA;
    userA.gamesPlayed += 1;
    if (input.newRdA !== undefined) userA.ratingDeviation = input.newRdA;
    if (input.newVolatilityA !== undefined) userA.ratingVolatility = input.newVolatilityA;

    userB.elo += input.eloDeltaB;
    userB.gamesPlayed += 1;
    if (input.newRdB !== undefined) userB.ratingDeviation = input.newRdB;
    if (input.newVolatilityB !== undefined) userB.ratingVolatility = input.newVolatilityB;

    this.eloHistory.push(
      {
        id: nextId("elo"),
        userId: userA.id,
        matchId: input.matchId,
        eloBefore: eloBeforeA,
        eloAfter: userA.elo,
        delta: input.eloDeltaA,
        reason: input.reason,
        createdAt: new Date(),
      },
      {
        id: nextId("elo"),
        userId: userB.id,
        matchId: input.matchId,
        eloBefore: eloBeforeB,
        eloAfter: userB.elo,
        delta: input.eloDeltaB,
        reason: input.reason,
        createdAt: new Date(),
      }
    );

    match.state = "RESULT";
    match.endedAt = new Date();
    match.winnerId = input.winnerId;
    match.eloDeltaA = input.eloDeltaA;
    match.eloDeltaB = input.eloDeltaB;
    match.eloApplied = true;
  }

  async reverseMatchEloTransaction(matchId: string): Promise<boolean> {
    const match = this.matches.get(matchId);
    if (!match || !match.eloApplied) return false;

    const userA = this.users.get(match.playerAId);
    const userB = this.users.get(match.playerBId);
    if (!userA || !userB) return false;

    const deltaA = -(match.eloDeltaA ?? 0);
    const deltaB = -(match.eloDeltaB ?? 0);
    const beforeA = userA.elo;
    const beforeB = userB.elo;

    userA.elo += deltaA;
    userA.gamesPlayed = Math.max(0, userA.gamesPlayed - 1);
    userB.elo += deltaB;
    userB.gamesPlayed = Math.max(0, userB.gamesPlayed - 1);

    this.eloHistory.push(
      {
        id: nextId("elo"),
        userId: userA.id,
        matchId,
        eloBefore: beforeA,
        eloAfter: userA.elo,
        delta: deltaA,
        reason: "ADMIN_REVERSAL",
        createdAt: new Date(),
      },
      {
        id: nextId("elo"),
        userId: userB.id,
        matchId,
        eloBefore: beforeB,
        eloAfter: userB.elo,
        delta: deltaB,
        reason: "ADMIN_REVERSAL",
        createdAt: new Date(),
      }
    );

    match.eloApplied = false;
    match.winnerId = null;
    return true;
  }

  async createReport(input: {
    matchId: string;
    reporterId: string;
    reason: string;
  }): Promise<ReportRecord> {
    const report: ReportRecord = {
      id: nextId("rep"),
      matchId: input.matchId,
      reporterId: input.reporterId,
      reason: input.reason,
      status: "OPEN",
      resolution: null,
      resolvedById: null,
      resolvedAt: null,
      createdAt: new Date(),
    };
    this.reports.set(report.id, report);
    return { ...report };
  }

  async findReportById(id: string): Promise<ReportRecord | null> {
    const report = this.reports.get(id);
    return report ? { ...report } : null;
  }

  async listReports(): Promise<ReportRecord[]> {
    return [...this.reports.values()]
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
      .map((r) => ({ ...r }));
  }

  async listUserReports(userId: string): Promise<ReportRecord[]> {
    return [...this.reports.values()]
      .filter((r) => r.reporterId === userId)
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
      .map((r) => ({ ...r }));
  }

  async updateReport(
    id: string,
    patch: Partial<Pick<ReportRecord, "status" | "resolution" | "resolvedById" | "resolvedAt">>
  ): Promise<ReportRecord> {
    const report = this.reports.get(id);
    if (!report) throw new Error("Report not found");
    Object.assign(report, patch);
    return { ...report };
  }

  async createEvidenceClip(input: {
    matchId: string;
    userId: string;
    storageKey: string;
    mimeType: string;
    sizeBytes: number;
    expiresAt: Date;
  }): Promise<EvidenceClipRecord> {
    const clip: EvidenceClipRecord = {
      id: nextId("clp"),
      matchId: input.matchId,
      userId: input.userId,
      storageKey: input.storageKey,
      mimeType: input.mimeType,
      sizeBytes: input.sizeBytes,
      expiresAt: input.expiresAt,
      deletedAt: null,
      createdAt: new Date(),
    };
    this.clips.set(clip.id, clip);
    return { ...clip };
  }

  async findEvidenceClipById(id: string): Promise<EvidenceClipRecord | null> {
    const clip = this.clips.get(id);
    return clip ? { ...clip } : null;
  }

  async listMatchClips(matchId: string): Promise<EvidenceClipRecord[]> {
    return [...this.clips.values()]
      .filter((c) => c.matchId === matchId && c.deletedAt === null)
      .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())
      .map((c) => ({ ...c }));
  }

  async listUserClips(userId: string): Promise<EvidenceClipRecord[]> {
    return [...this.clips.values()]
      .filter((c) => c.userId === userId && c.deletedAt === null)
      .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())
      .map((c) => ({ ...c }));
  }

  async listExpiredClips(now: Date): Promise<EvidenceClipRecord[]> {
    return [...this.clips.values()]
      .filter((c) => c.deletedAt === null && c.expiresAt.getTime() <= now.getTime())
      .map((c) => ({ ...c }));
  }

  async markClipDeleted(id: string): Promise<void> {
    const clip = this.clips.get(id);
    if (clip) clip.deletedAt = new Date();
  }

  async createAdminAuditLog(input: {
    adminId: string;
    action: string;
    targetType: string;
    targetId: string;
    details: Record<string, unknown>;
  }): Promise<AdminAuditLogRecord> {
    const log: AdminAuditLogRecord = {
      id: nextId("aud"),
      adminId: input.adminId,
      action: input.action,
      targetType: input.targetType,
      targetId: input.targetId,
      details: input.details,
      createdAt: new Date(),
    };
    this.auditLogs.push(log);
    return { ...log };
  }

  async listAdminAuditLogs(limit = 50): Promise<AdminAuditLogRecord[]> {
    return [...this.auditLogs]
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
      .slice(0, limit)
      .map((l) => ({ ...l }));
  }

  async close(): Promise<void> {}
}
