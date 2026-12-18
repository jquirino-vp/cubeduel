export type UserStatus = "ACTIVE" | "BANNED" | "DELETED";
export type UserRole = "USER" | "ADMIN";

export const MATCH_STATES = [
  "LOBBY",
  "MATCHED",
  "CAMERA_CHECK",
  "SCRAMBLE_ISSUED",
  "SCRAMBLE_VERIFY",
  "INSPECTION",
  "SOLVING",
  "STOPPED",
  "SOLVE_VERIFY",
  "RESULT",
  "DISPUTE",
  "ABANDONED",
] as const;

export type MatchState = (typeof MATCH_STATES)[number];

export type SolvePenalty = "NONE" | "PLUS_TWO" | "DNF";
export type VerificationState = "PENDING" | "VERIFIED" | "REJECTED" | "DISPUTED";
export type ReportStatus = "OPEN" | "RESOLVED_VALID" | "RESOLVED_INVALID" | "DISMISSED";

export type OpponentLiveStatus =
  | "waiting"
  | "camera_check"
  | "scrambling"
  | "ready"
  | "inspecting"
  | "solving"
  | "finished"
  | "disconnected";

export interface PublicUser {
  id: string;
  username: string;
  elo: number;
  gamesPlayed: number;
  unrankedGamesPlayed: number;
  averageTimeMs: number | null;
  ratingDeviation?: number;
  ratingVolatility?: number;
  dualCamVerified: boolean;
  cameraConsentAt: string | null;
  role: UserRole;
  status: UserStatus;
  createdAt: string;
}

export interface SolveSummary {
  userId: string;
  timeMs: number | null;
  penalty: SolvePenalty;
  effectiveTimeMs: number | null;
  verifiedState: VerificationState;
  sanityFlags: string[];
  riskScore: number;
}

export interface LivenessChallengeSpec {
  id: string;
  targetColor: "W" | "R" | "G" | "Y" | "O" | "B";
  prompt: string;
  delayMs: number;
  issuedAtMs: number;
}

export interface PlayerMatchView {
  userId: string;
  username: string;
  elo: number;
  gamesPlayed: number;
  unrankedGamesPlayed: number;
  averageTimeMs: number | null;
  dualCamVerified: boolean;
  cameraReady: boolean;
  livenessPassed: boolean;
  scrambleReady: boolean;
  scrambleScanAttempts: number;
  solveVerified: boolean;
  liveStatus: OpponentLiveStatus;
  disconnectedAt: number | null;
  cameraOffAt: number | null;
  rematchRequested: boolean;
}

export interface MatchSnapshot {
  matchId: string;
  ranked: boolean;
  dualCamVerified: boolean;
  state: MatchState;
  scramble: string | null;
  startedAt: string;
  endedAt: string | null;
  countdownEndsAt: number | null;
  inspectionEndsAt: number | null;
  solveVerifyEndsAt: number | null;
  verificationNonce: string | null;
  livenessChallengeA: LivenessChallengeSpec | null;
  livenessChallengeB: LivenessChallengeSpec | null;
  winnerId: string | null;
  eloDeltaA: number | null;
  eloDeltaB: number | null;
  eloApplied: boolean;
  playerA: PlayerMatchView;
  playerB: PlayerMatchView;
  // Solves are revealed only after both finish (or match reaches RESULT/DISPUTE).
  solves: SolveSummary[] | null;
  disputeReason: string | null;
}

export interface QueueStatusPayload {
  inQueue: boolean;
  ranked: boolean;
  waitSeconds: number;
  currentWindow: number;
  currentTimeWindowMs: number | null;
  matchingMode: "elo_and_time" | "elo_only_high_rank";
  queueSize: number;
}
