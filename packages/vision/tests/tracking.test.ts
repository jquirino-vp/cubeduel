import { describe, expect, it } from "vitest";
import {
  AutoStopDetector,
  CubePresenceTracker,
  DEFAULT_CALIBRATION_PROFILE,
  GridContourCubeDetector,
  LivenessChallengeVerifier,
  createRandomLivenessChallenge,
  reconcileAutoAndManualTimes,
  type RgbaFrame,
} from "../src/index.js";

function makeSolidFrame(r: number, g: number, b: number, width = 160, height = 120): RgbaFrame {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < data.length; i += 4) {
    data[i] = r;
    data[i + 1] = g;
    data[i + 2] = b;
    data[i + 3] = 255;
  }
  return { width, height, data };
}

describe("Phase 3 vision tracking, hand occlusion, auto-stop, and liveness", () => {
  it("flags absence >1.5s and detects cube-swap leave+re-enter, while hand occlusion suppresses false flags", () => {
    const tracker = new CubePresenceTracker();
    const blank = makeSolidFrame(20, 20, 20);

    // Cube present initially
    tracker.update(blank, DEFAULT_CALIBRATION_PROFILE, 0, { cubePresent: true });

    // Hand occludes cube for 2 seconds -> must NOT trigger absence or swap flag
    tracker.update(blank, DEFAULT_CALIBRATION_PROFILE, 500, {
      cubePresent: false,
      handOccluded: true,
    });
    const occluded = tracker.update(blank, DEFAULT_CALIBRATION_PROFILE, 2400, {
      cubePresent: false,
      handOccluded: true,
    });
    expect(occluded.allEvents).toHaveLength(0);

    // Cube returns cleanly after occlusion
    tracker.update(blank, DEFAULT_CALIBRATION_PROFILE, 2600, { cubePresent: true });
    expect(tracker.getEvents()).toHaveLength(0);

    // Now cube leaves frame WITHOUT hand occlusion for 1.8s -> ABSENCE_OVER_1_5S
    tracker.update(blank, DEFAULT_CALIBRATION_PROFILE, 3000, {
      cubePresent: false,
      handOccluded: false,
    });
    const absentState = tracker.update(blank, DEFAULT_CALIBRATION_PROFILE, 4800, {
      cubePresent: false,
      handOccluded: false,
    });
    expect(absentState.newEvents.some((e) => e.type === "ABSENCE_OVER_1_5S")).toBe(true);

    // Cube re-enters frame after absence -> CUBE_SWAP_SUSPECTED
    const reentry = tracker.update(blank, DEFAULT_CALIBRATION_PROFILE, 5100, {
      cubePresent: true,
    });
    expect(reentry.newEvents.some((e) => e.type === "CUBE_SWAP_SUSPECTED")).toBe(true);
  });

  it("triggers auto-stop after 4 uniform high-confidence frames and reconciles >200ms divergence", () => {
    const detector = new GridContourCubeDetector();
    const autoStop = new AutoStopDetector(4, 0.7);
    const greenFrame = makeSolidFrame(20, 150, 64, 320, 180);

    let triggered = false;
    for (let i = 0; i < 4; i += 1) {
      const det = detector.detectFace(greenFrame, DEFAULT_CALIBRATION_PROFILE);
      const res = autoStop.push(det, 1000 + i * 33);
      if (i < 3) expect(res.triggered).toBe(false);
      else {
        expect(res.triggered).toBe(true);
        expect(res.detectionLatencyFrames).toBe(4);
        triggered = true;
      }
    }
    expect(triggered).toBe(true);

    // Within 200ms -> accepts auto time
    const close = reconcileAutoAndManualTimes({ autoStopMs: 11200, manualStopMs: 11340 });
    expect(close.divergedOver200ms).toBe(false);
    expect(close.chosenTimeMs).toBe(11200);

    // >200ms divergence -> prefers manual unless manual is flagged
    const diverged = reconcileAutoAndManualTimes({ autoStopMs: 11000, manualStopMs: 11500 });
    expect(diverged.divergedOver200ms).toBe(true);
    expect(diverged.chosenTimeMs).toBe(11500);
    expect(diverged.source).toBe("manual");

    const divergedManualFlagged = reconcileAutoAndManualTimes({
      autoStopMs: 11000,
      manualStopMs: 11500,
      manualFlagged: true,
    });
    expect(divergedManualFlagged.chosenTimeMs).toBe(11000);
    expect(divergedManualFlagged.source).toBe("auto");
  });

  it("generates randomized liveness challenges and verifies matching center color", () => {
    const challenge = createRandomLivenessChallenge(10_000);
    expect(challenge.prompt.length).toBeGreaterThan(10);
    expect(challenge.delayMs).toBeGreaterThanOrEqual(600);

    const detector = new GridContourCubeDetector();
    const verifier = new LivenessChallengeVerifier("R", 6);
    const redFrame = makeSolidFrame(186, 26, 34, 320, 180);

    let passed = false;
    for (let i = 0; i < 6; i += 1) {
      const det = detector.detectFace(redFrame, DEFAULT_CALIBRATION_PROFILE);
      const res = verifier.push(det);
      passed = res.passed;
    }
    expect(passed).toBe(true);
  });
});
