import { describe, expect, it } from "vitest";
import {
  FACE_ORDER,
  SOLVED_COLOR_FACELETS,
  applyMoveToFacelets,
  applyScrambleToFacelets,
  type CubeColor,
  type FaceName,
} from "@cubeduel/shared";
import {
  DEFAULT_CALIBRATION_PROFILE,
  FaceStabilityTracker,
  GridContourCubeDetector,
  analyzeLighting,
  computeVerificationSignature,
  createCalibrationProfile,
  evaluateFullCubeScan,
  getDefaultGuideBox,
  validateCalibrationProfile,
  type LockedFaceRecord,
  type RgbaFrame,
  type RgbColor,
} from "../src/index.js";

interface LightingCondition {
  name: string;
  gainR: number;
  gainG: number;
  gainB: number;
  noiseAmp: number;
  glareSpots: boolean;
}

const BASE_STICKER_RGB: Record<CubeColor, RgbColor> = {
  W: { r: 235, g: 235, b: 232 },
  Y: { r: 232, g: 215, b: 36 },
  R: { r: 186, g: 26, b: 34 },
  O: { r: 235, g: 112, b: 22 },
  G: { r: 20, g: 150, b: 64 },
  B: { r: 22, g: 72, b: 186 },
};

function clampByte(n: number): number {
  return Math.max(0, Math.min(255, Math.round(n)));
}

// Deterministic pseudo-random noise for repeatable fixture accuracy testing.
function pseudoNoise(seed: number): number {
  const x = Math.sin(seed * 12.9898) * 43758.5453;
  return (x - Math.floor(x)) * 2 - 1;
}

function renderSyntheticFaceFrame(
  faceStickers: CubeColor[],
  lighting: LightingCondition,
  width = 320,
  height = 240
): RgbaFrame {
  const data = new Uint8ClampedArray(width * height * 4);
  // Neutral dark desk background
  for (let i = 0; i < data.length; i += 4) {
    data[i] = 28;
    data[i + 1] = 28;
    data[i + 2] = 30;
    data[i + 3] = 255;
  }

  const box = getDefaultGuideBox(width, height);
  const cellW = box.width / 3;
  const cellH = box.height / 3;

  for (let row = 0; row < 3; row += 1) {
    for (let col = 0; col < 3; col += 1) {
      const color = faceStickers[row * 3 + col]!;
      const base = BASE_STICKER_RGB[color];
      const sx0 = Math.floor(box.x + col * cellW + cellW * 0.1);
      const sy0 = Math.floor(box.y + row * cellH + cellH * 0.1);
      const sx1 = Math.floor(box.x + (col + 1) * cellW - cellW * 0.1);
      const sy1 = Math.floor(box.y + (row + 1) * cellH - cellH * 0.1);

      for (let y = sy0; y < sy1; y += 1) {
        for (let x = sx0; x < sx1; x += 1) {
          const idx = (y * width + x) * 4;
          const n = pseudoNoise(x * 31 + y * 97 + row * 7 + col) * lighting.noiseAmp;
          // Optional small specular glare spot near sticker edge
          const isGlare =
            lighting.glareSpots && x < sx0 + 4 && y < sy0 + 4;
          data[idx] = isGlare ? 252 : clampByte(base.r * lighting.gainR + n);
          data[idx + 1] = isGlare ? 252 : clampByte(base.g * lighting.gainG + n);
          data[idx + 2] = isGlare ? 252 : clampByte(base.b * lighting.gainB + n);
          data[idx + 3] = 255;
        }
      }
    }
  }

  return { width, height, data };
}

function calibrateForLighting(lighting: LightingCondition) {
  const map = {} as Record<CubeColor, RgbColor>;
  for (const color of ["W", "R", "G", "Y", "O", "B"] as const) {
    const base = BASE_STICKER_RGB[color];
    map[color] = {
      r: clampByte(base.r * lighting.gainR),
      g: clampByte(base.g * lighting.gainG),
      b: clampByte(base.b * lighting.gainB),
    };
  }
  return createCalibrationProfile(map);
}

