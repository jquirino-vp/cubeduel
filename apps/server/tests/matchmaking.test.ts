import { describe, expect, it } from "vitest";
import {
  BASE_ELO_WINDOW,
  BASE_TIME_WINDOW_MS,
  WINDOW_STEP_ELO,
  WINDOW_STEP_MS,
  findMatchablePairs,
  getAllowedEloWindow,
  getAllowedTimeWindowMs,
  isHighRankMatchmaking,
} from "../src/modules/matchmaking/queueStore.js";

describe("Hybrid Elo + average time matchmaking", () => {
  it("widens allowed Elo and average-time windows every 10 seconds", () => {
    const t0 = 100_000;
    expect(getAllowedEloWindow(t0, t0)).toBe(BASE_ELO_WINDOW);
    expect(getAllowedEloWindow(t0, t0 + WINDOW_STEP_MS - 1)).toBe(BASE_ELO_WINDOW);
    expect(getAllowedEloWindow(t0, t0 + WINDOW_STEP_MS)).toBe(BASE_ELO_WINDOW + WINDOW_STEP_ELO);
    expect(getAllowedEloWindow(t0, t0 + 4 * WINDOW_STEP_MS)).toBe(
      BASE_ELO_WINDOW + 4 * WINDOW_STEP_ELO
    );
    expect(getAllowedTimeWindowMs(t0, t0)).toBe(BASE_TIME_WINDOW_MS);
    expect(getAllowedTimeWindowMs(t0, t0 + WINDOW_STEP_MS)).toBeGreaterThan(BASE_TIME_WINDOW_MS);
  });

  it("pairs players only when their rating gap fits inside both current windows and same ranked mode", () => {
    const t0 = 1_000_000;
    const entries = [
      {
        userId: "a",
        username: "alpha",
        elo: 1200,
        averageTimeMs: 15_000,
        ranked: true,
        socketId: "s1",
        joinedAt: t0,
      },
      {
        userId: "b",
        username: "beta",
        elo: 1290,
        averageTimeMs: 15_500,
        ranked: true,
        socketId: "s2",
        joinedAt: t0,
      },
      {
        userId: "c",
        username: "casual",
        elo: 1200,
        averageTimeMs: 15_000,
        ranked: false,
        socketId: "s3",
        joinedAt: t0,
      },
    ];

    // Gap is 90; initial window is 50 -> no match yet (casual cannot match ranked).
    expect(findMatchablePairs(entries, t0)).toHaveLength(0);
    // After 10s -> window 75 -> still no match.
    expect(findMatchablePairs(entries, t0 + 10_000)).toHaveLength(0);
    // After 20s -> window 100 -> paired.
    const pairs = findMatchablePairs(entries, t0 + 20_000);
    expect(pairs).toHaveLength(1);
    expect(pairs[0]?.map((p) => p.userId).sort()).toEqual(["a", "b"]);
  });

  it("matches lower-rank players using both Elo and average solve time", () => {
    const t0 = 2_000_000;
    const entries = [
      {
        userId: "fastA",
        username: "fast_a",
        elo: 1200,
        averageTimeMs: 11_000,
        ranked: false,
        socketId: "s1",
        joinedAt: t0,
      },
      {
        userId: "slowB",
        username: "slow_b",
        elo: 1200,
        averageTimeMs: 28_000,
        ranked: false,
        socketId: "s2",
        joinedAt: t0,
      },
      {
        userId: "fastC",
        username: "fast_c",
        elo: 1235,
        averageTimeMs: 12_200,
        ranked: false,
        socketId: "s3",
        joinedAt: t0,
      },
    ];

    // Even though slowB has identical Elo (1200), fastA (11s) pairs with fastC (12.2s) instead of slowB (28s).
    const pairs = findMatchablePairs(entries, t0);
    expect(pairs).toHaveLength(1);
    expect(pairs[0]?.map((p) => p.userId).sort()).toEqual(["fastA", "fastC"]);

    // Fast vs Slow alone do not match immediately because 17s gap > initial 3s time window.
    expect(findMatchablePairs([entries[0]!, entries[1]!], t0)).toHaveLength(0);
  });

  it("prioritizes Elo only when rank is high (1600+ Elo), ignoring average time gaps", () => {
    const t0 = 3_000_000;
    expect(isHighRankMatchmaking(1599)).toBe(false);
    expect(isHighRankMatchmaking(1600)).toBe(true);

    const entries = [
      {
        userId: "hiA",
        username: "high_a",
        elo: 1750,
        averageTimeMs: 8_200,
        ranked: true,
        socketId: "s1",
        joinedAt: t0,
      },
      {
        userId: "hiB",
        username: "high_b",
        elo: 1770,
        averageTimeMs: 19_500,
        ranked: true,
        socketId: "s2",
        joinedAt: t0,
      },
    ];

    // 11.3s average-time gap is ignored at high rank because Elo gap (20) fits within window (50).
    const pairs = findMatchablePairs(entries, t0);
    expect(pairs).toHaveLength(1);
    expect(pairs[0]?.map((p) => p.userId).sort()).toEqual(["hiA", "hiB"]);
  });
});
