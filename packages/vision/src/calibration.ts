import {
  STANDARD_COLORS,
  STANDARD_FACE_COLORS,
  isLegalStandardColorScheme,
  type CubeColor,
} from "@cubeduel/shared";
import { deltaE2000, rgbToLab, type LabColor, type RgbColor } from "./color.js";

export interface CalibratedCenterSample {
  color: CubeColor;
  rgb: RgbColor;
  lab: LabColor;
}

export interface ColorCalibrationProfile {
  version: 1;
  calibratedAtIso: string;
  samples: Record<CubeColor, CalibratedCenterSample>;
}

export interface CalibrationValidation {
  valid: boolean;
  minPairDeltaE: number;
  closestPair: [CubeColor, CubeColor] | null;
  warnings: string[];
}

export interface StickerClassification {
  color: CubeColor;
  confidence: number;
  deltaE: number;
  runnerUpDeltaE: number;
  rgb: RgbColor;
  lab: LabColor;
}

function makeSample(color: CubeColor, rgb: RgbColor): CalibratedCenterSample {
  return { color, rgb, lab: rgbToLab(rgb) };
}

// Baseline profile for a standard Western stickered 3x3 under neutral daylight.
export const DEFAULT_CALIBRATION_PROFILE: ColorCalibrationProfile = {
  version: 1,
  calibratedAtIso: "1970-01-01T00:00:00.000Z",
  samples: {
    W: makeSample("W", { r: 235, g: 235, b: 232 }),
    Y: makeSample("Y", { r: 232, g: 215, b: 36 }),
    R: makeSample("R", { r: 186, g: 26, b: 34 }),
    O: makeSample("O", { r: 235, g: 112, b: 22 }),
    G: makeSample("G", { r: 20, g: 150, b: 64 }),
    B: makeSample("B", { r: 22, g: 72, b: 186 }),
  },
};

export function createCalibrationProfile(
  rgbByColor: Record<CubeColor, RgbColor>
): ColorCalibrationProfile {
  const samples = {} as Record<CubeColor, CalibratedCenterSample>;
  for (const color of STANDARD_COLORS) {
    samples[color] = makeSample(color, rgbByColor[color]);
  }
  return {
    version: 1,
    calibratedAtIso: new Date().toISOString(),
    samples,
  };
}

export function validateCalibrationProfile(
  profile: ColorCalibrationProfile
): CalibrationValidation {
  const warnings: string[] = [];

  if (!isLegalStandardColorScheme(STANDARD_FACE_COLORS)) {
    warnings.push("Standard color scheme check failed.");
  }

  let minDelta = Number.POSITIVE_INFINITY;
  let closestPair: [CubeColor, CubeColor] | null = null;

  for (let i = 0; i < STANDARD_COLORS.length; i += 1) {
    const cA = STANDARD_COLORS[i]!;
    const sA = profile.samples[cA];
    if (!sA) {
      warnings.push(`Missing calibration sample for ${cA}.`);
      continue;
    }
    for (let j = i + 1; j < STANDARD_COLORS.length; j += 1) {
      const cB = STANDARD_COLORS[j]!;
      const sB = profile.samples[cB];
      if (!sB) continue;
      const dist = deltaE2000(sA.lab, sB.lab);
      if (dist < minDelta) {
        minDelta = dist;
        closestPair = [cA, cB];
      }
      if (dist < 11) {
        warnings.push(
          `Calibrated colors ${cA} and ${cB} are very close (deltaE ${dist.toFixed(1)}). Adjust lighting or re-sample.`
        );
      }
    }
  }

  return {
    valid: warnings.length === 0 && minDelta >= 11,
    minPairDeltaE: Number.isFinite(minDelta) ? minDelta : 0,
    closestPair,
    warnings,
  };
}

export function classifyStickerRgb(
  rgb: RgbColor,
  profile: ColorCalibrationProfile
): StickerClassification {
  const lab = rgbToLab(rgb);
  let bestColor: CubeColor = "W";
  let bestDist = Number.POSITIVE_INFINITY;
  let secondDist = Number.POSITIVE_INFINITY;

  // Use kL=2.2 so auto-exposure brightness shifts don't overwhelm hue/chroma differences
  // (e.g., shadowed red vs bright orange or shadowed white vs blue/yellow).
  for (const color of STANDARD_COLORS) {
    const sample = profile.samples[color];
    const dist = deltaE2000(lab, sample.lab, 2.2);
    if (dist < bestDist) {
      secondDist = bestDist;
      bestDist = dist;
      bestColor = color;
    } else if (dist < secondDist) {
      secondDist = dist;
    }
  }

  // Confidence combines margin against runner-up and absolute perceptual closeness.
  const marginRatio = secondDist > 0 ? Math.max(0, Math.min(1, 1 - bestDist / secondDist)) : 0;
  const absoluteScore = Math.exp(-bestDist / 38);
  const confidence = Math.max(0, Math.min(1, 0.6 * marginRatio + 0.4 * absoluteScore));

  return {
    color: bestColor,
    confidence,
    deltaE: bestDist,
    runnerUpDeltaE: secondDist,
    rgb,
    lab,
  };
}
