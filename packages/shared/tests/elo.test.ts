import { describe, expect, it } from "vitest";
import {
  calculateMatchElo,
  expectedScore,
  getEffectiveTimeMs,
  getKFactor,
} from "../src/elo.js";

describe("Elo calculation", () => {
  it("selects K=40 for <30 games, K=24 until 2000, and K=16 at or above 2000", () => {
    expect(getKFactor(1200, 0)).toBe(40);
    expect(getKFactor(2100, 29)).toBe(40);
    expect(getKFactor(1200, 30)).toBe(24);
    expect(getKFactor(1999, 50)).toBe(24);
    expect(getKFactor(2000, 50)).toBe(16);
    expect(getKFactor(2400, 120)).toBe(16);
  });

  it("computes symmetric +/- deltas for equal ratings", () => {
    const res = calculateMatchElo(
      { id: "a", elo: 1200, gamesPlayed: 10 },
      { id: "b", elo: 1200, gamesPlayed: 10 },
      { timeMs: 11200, penalty: "NONE", verifiedState: "VERIFIED" },
      { timeMs: 12400, penalty: "NONE", verifiedState: "VERIFIED" }
    );

    expect(res.applied).toBe(true);
    expect(res.winnerId).toBe("a");
    expect(res.eloDeltaA).toBe(20);
    expect(res.eloDeltaB).toBe(-20);
    expect(res.newEloA).toBe(1220);
    expect(res.newEloB).toBe(1180);
  });

  it("handles large rating gaps (favorite wins small, upset wins big)", () => {
    const upset = calculateMatchElo(
      { id: "underdog", elo: 1200, gamesPlayed: 40 },
      { id: "master", elo: 2050, gamesPlayed: 100 },
      { timeMs: 9100, penalty: "NONE", verifiedState: "VERIFIED" },
      { timeMs: 9900, penalty: "NONE", verifiedState: "VERIFIED" }
    );

    expect(upset.winnerId).toBe("underdog");
    expect(upset.eloDeltaA).toBeGreaterThanOrEqual(23);
    expect(upset.eloDeltaB).toBeLessThanOrEqual(-15);

    const expectedWin = calculateMatchElo(
      { id: "underdog", elo: 1200, gamesPlayed: 40 },
      { id: "master", elo: 2050, gamesPlayed: 100 },
      { timeMs: 15000, penalty: "NONE", verifiedState: "VERIFIED" },
      { timeMs: 8500, penalty: "NONE", verifiedState: "VERIFIED" }
    );

    expect(expectedWin.winnerId).toBe("master");
    expect(expectedWin.eloDeltaB).toBeLessThanOrEqual(1);
    expect(expectedWin.eloDeltaA).toBeGreaterThanOrEqual(-1);
  });

  it("applies no rating change when both players DNF", () => {
    const res = calculateMatchElo(
      { id: "a", elo: 1500, gamesPlayed: 50 },
      { id: "b", elo: 1200, gamesPlayed: 50 },
      { timeMs: null, penalty: "DNF", verifiedState: "VERIFIED" },
      { timeMs: 9500, penalty: "DNF", verifiedState: "VERIFIED" }
    );

    expect(res.applied).toBe(true);
    expect(res.winnerId).toBeNull();
    expect(res.eloDeltaA).toBe(0);
    expect(res.eloDeltaB).toBe(0);
    expect(res.newEloA).toBe(1500);
    expect(res.newEloB).toBe(1200);
  });

  it("awards win when one player DNFs and the other finishes", () => {
    const res = calculateMatchElo(
      { id: "a", elo: 1400, gamesPlayed: 40 },
      { id: "b", elo: 1400, gamesPlayed: 40 },
      { timeMs: 11000, penalty: "DNF", verifiedState: "VERIFIED" },
      { timeMs: 18500, penalty: "NONE", verifiedState: "VERIFIED" }
    );

    expect(res.applied).toBe(true);
    expect(res.winnerId).toBe("b");
    expect(res.eloDeltaA).toBe(-12);
    expect(res.eloDeltaB).toBe(12);
  });

  it("applies +2 penalty before comparing solve times", () => {
    expect(getEffectiveTimeMs(10000, "PLUS_TWO")).toBe(12000);
    expect(getEffectiveTimeMs(10000, "DNF")).toBeNull();

    const res = calculateMatchElo(
      { id: "a", elo: 1300, gamesPlayed: 40 },
      { id: "b", elo: 1300, gamesPlayed: 40 },
      { timeMs: 10500, penalty: "PLUS_TWO", verifiedState: "VERIFIED" },
      { timeMs: 11800, penalty: "NONE", verifiedState: "VERIFIED" }
    );

    expect(res.winnerId).toBe("b");
  });

  it("treats exact effective time tie as a draw (0.5 each)", () => {
    const res = calculateMatchElo(
      { id: "a", elo: 1600, gamesPlayed: 40 },
      { id: "b", elo: 1400, gamesPlayed: 40 },
      { timeMs: 12000, penalty: "NONE", verifiedState: "VERIFIED" },
      { timeMs: 10000, penalty: "PLUS_TWO", verifiedState: "VERIFIED" }
    );

    expect(res.winnerId).toBeNull();
    expect(res.scoreA).toBe(0.5);
    expect(res.scoreB).toBe(0.5);
    expect(res.eloDeltaA).toBeLessThan(0);
    expect(res.eloDeltaB).toBeGreaterThan(0);
    expect(expectedScore(1600, 1400)).toBeGreaterThan(0.7);
  });

  it("holds Elo when either solve is pending, disputed, or rejected", () => {
    for (const badState of ["PENDING", "DISPUTED", "REJECTED"] as const) {
      const res = calculateMatchElo(
        { id: "a", elo: 1200, gamesPlayed: 5 },
        { id: "b", elo: 1200, gamesPlayed: 5 },
        { timeMs: 10000, penalty: "NONE", verifiedState: "VERIFIED" },
        { timeMs: 11000, penalty: "NONE", verifiedState: badState }
      );

      expect(res.applied).toBe(false);
      expect(res.eloDeltaA).toBe(0);
      expect(res.eloDeltaB).toBe(0);
      expect(res.holdReason).not.toBeNull();
    }
  });
});
