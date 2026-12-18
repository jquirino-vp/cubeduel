import {
  FACE_ORDER,
  STANDARD_FACE_COLORS,
  isSolvedFacelets,
  matchesScrambleInAnyOrientation,
  validateCubeFacelets,
  type CubeColor,
  type CubeValidationResult,
  type FaceName,
} from "@cubeduel/shared";
import type { FaceDetectionResult } from "./detector.js";

export const STABLE_FRAMES_REQUIRED = 10;

export interface ScanStepGuide {
  face: FaceName;
  expectedCenter: CubeColor;
  topColor: CubeColor;
  leftColor: CubeColor;
  rightColor: CubeColor;
  label: string;
  instruction: string;
}

// Guided 6-face rotation sequence preserving standard URFDLB sticker orientation.
export const GUIDED_SCAN_STEPS: readonly ScanStepGuide[] = [
  {
    face: "F",
    expectedCenter: "G",
    topColor: "W",
    leftColor: "O",
    rightColor: "R",
    label: "Front (Green center)",
    instruction: "Hold Green facing the camera with White on top.",
  },
  {
    face: "R",
    expectedCenter: "R",
    topColor: "W",
    leftColor: "G",
    rightColor: "B",
    label: "Right (Red center)",
    instruction: "Turn the whole cube 90 degrees left (Red toward camera, White still on top).",
  },
  {
    face: "B",
    expectedCenter: "B",
    topColor: "W",
    leftColor: "R",
    rightColor: "O",
    label: "Back (Blue center)",
    instruction: "Turn 90 degrees left again (Blue toward camera, White still on top).",
  },
  {
    face: "L",
    expectedCenter: "O",
    topColor: "W",
    leftColor: "B",
    rightColor: "G",
    label: "Left (Orange center)",
    instruction: "Turn 90 degrees left again (Orange toward camera, White still on top).",
  },
  {
    face: "U",
    expectedCenter: "W",
    topColor: "B",
    leftColor: "O",
    rightColor: "R",
    label: "Up (White center)",
    instruction: "Return to Green front, then tilt the top down so White faces the camera (Blue on top, Green on bottom).",
  },
  {
    face: "D",
    expectedCenter: "Y",
    topColor: "G",
    leftColor: "O",
    rightColor: "R",
    label: "Down (Yellow center)",
    instruction: "From Green front, tilt the bottom up so Yellow faces the camera (Green on top, Blue on bottom).",
  },
];

export interface LockedFaceRecord {
  face: FaceName;
  colors: CubeColor[];
  confidence: number;
  lockedAtMs: number;
  keyframeDataUrl?: string;
}

export interface StabilityUpdate {
  locked: boolean;
  progress: number;
  stableCount: number;
  requiredCount: number;
  candidateKey: string | null;
}

export class FaceStabilityTracker {
  private lastKey: string | null = null;
  private streak = 0;

  constructor(private readonly requiredFrames = STABLE_FRAMES_REQUIRED) {}

  reset(): void {
    this.lastKey = null;
    this.streak = 0;
  }

  push(detection: FaceDetectionResult, expectedCenter?: CubeColor): StabilityUpdate {
    if (!detection.accepted) {
      this.streak = 0;
      this.lastKey = null;
      return {
        locked: false,
        progress: 0,
        stableCount: 0,
        requiredCount: this.requiredFrames,
        candidateKey: null,
      };
    }

    if (expectedCenter && detection.colors[4] !== expectedCenter) {
      this.streak = 0;
      this.lastKey = null;
      return {
        locked: false,
        progress: 0,
        stableCount: 0,
        requiredCount: this.requiredFrames,
        candidateKey: null,
      };
    }

    const key = detection.colors.join("");
    if (key === this.lastKey) {
      this.streak += 1;
    } else {
      this.lastKey = key;
      this.streak = 1;
    }

    const locked = this.streak >= this.requiredFrames;
    return {
      locked,
      progress: Math.min(1, this.streak / this.requiredFrames),
      stableCount: this.streak,
      requiredCount: this.requiredFrames,
      candidateKey: key,
    };
  }
}

export interface FullScanEvaluation {
  complete: boolean;
  facelets: string | null;
  validation: CubeValidationResult | null;
  matchesTarget: boolean;
  perFaceConfidence: Record<FaceName, number>;
}

// Reconstructs the 54-sticker URFDLB string from scanned faces anchored by their centers.
export function assemble54Facelets(
  faces: Partial<Record<FaceName, LockedFaceRecord>>
): string | null {
  let out = "";
  for (const face of FACE_ORDER) {
    const rec = faces[face];
    if (!rec || rec.colors.length !== 9) return null;
    out += rec.colors.join("");
  }
  return out;
}

export function evaluateFullCubeScan(
  faces: Partial<Record<FaceName, LockedFaceRecord>>,
  mode: { kind: "scramble"; scramble: string } | { kind: "solved" }
): FullScanEvaluation {
  const perFaceConfidence: Record<FaceName, number> = {
    U: faces.U?.confidence ?? 0,
    R: faces.R?.confidence ?? 0,
    F: faces.F?.confidence ?? 0,
    D: faces.D?.confidence ?? 0,
    L: faces.L?.confidence ?? 0,
    B: faces.B?.confidence ?? 0,
  };

  const facelets = assemble54Facelets(faces);
  if (!facelets) {
    return {
      complete: false,
      facelets: null,
      validation: null,
      matchesTarget: false,
      perFaceConfidence,
    };
  }

  const validation = validateCubeFacelets(facelets);
  let matchesTarget = false;
  if (validation.valid) {
    matchesTarget =
      mode.kind === "solved"
        ? isSolvedFacelets(facelets)
        : matchesScrambleInAnyOrientation(facelets, mode.scramble);
  }

  return {
    complete: true,
    facelets,
    validation,
    matchesTarget,
    perFaceConfidence,
  };
}

export function faceNameForStandardCenter(color: CubeColor): FaceName {
  for (const face of FACE_ORDER) {
    if (STANDARD_FACE_COLORS[face] === color) return face;
  }
  return "F";
}

// Creates a deterministic SHA-256 hex digest binding verification payload to server nonce.
export async function computeVerificationSignature(input: {
  nonce: string;
  matchId: string;
  kind: "scramble" | "solved";
  facelets: string;
  timestampMs: number;
}): Promise<string> {
  const message = `${input.nonce}|${input.matchId}|${input.kind}|${input.facelets}|${input.timestampMs}`;
  const encoded = new TextEncoder().encode(message);
  const digest = await globalThis.crypto.subtle.digest("SHA-256", encoded);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}