describe("Vision pipeline fixture tests, accuracy, and performance", () => {
  const detector = new GridContourCubeDetector();

  it("validates calibrated centers and warns on poor color separation or dark/glare lighting", () => {
    const goodCheck = validateCalibrationProfile(DEFAULT_CALIBRATION_PROFILE);
    expect(goodCheck.valid).toBe(true);
    expect(goodCheck.minPairDeltaE).toBeGreaterThan(15);

    const badProfile = createCalibrationProfile({
      W: { r: 230, g: 230, b: 230 },
      Y: { r: 220, g: 210, b: 40 },
      R: { r: 205, g: 80, b: 30 },
      O: { r: 210, g: 88, b: 32 }, // Almost identical to R
      G: { r: 30, g: 150, b: 60 },
      B: { r: 25, g: 75, b: 185 },
    });
    const badCheck = validateCalibrationProfile(badProfile);
    expect(badCheck.valid).toBe(false);
    expect(badCheck.warnings.length).toBeGreaterThan(0);

    // Dark frame triggers lighting warning
    const darkData = new Uint8ClampedArray(160 * 120 * 4);
    for (let i = 0; i < darkData.length; i += 4) {
      darkData[i] = 15;
      darkData[i + 1] = 15;
      darkData[i + 2] = 15;
      darkData[i + 3] = 255;
    }
    const darkDiag = analyzeLighting({ width: 160, height: 120, data: darkData });
    expect(darkDiag.ok).toBe(false);
    expect(darkDiag.warnings.some((w) => w.toLowerCase().includes("dark"))).toBe(true);
  });

  it("achieves >=95% sticker accuracy under daylight, warm dim light, and glare fixtures under 33ms/frame", () => {
    const scramble = "R U2 F' L D' B2 R' U F D2 L' B U' R2 F' D L2 B' U R";
    const expectedColor54 = applyScrambleToFacelets(scramble, SOLVED_COLOR_FACELETS);

    const conditions: LightingCondition[] = [
      { name: "neutral-daylight", gainR: 1.0, gainG: 1.0, gainB: 1.0, noiseAmp: 6, glareSpots: false },
      { name: "warm-dim-indoor", gainR: 0.84, gainG: 0.72, gainB: 0.56, noiseAmp: 10, glareSpots: false },
      { name: "bright-glare-noise", gainR: 1.06, gainG: 1.04, gainB: 1.02, noiseAmp: 12, glareSpots: true },
    ];

    let totalStickers = 0;
    let correctStickers = 0;
    let maxFrameMs = 0;

    for (const cond of conditions) {
      const profile = calibrateForLighting(cond);
      for (let fIdx = 0; fIdx < 6; fIdx += 1) {
        const expectedFace = expectedColor54
          .slice(fIdx * 9, fIdx * 9 + 9)
          .split("") as CubeColor[];
        const frame = renderSyntheticFaceFrame(expectedFace, cond);
        const det = detector.detectFace(frame, profile);

        expect(det.accepted).toBe(true);
        maxFrameMs = Math.max(maxFrameMs, det.frameTimeMs);

        for (let i = 0; i < 9; i += 1) {
          totalStickers += 1;
          if (det.colors[i] === expectedFace[i]) {
            correctStickers += 1;
          }
        }
      }
    }

    const accuracy = correctStickers / totalStickers;
    expect(accuracy).toBeGreaterThanOrEqual(0.95);
    expect(maxFrameMs).toBeLessThan(33);
  });

  it("stays accurate when webcam auto-exposure shifts brightness by +/-30% after calibration", () => {
    const scramble = "R U2 F' L D' B2 R' U F D2 L' B U' R2 F' D L2 B' U R";
    const expectedColor54 = applyScrambleToFacelets(scramble, SOLVED_COLOR_FACELETS);
    const neutralProfile = calibrateForLighting({
      name: "neutral",
      gainR: 1,
      gainG: 1,
      gainB: 1,
      noiseAmp: 0,
      glareSpots: false,
    });

    const exposureShifts: LightingCondition[] = [
      { name: "darker-auto-exposure", gainR: 0.72, gainG: 0.72, gainB: 0.72, noiseAmp: 6, glareSpots: false },
      { name: "brighter-auto-exposure", gainR: 1.25, gainG: 1.25, gainB: 1.25, noiseAmp: 6, glareSpots: false },
    ];

    let total = 0;
    let correct = 0;
    for (const cond of exposureShifts) {
      for (let fIdx = 0; fIdx < 6; fIdx += 1) {
        const expectedFace = expectedColor54
          .slice(fIdx * 9, fIdx * 9 + 9)
          .split("") as CubeColor[];
        const frame = renderSyntheticFaceFrame(expectedFace, cond, 320, 180);
        const det = detector.detectFace(frame, neutralProfile);
        for (let i = 0; i < 9; i += 1) {
          total += 1;
          if (det.colors[i] === expectedFace[i]) correct += 1;
        }
      }
    }

    expect(correct / total).toBeGreaterThanOrEqual(0.95);
  });

  it("locks faces after 10 consecutive stable frames, matches valid scramble, and catches 1 wrong move", async () => {
    const scramble = "F R U' B2 L D R2 F' U L' B D2 R U' F2 L' D B' U2 R";
    const expectedColor54 = applyScrambleToFacelets(scramble, SOLVED_COLOR_FACELETS);
    const lighting: LightingCondition = {
      name: "neutral",
      gainR: 1,
      gainG: 1,
      gainB: 1,
      noiseAmp: 5,
      glareSpots: false,
    };

    const scannedFaces: Partial<Record<FaceName, LockedFaceRecord>> = {};
    for (let fIdx = 0; fIdx < 6; fIdx += 1) {
      const faceName = FACE_ORDER[fIdx]!;
      const stickers = expectedColor54
        .slice(fIdx * 9, fIdx * 9 + 9)
        .split("") as CubeColor[];
      const frame = renderSyntheticFaceFrame(stickers, lighting);
      const tracker = new FaceStabilityTracker(10);

      let locked = false;
      for (let n = 0; n < 10; n += 1) {
        const det = detector.detectFace(frame, DEFAULT_CALIBRATION_PROFILE);
        const update = tracker.push(det, stickers[4]);
        if (n < 9) {
          expect(update.locked).toBe(false);
        } else {
          expect(update.locked).toBe(true);
          locked = true;
          scannedFaces[faceName] = {
            face: faceName,
            colors: det.colors,
            confidence: det.meanConfidence,
            lockedAtMs: Date.now(),
          };
        }
      }
      expect(locked).toBe(true);
    }

    const evalMatch = evaluateFullCubeScan(scannedFaces, { kind: "scramble", scramble });
    expect(evalMatch.complete).toBe(true);
    expect(evalMatch.validation?.valid).toBe(true);
    expect(evalMatch.matchesTarget).toBe(true);

    // Deliberately test 1 wrong move
    const wrongScramble = applyMoveToFacelets(expectedColor54, "U");
    const wrongFaces: Partial<Record<FaceName, LockedFaceRecord>> = {};
    FACE_ORDER.forEach((f, idx) => {
      wrongFaces[f] = {
        face: f,
        colors: wrongScramble.slice(idx * 9, idx * 9 + 9).split("") as CubeColor[],
        confidence: 0.95,
        lockedAtMs: Date.now(),
      };
    });
    const evalWrong = evaluateFullCubeScan(wrongFaces, { kind: "scramble", scramble });
    expect(evalWrong.validation?.valid).toBe(true);
    expect(evalWrong.matchesTarget).toBe(false);

    // Verify SHA-256 signature helper works deterministically
    const sig = await computeVerificationSignature({
      nonce: "nonce_12345678",
      matchId: "match_1",
      kind: "scramble",
      facelets: evalMatch.facelets!,
      timestampMs: 1700000000000,
    });
    expect(sig).toMatch(/^[a-f0-9]{64}$/);
  });
});
