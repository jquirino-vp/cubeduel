export type RiskTier = "LOW" | "MEDIUM" | "HIGH";

export interface PresenceFlagEvent {
  type: "ABSENCE_OVER_1_5S" | "CUBE_SWAP_SUSPECTED" | "HAND_OCCLUSION";
  timestampMs: number;
  durationMs: number;
  details?: string;
}

export interface RiskScoringInput {
  timeMs: number | null;
  penalty: "NONE" | "PLUS_TWO" | "DNF";
  presenceEvents?: PresenceFlagEvent[];
  livenessPassed?: boolean | null;
  scrambleScanAttempts?: number;
  minFaceConfidence?: number | null;
  autoManualDiffMs?: number | null;
  sanityFlags?: string[];
  historicalMedianMs?: number | null;
  historicalCount?: number;
  dualCamVerified?: boolean;
}

export interface RiskScoreResult {
  score: number;
  tier: RiskTier;
  flags: string[];
  reasons: string[];
}

export function computeSolveRiskScore(input: RiskScoringInput): RiskScoreResult {
  let score = 0;
  const flags: string[] = [];
  const reasons: string[] = [];

  if (input.penalty === "DNF") {
    return { score: 0, tier: "LOW", flags: [], reasons: [] };
  }

  if (input.timeMs !== null && input.timeMs < 3000) {
    score += 75;
    flags.push("IMPLAUSIBLE_TIME_UNDER_3S");
    reasons.push("Solve time under 3.00s requires moderation review.");
  }

  for (const ev of input.presenceEvents ?? []) {
    if (ev.type === "CUBE_SWAP_SUSPECTED") {
      score += 70;
      flags.push("CUBE_SWAP_SUSPECTED");
      reasons.push(`Cube left and re-entered frame (${Math.round(ev.durationMs)}ms absence).`);
    } else if (ev.type === "ABSENCE_OVER_1_5S") {
      score += 40;
      flags.push("PRESENCE_LOSS_OVER_1_5S");
      reasons.push(`Cube absent from frame for ${Math.round(ev.durationMs)}ms without hand occlusion.`);
    }
  }

  if (input.livenessPassed === false) {
    score += 55;
    flags.push("LIVENESS_FAILED");
    reasons.push("Pre-match liveness challenge failed or timed out.");
  }

  if ((input.scrambleScanAttempts ?? 0) >= 3) {
    score += 20;
    flags.push("REPEATED_VERIFICATION_RETRIES");
    reasons.push(`Required ${input.scrambleScanAttempts} scramble verification attempts.`);
  }

  if (input.minFaceConfidence !== undefined && input.minFaceConfidence !== null) {
    if (input.minFaceConfidence < 0.45) {
      score += 40;
      flags.push("LOW_SCAN_CONFIDENCE");
      reasons.push(`Minimum face confidence was ${Math.round(input.minFaceConfidence * 100)}%.`);
    } else if (input.minFaceConfidence < 0.6) {
      score += 18;
      flags.push("BORDERLINE_SCAN_CONFIDENCE");
      reasons.push(`Borderline face confidence (${Math.round(input.minFaceConfidence * 100)}%).`);
    }
  }

  if (
    input.autoManualDiffMs !== undefined &&
    input.autoManualDiffMs !== null &&
    Math.abs(input.autoManualDiffMs) > 200
  ) {
    score += 15;
    flags.push("AUTO_MANUAL_DIVERGENCE_OVER_200MS");
    reasons.push(`Auto-stop and manual stop diverged by ${Math.round(Math.abs(input.autoManualDiffMs))}ms.`);
  }

  for (const sf of input.sanityFlags ?? []) {
    if (sf === "CAMERA_OFF_AT_SUBMISSION") {
      score += 55;
      flags.push(sf);
      reasons.push("Camera was off at solve submission.");
    } else if (
      sf === "SOLVE_SCAN_IMPOSSIBLE_OR_INVALID" ||
      sf === "SOLVE_SCAN_UNSOLVED_OR_LOW_CONFIDENCE" ||
      sf === "SOLVE_SCAN_TIMEOUT"
    ) {
      score += 75;
      flags.push(sf);
      reasons.push(`Post-solve scan flagged (${sf}).`);
    }
  }

  // Statistical anomaly check: sudden implausible speed jump (>45% faster than established median).
  if (
    input.timeMs !== null &&
    input.historicalMedianMs !== undefined &&
    input.historicalMedianMs !== null &&
    (input.historicalCount ?? 0) >= 5 &&
    input.timeMs < input.historicalMedianMs * 0.55
  ) {
    score += 35;
    flags.push("STATISTICAL_SPEED_ANOMALY");
    reasons.push(
      `Solve (${(input.timeMs / 1000).toFixed(2)}s) is >45% faster than account median (${(input.historicalMedianMs / 1000).toFixed(2)}s).`
    );
  }

  // Dual-camera verification lowers mild noise risk slightly (never overrides hard flags).
  if (input.dualCamVerified && score > 0 && score < 50) {
    score = Math.max(0, score - 10);
  }

  score = Math.min(100, Math.max(0, Math.round(score)));
  const tier: RiskTier = score >= 70 ? "HIGH" : score >= 35 ? "MEDIUM" : "LOW";

  return {
    score,
    tier,
    flags: [...new Set(flags)],
    reasons,
  };
}
