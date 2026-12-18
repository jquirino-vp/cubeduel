import { describe, expect, it } from "vitest";
import {
  GLICKO2_DEFAULT_RD,
  GLICKO2_DEFAULT_VOLATILITY,
  HIGH_RANK_ELO_THRESHOLD,
  RANKED_UNLOCK_UNRANKED_GAMES,
  calculateMatchGlicko2,
  computeSolveRiskScore,
  getEloTitle,
  getUnrankedGamesRemaining,
  isHighRankElo,
  isProvisionalRating,
  isRankedUnlocked,
} from "../src/index.js";

describe("CubeDuel speedcubing titles, ranked unlock, Glicko-2, and risk scoring", () => {
  it("locks Ranked until 10 unranked games and maps Elo to original CubeDuel titles", () => {
    expect(RANKED_UNLOCK_UNRANKED_GAMES).toBe(10);
    expect(isRankedUnlocked(0, 0)).toBe(false);
    expect(isRankedUnlocked(9, 0)).toBe(false);
    expect(getUnrankedGamesRemaining(7, 0)).toBe(3);
    expect(isRankedUnlocked(10, 0)).toBe(true);
    expect(getUnrankedGamesRemaining(10, 0)).toBe(0);
    expect(isProvisionalRating(9, 0)).toBe(true);
    expect(isProvisionalRating(10, 0)).toBe(false);

    expect(getEloTitle(1200, 0, 4).code).toBe("QLF");
    expect(getEloTitle(1200, 0, 4).unlocked).toBe(false);
    expect(getEloTitle(950, 0, 10).code).toBe("L1");
    expect(getEloTitle(1100, 0, 10).code).toBe("CRS");
    expect(getEloTitle(1250, 0, 10).code).toBe("F2L");
    expect(getEloTitle(1450, 0, 10).code).toBe("OLL");
    expect(getEloTitle(1650, 5, 10).code).toBe("PLL");
    expect(getEloTitle(1650, 5, 10).highRank).toBe(true);
    expect(isHighRankElo(HIGH_RANK_ELO_THRESHOLD - 1)).toBe(false);
    expect(isHighRankElo(HIGH_RANK_ELO_THRESHOLD)).toBe(true);
    expect(getEloTitle(1850, 5, 10).code).toBe("LKH");
    expect(getEloTitle(2050, 5, 10).code).toBe("ZBL");
    const g20 = getEloTitle(2250, 50, 10);
    expect(g20.code).toBe("G20");
    expect(g20.label).toBe("God's Number");
    expect(g20.nextTitleLabel).toBeNull();
  });

  it("updates Glicko-2 ratings symmetrically and shrinks RD after verified matches", () => {
    const res = calculateMatchGlicko2(
      { id: "a", rating: 1200, rd: GLICKO2_DEFAULT_RD, volatility: GLICKO2_DEFAULT_VOLATILITY },
      { id: "b", rating: 1200, rd: GLICKO2_DEFAULT_RD, volatility: GLICKO2_DEFAULT_VOLATILITY },
      { timeMs: 10200, penalty: "NONE", verifiedState: "VERIFIED" },
      { timeMs: 12400, penalty: "NONE", verifiedState: "VERIFIED" }
    );

    expect(res.applied).toBe(true);
    expect(res.winnerId).toBe("a");
    expect(res.playerA.delta).toBeGreaterThan(0);
    expect(res.playerB.delta).toBeLessThan(0);
    expect(res.playerA.delta).toBe(-res.playerB.delta);
    expect(res.playerA.newRd).toBeLessThan(GLICKO2_DEFAULT_RD);

    // Both DNF -> zero change
    const dnfRes = calculateMatchGlicko2(
      { id: "a", rating: 1400, rd: 150, volatility: 0.06 },
      { id: "b", rating: 1400, rd: 150, volatility: 0.06 },
      { timeMs: null, penalty: "DNF", verifiedState: "VERIFIED" },
      { timeMs: null, penalty: "DNF", verifiedState: "VERIFIED" }
    );
    expect(dnfRes.playerA.delta).toBe(0);
    expect(dnfRes.winnerId).toBeNull();
  });

  it("classifies clean solves as LOW risk, absence/anomalies as MEDIUM, and cube swap / <3s as HIGH", () => {
    const clean = computeSolveRiskScore({
      timeMs: 12500,
      penalty: "NONE",
      livenessPassed: true,
      minFaceConfidence: 0.9,
      scrambleScanAttempts: 1,
    });
    expect(clean.tier).toBe("LOW");
    expect(clean.score).toBe(0);

    const absenceOnly = computeSolveRiskScore({
      timeMs: 12500,
      penalty: "NONE",
      livenessPassed: true,
      presenceEvents: [{ type: "ABSENCE_OVER_1_5S", timestampMs: 1000, durationMs: 1800 }],
    });
    expect(absenceOnly.tier).toBe("MEDIUM");

    const swap = computeSolveRiskScore({
      timeMs: 12500,
      penalty: "NONE",
      presenceEvents: [{ type: "CUBE_SWAP_SUSPECTED", timestampMs: 2500, durationMs: 2100 }],
    });
    expect(swap.tier).toBe("HIGH");
    expect(swap.flags).toContain("CUBE_SWAP_SUSPECTED");

    const statJump = computeSolveRiskScore({
      timeMs: 6000,
      penalty: "NONE",
      historicalMedianMs: 18000,
      historicalCount: 8,
    });
    expect(statJump.flags).toContain("STATISTICAL_SPEED_ANOMALY");
    expect(statJump.tier).toBe("MEDIUM");
  });
});
