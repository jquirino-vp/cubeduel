import { describe, expect, it } from "vitest";
import {
  SOLVED_COLOR_FACELETS,
  SOLVED_FACELETS,
  applyMoveToFacelets,
  applyScrambleToFacelets,
  getAll24Orientations,
  isLegalStandardColorScheme,
  isSolvedFacelets,
  matchesCubeStateInAnyOrientation,
  matchesScrambleInAnyOrientation,
  validateCubeFacelets,
} from "../src/cube.js";

describe("3x3 54-facelet simulator, 24-orientation matching, and legality validator", () => {
  it("validates a solved cube in URFDLB or standard WRGYOB notation", () => {
    expect(validateCubeFacelets(SOLVED_FACELETS).valid).toBe(true);
    expect(validateCubeFacelets(SOLVED_COLOR_FACELETS).valid).toBe(true);
    expect(isSolvedFacelets(SOLVED_FACELETS)).toBe(true);
    expect(isSolvedFacelets(SOLVED_COLOR_FACELETS)).toBe(true);
  });

  it("satisfies fundamental 3x3 group identities (order of moves and sexy move)", () => {
    // Applying any quarter turn 4 times returns to solved.
    for (const face of ["U", "R", "F", "D", "L", "B"]) {
      let state = SOLVED_FACELETS;
      for (let i = 0; i < 4; i += 1) {
        state = applyMoveToFacelets(state, face);
      }
      expect(state).toBe(SOLVED_FACELETS);
    }

    // (R U R' U') x 6 === identity.
    let sexy = SOLVED_FACELETS;
    for (let i = 0; i < 6; i += 1) {
      sexy = applyScrambleToFacelets("R U R' U'", sexy);
    }
    expect(sexy).toBe(SOLVED_FACELETS);

    // Scramble followed by exact inverse returns to solved.
    const scramble = "R U2 F' L D' B2 R' U F D2 L' B U' R2 F' D L2 B' U R";
    const inverse = "R' U' B L2 D' F R2 U B' L D2 F' U' R B2 D L' F U2 R'";
    const scrambled = applyScrambleToFacelets(scramble, SOLVED_FACELETS);
    expect(validateCubeFacelets(scrambled).valid).toBe(true);
    expect(isSolvedFacelets(scrambled)).toBe(false);
    expect(applyScrambleToFacelets(inverse, scrambled)).toBe(SOLVED_FACELETS);
  });

  it("matches a scrambled cube across all 24 whole-cube orientations and rejects 1 wrong move", () => {
    const scramble = "F R2 U' B L2 D F' R U2 L' B2 D' R' F U L D2 B' U2 R";
    const expected = applyScrambleToFacelets(scramble, SOLVED_FACELETS);
    const all24 = getAll24Orientations(expected);

    expect(all24).toHaveLength(24);
    expect(new Set(all24).size).toBe(24);

    for (const rotated of all24) {
      expect(validateCubeFacelets(rotated).valid).toBe(true);
      expect(matchesScrambleInAnyOrientation(rotated, scramble)).toBe(true);
      expect(matchesCubeStateInAnyOrientation(rotated, expected)).toBe(true);
    }

    // Deliberately make one extra wrong move (U)
    const wrongByOne = applyMoveToFacelets(expected, "U");
    expect(validateCubeFacelets(wrongByOne).valid).toBe(true);
    expect(matchesScrambleInAnyOrientation(wrongByOne, scramble)).toBe(false);
  });

  it("rejects impossible cube states: single swapped pair, twisted corner, flipped edge, bad counts", () => {
    // 1. Swap two adjacent edges (UF and UR) -> odd permutation parity, impossible!
    const swappedArr = SOLVED_FACELETS.split("");
    // UF is (7, 19), UR is (5, 10)
    [swappedArr[7], swappedArr[5]] = [swappedArr[5]!, swappedArr[7]!];
    [swappedArr[19], swappedArr[10]] = [swappedArr[10]!, swappedArr[19]!];
    const swappedPair = swappedArr.join("");
    const swapRes = validateCubeFacelets(swappedPair);
    expect(swapRes.valid).toBe(false);
    expect(swapRes.errors.some((e) => e.toLowerCase().includes("parity"))).toBe(true);
    expect(isSolvedFacelets(swappedPair)).toBe(false);

    // 2. Twist one corner (URF: indices 8, 9, 20)
    const twistedArr = SOLVED_FACELETS.split("");
    const [a, b, c] = [twistedArr[8]!, twistedArr[9]!, twistedArr[20]!];
    twistedArr[8] = b;
    twistedArr[9] = c;
    twistedArr[20] = a;
    const twistRes = validateCubeFacelets(twistedArr.join(""));
    expect(twistRes.valid).toBe(false);
    expect(twistRes.errors.some((e) => e.toLowerCase().includes("corner"))).toBe(true);

    // 3. Flip one edge (UF: indices 7, 19)
    const flippedArr = SOLVED_FACELETS.split("");
    [flippedArr[7], flippedArr[19]] = [flippedArr[19]!, flippedArr[7]!];
    const flipRes = validateCubeFacelets(flippedArr.join(""));
    expect(flipRes.valid).toBe(false);
    expect(flipRes.errors.some((e) => e.toLowerCase().includes("edge"))).toBe(true);

    // 4. Miscounted sticker color reports suspect face
    const badCount = "R" + SOLVED_FACELETS.slice(1);
    const countRes = validateCubeFacelets(badCount);
    expect(countRes.valid).toBe(false);
    expect(countRes.suspectFaces).toContain("U");
  });

  it("checks standard Western color-scheme chirality", () => {
    expect(
      isLegalStandardColorScheme({ U: "W", R: "R", F: "G", D: "Y", L: "O", B: "B" })
    ).toBe(true);
    // Mirror/left-handed swap of R and L is illegal on a standard Western cube
    expect(
      isLegalStandardColorScheme({ U: "W", R: "O", F: "G", D: "Y", L: "R", B: "B" })
    ).toBe(false);
    // White adjacent to Yellow is illegal
    expect(
      isLegalStandardColorScheme({ U: "W", R: "Y", F: "G", D: "R", L: "O", B: "B" })
    ).toBe(false);
  });
});
