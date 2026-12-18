import type { MatchState, SolvePenalty } from "./types.js";

export const DISCONNECT_FORFEIT_MS = 30_000;
export const CAMERA_OFF_FORFEIT_MS = 15_000;
export const INSPECTION_DURATION_MS = 15_000;
export const INSPECTION_DNF_MS = 17_000;
export const COUNTDOWN_DURATION_MS = 3_000;
export const SOLVE_VERIFY_TIMEOUT_MS = 60_000;

export const ALLOWED_TRANSITIONS: Readonly<Record<MatchState, readonly MatchState[]>> = {
  LOBBY: ["MATCHED"],
  MATCHED: ["CAMERA_CHECK", "ABANDONED"],
  CAMERA_CHECK: ["SCRAMBLE_ISSUED", "ABANDONED", "RESULT"],
  SCRAMBLE_ISSUED: ["SCRAMBLE_VERIFY", "ABANDONED", "RESULT"],
  SCRAMBLE_VERIFY: ["INSPECTION", "ABANDONED", "RESULT", "DISPUTE"],
  INSPECTION: ["SOLVING", "STOPPED", "RESULT", "DISPUTE", "ABANDONED"],
  SOLVING: ["STOPPED", "RESULT", "DISPUTE", "ABANDONED"],
  STOPPED: ["SOLVE_VERIFY", "RESULT", "DISPUTE"],
  SOLVE_VERIFY: ["RESULT", "DISPUTE"],
  DISPUTE: ["RESULT"],
  RESULT: [],
  ABANDONED: [],
};

export interface PlayerMachineState {
  userId: string;
  cameraReady: boolean;
  cameraOffAt: number | null;
  disconnectedAt: number | null;
  scrambleVerified: boolean;
  inspectionStartedAt: number | null;
  solvingStartedAt: number | null;
  stoppedAt: number | null;
  submittedTimeMs: number | null;
  submittedPenalty: SolvePenalty | null;
  solveVerified: boolean;
  agreedRematchOnDisconnect: boolean;
}

export interface MatchMachineContext {
  matchId: string;
  state: MatchState;
  playerA: PlayerMachineState;
  playerB: PlayerMachineState;
  scramble: string | null;
  forfeitedByUserId: string | null;
  disputeReason: string | null;
  rematchAborted: boolean;
}

export class InvalidTransitionError extends Error {
  readonly from: MatchState;
  readonly to: MatchState;

  constructor(from: MatchState, to: MatchState, reason?: string) {
    super(
      reason
        ? `Invalid match transition from ${from} to ${to}: ${reason}`
        : `Invalid match transition from ${from} to ${to}`
    );
    this.name = "InvalidTransitionError";
    this.from = from;
    this.to = to;
  }
}

export function canTransition(from: MatchState, to: MatchState): boolean {
  return ALLOWED_TRANSITIONS[from].includes(to);
}

export function assertTransition(from: MatchState, to: MatchState, reason?: string): void {
  if (!canTransition(from, to)) {
    throw new InvalidTransitionError(from, to, reason);
  }
}

export function transitionMatchState(
  ctx: MatchMachineContext,
  to: MatchState,
  reason?: string
): MatchMachineContext {
  assertTransition(ctx.state, to, reason);
  return {
    ...ctx,
    state: to,
  };
}

export function createPlayerMachineState(userId: string): PlayerMachineState {
  return {
    userId,
    cameraReady: false,
    cameraOffAt: null,
    disconnectedAt: null,
    scrambleVerified: false,
    inspectionStartedAt: null,
    solvingStartedAt: null,
    stoppedAt: null,
    submittedTimeMs: null,
    submittedPenalty: null,
    solveVerified: false,
    agreedRematchOnDisconnect: false,
  };
}

export function createMatchMachine(
  matchId: string,
  playerAId: string,
  playerBId: string,
  initialState: MatchState = "LOBBY"
): MatchMachineContext {
  return {
    matchId,
    state: initialState,
    playerA: createPlayerMachineState(playerAId),
    playerB: createPlayerMachineState(playerBId),
    scramble: null,
    forfeitedByUserId: null,
    disputeReason: null,
    rematchAborted: false,
  };
}

export function evaluateDisconnectTimeout(
  ctx: MatchMachineContext,
  nowMs: number
): MatchMachineContext {
  if (ctx.state === "RESULT" || ctx.state === "ABANDONED" || ctx.state === "DISPUTE") {
    return ctx;
  }

  const players = [ctx.playerA, ctx.playerB];
  const expired = players.find(
    (p) => p.disconnectedAt !== null && nowMs - p.disconnectedAt >= DISCONNECT_FORFEIT_MS
  );
  if (!expired) {
    return ctx;
  }

  // If both players explicitly agreed to rematch instead of forfeit, abort cleanly.
  if (ctx.playerA.agreedRematchOnDisconnect && ctx.playerB.agreedRematchOnDisconnect) {
    if (canTransition(ctx.state, "ABANDONED")) {
      return {
        ...transitionMatchState(ctx, "ABANDONED"),
        rematchAborted: true,
      };
    }
    return ctx;
  }

  if (canTransition(ctx.state, "RESULT")) {
    return {
      ...transitionMatchState(ctx, "RESULT"),
      forfeitedByUserId: expired.userId,
    };
  }

  if (canTransition(ctx.state, "ABANDONED")) {
    return {
      ...transitionMatchState(ctx, "ABANDONED"),
      forfeitedByUserId: expired.userId,
    };
  }

  return ctx;
}

export function evaluateCameraOffTimeout(
  ctx: MatchMachineContext,
  nowMs: number
): MatchMachineContext {
  if (
    ctx.state === "LOBBY" ||
    ctx.state === "MATCHED" ||
    ctx.state === "RESULT" ||
    ctx.state === "ABANDONED" ||
    ctx.state === "DISPUTE"
  ) {
    return ctx;
  }

  const players = [ctx.playerA, ctx.playerB];
  const expired = players.find(
    (p) => p.cameraOffAt !== null && nowMs - p.cameraOffAt >= CAMERA_OFF_FORFEIT_MS
  );
  if (!expired) {
    return ctx;
  }

  if (canTransition(ctx.state, "RESULT")) {
    return {
      ...transitionMatchState(ctx, "RESULT"),
      forfeitedByUserId: expired.userId,
    };
  }

  return ctx;
}

export function evaluateInspectionPenalty(inspectionElapsedMs: number): SolvePenalty {
  if (inspectionElapsedMs > INSPECTION_DNF_MS) {
    return "DNF";
  }
  if (inspectionElapsedMs > INSPECTION_DURATION_MS) {
    return "PLUS_TWO";
  }
  return "NONE";
}
