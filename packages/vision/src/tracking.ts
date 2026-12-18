import type { PresenceFlagEvent } from "@cubeduel/shared";
import { deltaE2000, rgbToLab, type Rect, type RgbaFrame } from "./color.js";
import type { ColorCalibrationProfile } from "./calibration.js";

export const ABSENCE_FLAG_THRESHOLD_MS = 1500;
export const SWAP_REENTRY_MIN_ABSENCE_MS = 900;

export interface HandOcclusionResult {
  handsDetected: boolean;
  occludingCube: boolean;
  handPixelRatio: number;
  source: "mediapipe-hands" | "ycbcr-skin-fallback";
}

// Pluggable interface allowing MediaPipe Hands in-browser or fast skin-chroma fallback.
export interface HandOcclusionDetector {
  detect(frame: RgbaFrame, cubeRegion: Rect | null): HandOcclusionResult;
}

// Fast YCbCr skin-tone occlusion fallback when MediaPipe Hands model is not loaded.
export class SkinChromaHandDetector implements HandOcclusionDetector {
  detect(frame: RgbaFrame, cubeRegion: Rect | null): HandOcclusionResult {
    const roi: Rect = cubeRegion ?? {
      x: Math.round(frame.width * 0.2),
      y: Math.round(frame.height * 0.2),
      width: Math.round(frame.width * 0.6),
      height: Math.round(frame.height * 0.6),
    };

    const x0 = Math.max(0, Math.floor(roi.x));
    const y0 = Math.max(0, Math.floor(roi.y));
    const x1 = Math.min(frame.width, Math.ceil(roi.x + roi.width));
    const y1 = Math.min(frame.height, Math.ceil(roi.y + roi.height));

    let total = 0;
    let skin = 0;
    for (let y = y0; y < y1; y += 3) {
      const rowOffset = y * frame.width * 4;
      for (let x = x0; x < x1; x += 3) {
        const idx = rowOffset + x * 4;
        const r = frame.data[idx]!;
        const g = frame.data[idx + 1]!;
        const b = frame.data[idx + 2]!;
        // Standard YCbCr skin gamut heuristic.
        const cb = 128 - 0.168736 * r - 0.331264 * g + 0.5 * b;
        const cr = 128 + 0.5 * r - 0.418688 * g - 0.081312 * b;
        if (cb >= 77 && cb <= 127 && cr >= 133 && cr <= 173 && r > 60) {
          skin += 1;
        }
        total += 1;
      }
    }

    const ratio = total > 0 ? skin / total : 0;
    return {
      handsDetected: ratio >= 0.14,
      occludingCube: ratio >= 0.22,
      handPixelRatio: ratio,
      source: "ycbcr-skin-fallback",
    };
  }
}

export interface MediaPipeLandmark {
  x: number;
  y: number;
}

// Adapter wrapping MediaPipe Hands normalized landmarks [0..1] into HandOcclusionDetector.
export class MediaPipeHandsAdapter implements HandOcclusionDetector {
  private latestLandmarks: MediaPipeLandmark[][] = [];
  private readonly fallback = new SkinChromaHandDetector();

  updateLandmarks(hands: MediaPipeLandmark[][]): void {
    this.latestLandmarks = hands;
  }

  detect(frame: RgbaFrame, cubeRegion: Rect | null): HandOcclusionResult {
    if (this.latestLandmarks.length === 0) {
      return this.fallback.detect(frame, cubeRegion);
    }

    const roi: Rect = cubeRegion ?? {
      x: frame.width * 0.25,
      y: frame.height * 0.25,
      width: frame.width * 0.5,
      height: frame.height * 0.5,
    };

    let pointsInside = 0;
    let totalPoints = 0;
    for (const hand of this.latestLandmarks) {
      for (const pt of hand) {
        totalPoints += 1;
        const px = pt.x * frame.width;
        const py = pt.y * frame.height;
        if (px >= roi.x && px <= roi.x + roi.width && py >= roi.y && py <= roi.y + roi.height) {
          pointsInside += 1;
        }
      }
    }

    const ratio = totalPoints > 0 ? pointsInside / totalPoints : 0;
    return {
      handsDetected: true,
      occludingCube: pointsInside >= 4,
      handPixelRatio: ratio,
      source: "mediapipe-hands",
    };
  }
}

export interface PresenceFrameState {
  cubePresent: boolean;
  handOccluded: boolean;
  cubeCoverageRatio: number;
  cubeBounds: Rect | null;
  absentMs: number;
  newEvents: PresenceFlagEvent[];
  allEvents: PresenceFlagEvent[];
}

export class CubePresenceTracker {
  private lastSeenAtMs: number | null = null;
  private absenceStartedAtMs: number | null = null;
  private absenceFlaggedCurrentGap = false;
  private lastCubeBounds: Rect | null = null;
  private readonly events: PresenceFlagEvent[] = [];

  constructor(
    private readonly handDetector: HandOcclusionDetector = new SkinChromaHandDetector()
  ) {}

  reset(): void {
    this.lastSeenAtMs = null;
    this.absenceStartedAtMs = null;
    this.absenceFlaggedCurrentGap = false;
    this.lastCubeBounds = null;
    this.events.length = 0;
  }

  getEvents(): PresenceFlagEvent[] {
    return [...this.events];
  }

