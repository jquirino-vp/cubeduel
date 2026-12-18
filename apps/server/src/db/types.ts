import type {
  MatchState,
  ReportStatus,
  SolvePenalty,
  UserRole,
  UserStatus,
  VerificationState,
} from "@cubeduel/shared";

export interface UserRecord {
  id: string;
  email: string;
  passwordHash: string;
  username: string;
  role: UserRole;
  elo: number;
  gamesPlayed: number;
  unrankedGamesPlayed: number;
  averageTimeMs: number | null;
  ratingDeviation: number;
  ratingVolatility: number;
  cameraConsentAt: Date | null;
  dualCamVerified: boolean;
  status: UserStatus;
  createdAt: Date;
}

export interface MatchRecord {
  id: string;
  playerAId: string;
  playerBId: string;
  scramble: string;
  state: MatchState;
  startedAt: Date;
  endedAt: Date | null;
  winnerId: string | null;
  eloDeltaA: number | null;
  eloDeltaB: number | null;
  eloApplied: boolean;
  ranked: boolean;
  dualCamVerified: boolean;
  rematchOfId: string | null;
  createdAt: Date;
}

export interface SolveRecord {
  id: string;
  matchId: string;
  userId: string;
  timeMs: number | null;
  penalty: SolvePenalty;
  verifiedState: VerificationState;
  riskScore: number;
  verificationMeta: Record<string, unknown>;
  createdAt: Date;
}

export interface ReportRecord {
  id: string;
  matchId: string;
  reporterId: string;
  reason: string;
  status: ReportStatus;
  resolution: string | null;
  resolvedById: string | null;
  resolvedAt: Date | null;
  createdAt: Date;
}

export interface EvidenceClipRecord {
  id: string;
  matchId: string;
  userId: string;
  storageKey: string;
  mimeType: string;
  sizeBytes: number;
  expiresAt: Date;
  deletedAt: Date | null;
  createdAt: Date;
}

export interface EloHistoryRecord {
  id: string;
  userId: string;
  matchId: string | null;
  eloBefore: number;
  eloAfter: number;
  delta: number;
  reason: string;
  createdAt: Date;
}

export interface AdminAuditLogRecord {
  id: string;
  adminId: string;
  action: string;
  targetType: string;
  targetId: string;
  details: Record<string, unknown>;
  createdAt: Date;
}

export interface DataStore {
  createUser(input: {
    email: string;
    username: string;
    passwordHash: string;
    role?: UserRole;
  }): Promise<UserRecord>;
  findUserByEmail(email: string): Promise<UserRecord | null>;
  findUserByUsername(username: string): Promise<UserRecord | null>;
  findUserById(id: string): Promise<UserRecord | null>;
  updateUserStatus(id: string, status: UserStatus): Promise<UserRecord>;
  acceptCameraConsent(id: string): Promise<UserRecord>;
  markUserDualCamVerified(id: string): Promise<UserRecord>;
  incrementUnrankedGames(id: string): Promise<UserRecord>;
  updateUserAverageTime(id: string, averageTimeMs: number | null): Promise<UserRecord>;
  anonymizeAndDeleteUser(id: string): Promise<void>;
  getEloHistory(userId: string): Promise<EloHistoryRecord[]>;

  createMatch(input: {
    playerAId: string;
    playerBId: string;
    scramble: string;
    state: MatchState;
    ranked?: boolean;
    rematchOfId?: string | null;
  }): Promise<MatchRecord>;
  findMatchById(id: string): Promise<MatchRecord | null>;
  listUserMatches(userId: string, limit?: number): Promise<MatchRecord[]>;
  updateMatch(
    id: string,
    patch: Partial<
      Pick<
        MatchRecord,
        "state" | "endedAt" | "winnerId" | "eloDeltaA" | "eloDeltaB" | "eloApplied" | "dualCamVerified"
      >
    >
  ): Promise<MatchRecord>;

  upsertSolve(input: {
    matchId: string;
    userId: string;
    timeMs: number | null;
    penalty: SolvePenalty;
    verifiedState: VerificationState;
    riskScore?: number;
    verificationMeta: Record<string, unknown>;
  }): Promise<SolveRecord>;
  listMatchSolves(matchId: string): Promise<SolveRecord[]>;
  listUserVerifiedSolveTimes(userId: string, limit?: number): Promise<number[]>;

  applyMatchEloTransaction(input: {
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
  }): Promise<void>;
  reverseMatchEloTransaction(matchId: string): Promise<boolean>;

  createReport(input: {
    matchId: string;
    reporterId: string;
    reason: string;
  }): Promise<ReportRecord>;
  findReportById(id: string): Promise<ReportRecord | null>;
  listReports(): Promise<ReportRecord[]>;
  listUserReports(userId: string): Promise<ReportRecord[]>;
  updateReport(
    id: string,
    patch: Partial<Pick<ReportRecord, "status" | "resolution" | "resolvedById" | "resolvedAt">>
  ): Promise<ReportRecord>;

  createEvidenceClip(input: {
    matchId: string;
    userId: string;
    storageKey: string;
    mimeType: string;
    sizeBytes: number;
    expiresAt: Date;
  }): Promise<EvidenceClipRecord>;
  findEvidenceClipById(id: string): Promise<EvidenceClipRecord | null>;
  listMatchClips(matchId: string): Promise<EvidenceClipRecord[]>;
  listUserClips(userId: string): Promise<EvidenceClipRecord[]>;
  listExpiredClips(now: Date): Promise<EvidenceClipRecord[]>;
  markClipDeleted(id: string): Promise<void>;

  createAdminAuditLog(input: {
    adminId: string;
    action: string;
    targetType: string;
    targetId: string;
    details: Record<string, unknown>;
  }): Promise<AdminAuditLogRecord>;
  listAdminAuditLogs(limit?: number): Promise<AdminAuditLogRecord[]>;

  close(): Promise<void>;
}
