import type { SolvePenalty, VerificationState } from "./types.js";

export interface EloPlayerInput {
  id: string;
  elo: number;
  gamesPlayed: number;
}

export interface SolveOutcomeInput {
  timeMs: number | null;
  penalty: SolvePenalty;
  verifiedState: VerificationState;
}

export interface EloCalculationResult {
  applied: boolean;
  holdReason: string | null;
  winnerId: string | null;
  scoreA: number | null;
  scoreB: number | null;
  kFactorA: number;
  kFactorB: number;
  eloDeltaA: number;
  eloDeltaB: number;
  newEloA: number;
  newEloB: number;
}

export const INITIAL_ELO = 1200;
export const MIN_PLAUSIBLE_SOLVE_MS = 3000;

export function getKFactor(elo: number, gamesPlayed: number): number {
  if (gamesPlayed < 30) {
    return 40;
  }
  if (elo < 2000) {
    return 24;
  }
  return 16;
}

export function expectedScore(ratingSelf: number, ratingOpponent: number): number {
  return 1 / (1 + Math.pow(10, (ratingOpponent - ratingSelf) / 400));
}

export function getEffectiveTimeMs(timeMs: number | null, penalty: SolvePenalty): number | null {
  if (penalty === "DNF" || timeMs === null) {
    return null;
  }
  return penalty === "PLUS_TWO" ? timeMs + 2000 : timeMs;
}

export function calculateMatchElo(
  playerA: EloPlayerInput,
  playerB: EloPlayerInput,
  solveA: SolveOutcomeInput,
  solveB: SolveOutcomeInput
): EloCalculationResult {
  const kFactorA = getKFactor(playerA.elo, playerA.gamesPlayed);
  const kFactorB = getKFactor(playerB.elo, playerB.gamesPlayed);

  // Elo is applied only after both solves are verified.
  if (solveA.verifiedState !== "VERIFIED" || solveB.verifiedState !== "VERIFIED") {
    const isDisputed =
      solveA.verifiedState === "DISPUTED" ||
      solveB.verifiedState === "DISPUTED" ||
      solveA.verifiedState === "REJECTED" ||
      solveB.verifiedState === "REJECTED";

    return {
      applied: false,
      holdReason: isDisputed ? "VERIFICATION_DISPUTED" : "VERIFICATION_PENDING",
      winnerId: null,
      scoreA: null,
      scoreB: null,
      kFactorA,
      kFactorB,
      eloDeltaA: 0,
      eloDeltaB: 0,
      newEloA: playerA.elo,
      newEloB: playerB.elo,
    };
  }

  const effectiveA = getEffectiveTimeMs(solveA.timeMs, solveA.penalty);
  const effectiveB = getEffectiveTimeMs(solveB.timeMs, solveB.penalty);

  // Both DNF results in no Elo change and no winner.
  if (effectiveA === null && effectiveB === null) {
    return {
      applied: true,
      holdReason: null,
      winnerId: null,
      scoreA: null,
      scoreB: null,
      kFactorA,
      kFactorB,
      eloDeltaA: 0,
      eloDeltaB: 0,
      newEloA: playerA.elo,
      newEloB: playerB.elo,
    };
  }

  let scoreA: number;
  let scoreB: number;
  let winnerId: string | null;

  if (effectiveA === null) {
    scoreA = 0;
    scoreB = 1;
    winnerId = playerB.id;
  } else if (effectiveB === null) {
    scoreA = 1;
    scoreB = 0;
    winnerId = playerA.id;
  } else if (effectiveA < effectiveB) {
    scoreA = 1;
    scoreB = 0;
    winnerId = playerA.id;
  } else if (effectiveB < effectiveA) {
    scoreA = 0;
    scoreB = 1;
    winnerId = playerB.id;
  } else {
    scoreA = 0.5;
    scoreB = 0.5;
    winnerId = null;
  }

  const expectedA = expectedScore(playerA.elo, playerB.elo);
  const expectedB = expectedScore(playerB.elo, playerA.elo);

  const eloDeltaA = Math.round(kFactorA * (scoreA - expectedA));
  const eloDeltaB = Math.round(kFactorB * (scoreB - expectedB));

  return {
    applied: true,
    holdReason: null,
    winnerId,
    scoreA,
    scoreB,
    kFactorA,
    kFactorB,
    eloDeltaA,
    eloDeltaB,
    newEloA: playerA.elo + eloDeltaA,
    newEloB: playerB.elo + eloDeltaB,
  };
}
