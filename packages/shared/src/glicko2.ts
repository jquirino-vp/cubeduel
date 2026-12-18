import { getEffectiveTimeMs, type SolveOutcomeInput } from "./elo.js";

export const GLICKO2_DEFAULT_RATING = 1200;
export const GLICKO2_DEFAULT_RD = 350;
export const GLICKO2_DEFAULT_VOLATILITY = 0.06;
const GLICKO2_SCALE = 173.7178;
const GLICKO2_TAU = 0.5;
const GLICKO2_EPSILON = 0.000001;

export interface Glicko2PlayerInput {
  id: string;
  rating: number;
  rd: number;
  volatility: number;
}

export interface Glicko2PlayerResult {
  newRating: number;
  newRd: number;
  newVolatility: number;
  delta: number;
}

export interface Glicko2MatchResult {
  applied: boolean;
  holdReason: string | null;
  winnerId: string | null;
  playerA: Glicko2PlayerResult;
  playerB: Glicko2PlayerResult;
}

function g(phi: number): number {
  return 1 / Math.sqrt(1 + (3 * phi * phi) / (Math.PI * Math.PI));
}

function E(mu: number, muJ: number, phiJ: number): number {
  return 1 / (1 + Math.exp(-g(phiJ) * (mu - muJ)));
}

function updateSingleGlicko2(
  self: Glicko2PlayerInput,
  opp: Glicko2PlayerInput,
  score: number
): Glicko2PlayerResult {
  const mu = (self.rating - 1500) / GLICKO2_SCALE;
  const phi = Math.max(30, self.rd) / GLICKO2_SCALE;
  const sigma = Math.max(0.01, self.volatility);

  const muJ = (opp.rating - 1500) / GLICKO2_SCALE;
  const phiJ = Math.max(30, opp.rd) / GLICKO2_SCALE;

  const gJ = g(phiJ);
  const eJ = E(mu, muJ, phiJ);
  const v = 1 / (gJ * gJ * eJ * (1 - eJ));
  const delta = v * gJ * (score - eJ);

  // Illinois algorithm for new volatility sigma'
  const a = Math.log(sigma * sigma);
  const f = (x: number) => {
    const ex = Math.exp(x);
    const num = ex * (delta * delta - phi * phi - v - ex);
    const den = 2 * Math.pow(phi * phi + v + ex, 2);
    return num / den - (x - a) / (GLICKO2_TAU * GLICKO2_TAU);
  };

  let A = a;
  let B: number;
  if (delta * delta > phi * phi + v) {
    B = Math.log(delta * delta - phi * phi - v);
  } else {
    let k = 1;
    while (f(a - k * GLICKO2_TAU) < 0 && k < 50) {
      k += 1;
    }
    B = a - k * GLICKO2_TAU;
  }

  let fA = f(A);
  let fB = f(B);
  let guard = 0;
  while (Math.abs(B - A) > GLICKO2_EPSILON && guard < 100) {
    guard += 1;
    const C = A + ((A - B) * fA) / (fB - fA);
    const fC = f(C);
    if (fC * fB <= 0) {
      A = B;
      fA = fB;
    } else {
      fA /= 2;
    }
    B = C;
    fB = fC;
  }

  const newSigma = Math.exp(A / 2);
  const phiStar = Math.sqrt(phi * phi + newSigma * newSigma);
  const newPhi = 1 / Math.sqrt(1 / (phiStar * phiStar) + 1 / v);
  const newMu = mu + newPhi * newPhi * gJ * (score - eJ);

  const newRating = Math.round(1500 + GLICKO2_SCALE * newMu);
  const newRd = Number(Math.max(30, Math.min(350, GLICKO2_SCALE * newPhi)).toFixed(2));
  const newVolatility = Number(newSigma.toFixed(6));

  return {
    newRating,
    newRd,
    newVolatility,
    delta: newRating - self.rating,
  };
}

export function calculateMatchGlicko2(
  playerA: Glicko2PlayerInput,
  playerB: Glicko2PlayerInput,
  solveA: SolveOutcomeInput,
  solveB: SolveOutcomeInput
): Glicko2MatchResult {
  const unchangedA: Glicko2PlayerResult = {
    newRating: playerA.rating,
    newRd: playerA.rd,
    newVolatility: playerA.volatility,
    delta: 0,
  };
  const unchangedB: Glicko2PlayerResult = {
    newRating: playerB.rating,
    newRd: playerB.rd,
    newVolatility: playerB.volatility,
    delta: 0,
  };

  if (solveA.verifiedState !== "VERIFIED" || solveB.verifiedState !== "VERIFIED") {
    return {
      applied: false,
      holdReason: "VERIFICATION_NOT_VERIFIED",
      winnerId: null,
      playerA: unchangedA,
      playerB: unchangedB,
    };
  }

  const effA = getEffectiveTimeMs(solveA.timeMs, solveA.penalty);
  const effB = getEffectiveTimeMs(solveB.timeMs, solveB.penalty);

  if (effA === null && effB === null) {
    return {
      applied: true,
      holdReason: null,
      winnerId: null,
      playerA: unchangedA,
      playerB: unchangedB,
    };
  }

  let scoreA: number;
  let scoreB: number;
  let winnerId: string | null;
  if (effA === null) {
    scoreA = 0;
    scoreB = 1;
    winnerId = playerB.id;
  } else if (effB === null) {
    scoreA = 1;
    scoreB = 0;
    winnerId = playerA.id;
  } else if (effA < effB) {
    scoreA = 1;
    scoreB = 0;
    winnerId = playerA.id;
  } else if (effB < effA) {
    scoreA = 0;
    scoreB = 1;
    winnerId = playerB.id;
  } else {
    scoreA = 0.5;
    scoreB = 0.5;
    winnerId = null;
  }

  return {
    applied: true,
    holdReason: null,
    winnerId,
    playerA: updateSingleGlicko2(playerA, playerB, scoreA),
    playerB: updateSingleGlicko2(playerB, playerA, scoreB),
  };
}
