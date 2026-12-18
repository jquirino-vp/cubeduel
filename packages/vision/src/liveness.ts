import { STANDARD_COLORS, type CubeColor, type LivenessChallengeSpec } from "@cubeduel/shared";
import type { FaceDetectionResult } from "./detector.js";

const COLOR_LABELS: Record<CubeColor, string> = {
  W: "White",
  R: "Red",
  G: "Green",
  Y: "Yellow",
  O: "Orange",
  B: "Blue",
};

const PROMPT_TEMPLATES: ReadonlyArray<(colorName: string) => string> = [
  (c) => `Show the ${c} center facing the camera`,
  (c) => `Tilt the cube so the ${c} face points toward the camera`,
  (c) => `Hold the ${c} center steady inside the 3x3 guide`,
];

export function createRandomLivenessChallenge(nowMs = Date.now()): LivenessChallengeSpec {
  const buf = new Uint32Array(3);
  globalThis.crypto.getRandomValues(buf);
  const color = STANDARD_COLORS[buf[0]! % STANDARD_COLORS.length]!;
  const template = PROMPT_TEMPLATES[buf[1]! % PROMPT_TEMPLATES.length]!;
  const delayMs = 600 + (buf[2]! % 1400);

  return {
    id: `live_${nowMs.toString(36)}_${(buf[0]! % 10000).toString(36)}`,
    targetColor: color,
    prompt: template(COLOR_LABELS[color]),
    delayMs,
    issuedAtMs: nowMs,
  };
}

export interface LivenessProgress {
  passed: boolean;
  progress: number;
  observedColor: CubeColor | null;
  confidence: number;
}

export class LivenessChallengeVerifier {
  private streak = 0;

  constructor(
    private readonly targetColor: CubeColor,
    private readonly requiredFrames = 6,
    private readonly minCenterConfidence = 0.55
  ) {}

  reset(): void {
    this.streak = 0;
  }

  push(detection: FaceDetectionResult): LivenessProgress {
    const center = detection.stickers[4];
    if (!center) {
      this.streak = 0;
      return { passed: false, progress: 0, observedColor: null, confidence: 0 };
    }

    if (center.color === this.targetColor && center.confidence >= this.minCenterConfidence) {
      this.streak += 1;
    } else {
      this.streak = Math.max(0, this.streak - 1);
    }

    const passed = this.streak >= this.requiredFrames;
    return {
      passed,
      progress: Math.min(1, this.streak / this.requiredFrames),
      observedColor: center.color,
      confidence: center.confidence,
    };
  }
}
