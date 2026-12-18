import { describe, expect, it } from "vitest";
import { formatSolveOutcome, formatTimeMs } from "../src/components/formatTime";

describe("Timer formatting", () => {
  it("formats sub-minute and multi-minute times with fixed millisecond precision", () => {
    expect(formatTimeMs(0)).toBe("0.000");
    expect(formatTimeMs(8412)).toBe("8.412");
    expect(formatTimeMs(65_009)).toBe("1:05.009");
  });

  it("formats penalties (+2 and DNF) accurately", () => {
    expect(formatSolveOutcome(10_500, "NONE")).toBe("10.500");
    expect(formatSolveOutcome(10_500, "PLUS_TWO")).toBe("12.500 (+2)");
    expect(formatSolveOutcome(10_500, "DNF")).toBe("DNF");
    expect(formatSolveOutcome(null, "NONE")).toBe("DNF");
  });
});