  // Evaluates cube-colored pixel presence + hand occlusion for one frame.
  update(
    frame: RgbaFrame,
    calibration: ColorCalibrationProfile,
    nowMs: number,
    overridePresence?: { cubePresent: boolean; handOccluded?: boolean }
  ): PresenceFrameState {
    let cubePresent: boolean;
    let coverageRatio = 0;
    let bounds: Rect | null = null;

    if (overridePresence) {
      cubePresent = overridePresence.cubePresent;
      coverageRatio = cubePresent ? 0.25 : 0;
      bounds = cubePresent
        ? {
            x: Math.round(frame.width * 0.3),
            y: Math.round(frame.height * 0.25),
            width: Math.round(frame.width * 0.4),
            height: Math.round(frame.height * 0.5),
          }
        : null;
    } else {
      const scan = detectCubeBlob(frame, calibration);
      cubePresent = scan.present;
      coverageRatio = scan.coverageRatio;
      bounds = scan.bounds;
    }

    const handInfo =
      overridePresence?.handOccluded !== undefined
        ? {
            handsDetected: overridePresence.handOccluded,
            occludingCube: overridePresence.handOccluded,
            handPixelRatio: overridePresence.handOccluded ? 0.35 : 0,
            source: "ycbcr-skin-fallback" as const,
          }
        : this.handDetector.detect(frame, bounds ?? this.lastCubeBounds);

    const newEvents: PresenceFlagEvent[] = [];

    if (cubePresent) {
      if (bounds) this.lastCubeBounds = bounds;

      // Detect cube-swap pattern: cube left frame for >= SWAP_REENTRY_MIN_ABSENCE_MS, then re-entered.
      if (this.absenceStartedAtMs !== null && this.lastSeenAtMs !== null) {
        const gapMs = nowMs - this.absenceStartedAtMs;
        if (gapMs >= SWAP_REENTRY_MIN_ABSENCE_MS) {
          const ev: PresenceFlagEvent = {
            type: "CUBE_SWAP_SUSPECTED",
            timestampMs: nowMs,
            durationMs: gapMs,
            details: `Cube left frame for ${Math.round(gapMs)}ms and re-entered.`,
          };
          this.events.push(ev);
          newEvents.push(ev);
        }
      }

      this.lastSeenAtMs = nowMs;
      this.absenceStartedAtMs = null;
      this.absenceFlaggedCurrentGap = false;
    } else if (handInfo.occludingCube) {
      // Hand covering cube suppresses false absence / swap flags.
      if (this.absenceStartedAtMs !== null) {
        this.absenceStartedAtMs = nowMs;
      }
    } else {
      if (this.absenceStartedAtMs === null) {
        this.absenceStartedAtMs = nowMs;
        this.absenceFlaggedCurrentGap = false;
      }
      const absentMs = nowMs - this.absenceStartedAtMs;
      if (absentMs >= ABSENCE_FLAG_THRESHOLD_MS && !this.absenceFlaggedCurrentGap) {
        this.absenceFlaggedCurrentGap = true;
        const ev: PresenceFlagEvent = {
          type: "ABSENCE_OVER_1_5S",
          timestampMs: nowMs,
          durationMs: absentMs,
          details: `Cube not visible in frame for ${Math.round(absentMs)}ms.`,
        };
        this.events.push(ev);
        newEvents.push(ev);
      }
    }

    const absentMs = this.absenceStartedAtMs !== null ? Math.max(0, nowMs - this.absenceStartedAtMs) : 0;

    return {
      cubePresent,
      handOccluded: handInfo.occludingCube,
      cubeCoverageRatio: coverageRatio,
      cubeBounds: bounds ?? this.lastCubeBounds,
      absentMs,
      newEvents,
      allEvents: [...this.events],
    };
  }
}

function detectCubeBlob(
  frame: RgbaFrame,
  calibration: ColorCalibrationProfile
): { present: boolean; coverageRatio: number; bounds: Rect | null } {
  const chromaticSamples = [
    calibration.samples.R.lab,
    calibration.samples.O.lab,
    calibration.samples.G.lab,
    calibration.samples.B.lab,
    calibration.samples.Y.lab,
  ];

  const stride = Math.max(2, Math.floor(Math.min(frame.width, frame.height) / 40));
  let total = 0;
  let matched = 0;
  let minX = frame.width;
  let minY = frame.height;
  let maxX = 0;
  let maxY = 0;

  for (let y = 0; y < frame.height; y += stride) {
    const rowOffset = y * frame.width * 4;
    for (let x = 0; x < frame.width; x += stride) {
      total += 1;
      const idx = rowOffset + x * 4;
      const r = frame.data[idx]!;
      const g = frame.data[idx + 1]!;
      const b = frame.data[idx + 2]!;
      const maxC = Math.max(r, g, b);
      const minC = Math.min(r, g, b);
      // Fast saturation gate skips grey/black background before Lab math.
      if (maxC < 45 || maxC - minC < 28) continue;

      const lab = rgbToLab({ r, g, b });
      for (const target of chromaticSamples) {
        if (deltaE2000(lab, target, 2.2) < 18) {
          matched += 1;
          if (x < minX) minX = x;
          if (y < minY) minY = y;
          if (x > maxX) maxX = x;
          if (y > maxY) maxY = y;
          break;
        }
      }
    }
  }

  const coverageRatio = total > 0 ? matched / total : 0;
  const present = coverageRatio >= 0.035;
  const bounds =
    present && maxX > minX && maxY > minY
      ? { x: minX, y: minY, width: maxX - minX, height: maxY - minY }
      : null;

  return { present, coverageRatio, bounds };
}
