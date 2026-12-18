import type { CubeColor } from "@cubeduel/shared";
import type { FaceDetectionResult } from "./detector.js";

export const AUTO_STOP_CONSECUTIVE_FRAMES = 4;
export const AUTO_MANUAL_DIVERGENCE_THRESHOLD_MS = 200;

export interface AutoStopUpdate {
  triggered: boolean;
  uniformStreak: number;
  requiredFrames: number;
  detectionLatencyFrames: number;
  estimatedLatencyMs: number;
  detectedColor: CubeColor | null;
}

export class AutoStopDetector {
  private streak = 0;
  private lastColor: CubeColor | null = null;
  private firstUniformAtMs: number | null = null;
  private triggered = false;

  constructor(
    private readonly requiredFrames = AUTO_STOP_CONSECUTIVE_FRAMES,
    private readonly minMeanConfidence = 0.72
  ) {}

  reset(): void {
    this.streak = 0;
    this.lastColor = null;
    this.firstUniformAtMs = null;
    this.triggered = false;
  }

  push(detection: FaceDetectionResult, nowMs: number): AutoStopUpdate {
    if (this.triggered) {
      return {
        triggered: true,
        uniformStreak: this.requiredFrames,
        requiredFrames: this.requiredFrames,
        detectionLatencyFrames: this.requiredFrames,
        estimatedLatencyMs: 0,
        detectedColor: this.lastColor,
      };
    }

    const first = detection.colors[0]!;
    const allUniform =
      detection.accepted &&
      detection.meanConfidence >= this.minMeanConfidence &&
      detection.colors.every((c) => c === first);

    if (!allUniform) {
      this.streak = 0;
      this.lastColor = null;
      this.firstUniformAtMs = null;
      return {
        triggered: false,
        uniformStreak: 0,
        requiredFrames: this.requiredFrames,
        detectionLatencyFrames: 0,
        estimatedLatencyMs: 0,
        detectedColor: null,
      };
    }

    if (this.lastColor === first) {
      this.streak += 1;
    } else {
      this.lastColor = first;
      this.streak = 1;
      this.firstUniformAtMs = nowMs;
    }

    if (this.streak >= this.requiredFrames) {
      this.triggered = true;
      const latencyMs =
        this.firstUniformAtMs !== null ? Math.max(0, Math.round(nowMs - this.firstUniformAtMs)) : 0;
      return {
        triggered: true,
        uniformStreak: this.streak,
        requiredFrames: this.requiredFrames,
        detectionLatencyFrames: this.streak,
        estimatedLatencyMs: latencyMs,
        detectedColor: first,
      };
    }

    return {
      triggered: false,
      uniformStreak: this.streak,
      requiredFrames: this.requiredFrames,
      detectionLatencyFrames: this.streak,
      estimatedLatencyMs:
        this.firstUniformAtMs !== null ? Math.max(0, Math.round(nowMs - this.firstUniformAtMs)) : 0,
      detectedColor: first,
    };
  }
}

export interface TimingReconciliationInput {
  autoStopMs: number | null;
  manualStopMs: number | null;
  manualFlagged?: boolean;
}

export interface TimingReconciliationResult {
  chosenTimeMs: number | null;
  source: "manual" | "auto" | "none";
  divergedOver200ms: boolean;
  diffMs: number | null;
}

// Implements plan.md rule: if auto and manual differ by >200ms, record both and use
// manual time unless the manual time was flagged.
export function reconcileAutoAndManualTimes(
  input: TimingReconciliationInput
): TimingReconciliationResult {
  const { autoStopMs, manualStopMs, manualFlagged = false } = input;

  if (autoStopMs === null && manualStopMs === null) {
    return { chosenTimeMs: null, source: "none", divergedOver200ms: false, diffMs: null };
  }
  if (manualStopMs === null) {
    return { chosenTimeMs: autoStopMs, source: "auto", divergedOver200ms: false, diffMs: null };
  }
  if (autoStopMs === null) {
    return { chosenTimeMs: manualStopMs, source: "manual", divergedOver200ms: false, diffMs: null };
  }

  const diffMs = Math.abs(autoStopMs - manualStopMs);
  const divergedOver200ms = diffMs > AUTO_MANUAL_DIVERGENCE_THRESHOLD_MS;

  if (divergedOver200ms) {
    return manualFlagged
      ? { chosenTimeMs: autoStopMs, source: "auto", divergedOver200ms: true, diffMs }
      : { chosenTimeMs: manualStopMs, source: "manual", divergedOver200ms: true, diffMs };
  }

  return { chosenTimeMs: autoStopMs, source: "auto", divergedOver200ms: false, diffMs };
}
