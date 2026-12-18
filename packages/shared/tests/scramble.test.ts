import { describe, expect, it } from "vitest";
import {
  generateFallback333Scramble,
  generateWca333Scramble,
  isValidWca333Scramble,
  parseScrambleMoves,
} from "../src/scramble.js";

describe("3x3 WCA scramble utilities", () => {
  it("generates valid WCA 3x3 scrambles", async () => {
    const s1 = await generateWca333Scramble();
    const s2 = await generateWca333Scramble();

    expect(isValidWca333Scramble(s1)).toBe(true);
    expect(isValidWca333Scramble(s2)).toBe(true);
    expect(parseScrambleMoves(s1).length).toBeGreaterThanOrEqual(15);
    expect(s1).not.toBe(s2);
  });

  it("validates fallback scramble output", () => {
    const scramble = generateFallback333Scramble(20);
    expect(parseScrambleMoves(scramble)).toHaveLength(20);
    expect(isValidWca333Scramble(scramble)).toBe(true);
  });

  it("rejects malformed or redundant scrambles", () => {
    expect(isValidWca333Scramble("R U R'")).toBe(false); // too short
    expect(
      isValidWca333Scramble("R R' U D F B L R U D F B L R U D F B L R")
    ).toBe(false); // consecutive same face
    expect(
      isValidWca333Scramble("U D U F B L R U D F B L R U D F B L R U")
    ).toBe(false); // opposite-axis sandwich (U D U)
    expect(
      isValidWca333Scramble("R X U D F B L R U D F B L R U D F B L R")
    ).toBe(false); // invalid face X
  });
});
