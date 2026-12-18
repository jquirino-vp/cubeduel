import { useCallback, useEffect, useRef, useState } from "react";
import type { CubeColor, FaceName } from "@cubeduel/shared";
import {
  FaceStabilityTracker,
  GUIDED_SCAN_STEPS,
  STABLE_FRAMES_REQUIRED,
  evaluateFullCubeScan,
  type FaceDetectionResult,
  type LockedFaceRecord,
} from "@cubeduel/vision";
import { useVisionStore } from "../../stores/visionStore";
import { VisionWorkerClient } from "../../workers/visionClient";
import { CubeNetPreview } from "./CubeNetPreview";

export interface CompletedScanOutput {
  facelets: string;
  perFaceConfidence: Record<FaceName, number>;
  avgFrameMs: number;
  keyframes: Array<{ face: FaceName; dataUrl: string; capturedAtMs: number }>;
  matchesTarget: boolean;
}

interface GuidedCubeScannerProps {
  mode: { kind: "scramble"; scramble: string } | { kind: "solved" };
  externalStream?: MediaStream | null;
  deadlineMs?: number | null;
  showDebugOverlay?: boolean;
  onScanComplete: (output: CompletedScanOutput) => void;
  onTimeout?: () => void;
}

const STICKER_DRAW_COLORS: Record<CubeColor, string> = {
  W: "#F8F8F5",
  Y: "#F2D524",
  R: "#DC2626",
  O: "#F97316",
  G: "#16A34A",
  B: "#2563EB",
};

const COLOR_FULL_NAME: Record<CubeColor, string> = {
  W: "White",
  Y: "Yellow",
  R: "Red",
  O: "Orange",
  G: "Green",
  B: "Blue",
};

function captureDownscaledKeyframe(video: HTMLVideoElement): string {
  const c = document.createElement("canvas");
  c.width = 160;
  c.height = 120;
  const ctx = c.getContext("2d");
  if (!ctx) return "";
  ctx.drawImage(video, 0, 0, 160, 120);
  return c.toDataURL("image/jpeg", 0.65);
}

export function GuidedCubeScanner({
  mode,
  externalStream,
  deadlineMs = null,
  showDebugOverlay = false,
  onScanComplete,
  onTimeout,
}: GuidedCubeScannerProps) {
  const calibration = useVisionStore((s) => s.calibration);

  const videoRef = useRef<HTMLVideoElement>(null);
  const overlayRef = useRef<HTMLCanvasElement>(null);
  const ownStreamRef = useRef<MediaStream | null>(null);
  const workerRef = useRef<VisionWorkerClient | null>(null);
  const trackerRef = useRef<FaceStabilityTracker>(new FaceStabilityTracker(STABLE_FRAMES_REQUIRED));
  const frameTimesRef = useRef<number[]>([]);
  const submittedRef = useRef(false);

  const [cameraError, setCameraError] = useState<string | null>(null);
  const [frameSize, setFrameSize] = useState<{ w: number; h: number }>({ w: 320, h: 180 });
  const [guideScale, setGuideScale] = useState<number>(0.62);
  const [mirrorPreview, setMirrorPreview] = useState<boolean>(true);
  const [activeStepIdx, setActiveStepIdx] = useState(0);
  const [lockedFaces, setLockedFaces] = useState<Partial<Record<FaceName, LockedFaceRecord>>>({});
  const [stabilityProgress, setStabilityProgress] = useState(0);
  const [lastDetection, setLastDetection] = useState<FaceDetectionResult | null>(null);
  const [workerMode, setWorkerMode] = useState<string>("initializing");
  const [secondsLeft, setSecondsLeft] = useState<number | null>(null);

  const activeStep = GUIDED_SCAN_STEPS[activeStepIdx]!;

  // Reset scanner state if target scramble/mode changes.
  const modeKey = mode.kind === "scramble" ? `scramble:${mode.scramble}` : "solved";
  useEffect(() => {
    setLockedFaces({});
    setActiveStepIdx(0);
    setStabilityProgress(0);
    trackerRef.current.reset();
    submittedRef.current = false;
  }, [modeKey]);

  // Post-solve countdown timer (e.g., 20 seconds).
  useEffect(() => {
    if (!deadlineMs) {
      setSecondsLeft(null);
      return;
    }
    const tick = setInterval(() => {
      const remain = Math.max(0, Math.ceil((deadlineMs - Date.now()) / 1000));
      setSecondsLeft(remain);
      if (remain === 0 && !submittedRef.current) {
        onTimeout?.();
      }
    }, 200);
    return () => clearInterval(tick);
  }, [deadlineMs, onTimeout]);

  // Attach webcam stream (reuses existing match stream when provided).
  useEffect(() => {
    let cancelled = false;

    async function setupStream() {
      if (externalStream) {
        if (videoRef.current) videoRef.current.srcObject = externalStream;
        setCameraError(null);
        return;
      }

      if (!navigator.mediaDevices?.getUserMedia) {
        setCameraError("Webcam access is unavailable in this browser.");
        return;
      }

      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: { width: { ideal: 640 }, height: { ideal: 360 }, frameRate: { ideal: 30 } },
          audio: false,
        });
        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        ownStreamRef.current = stream;
        if (videoRef.current) videoRef.current.srcObject = stream;
        setCameraError(null);
      } catch (err) {
        if (!cancelled) {
          setCameraError(err instanceof Error ? err.message : "Camera permission denied");
        }
      }
    }

    void setupStream();

    return () => {
      cancelled = true;
      ownStreamRef.current?.getTracks().forEach((t) => t.stop());
      ownStreamRef.current = null;
    };
  }, [externalStream]);

  const lockFaceRecord = useCallback((stepIdx: number, det: FaceDetectionResult) => {
    const step = GUIDED_SCAN_STEPS[stepIdx]!;
    const keyframeDataUrl = videoRef.current
      ? captureDownscaledKeyframe(videoRef.current)
      : undefined;

    setLockedFaces((prev) => {
      const next: Partial<Record<FaceName, LockedFaceRecord>> = {
        ...prev,
        [step.face]: {
          face: step.face,
          colors: det.colors,
          confidence: det.meanConfidence,
          lockedAtMs: Date.now(),
          keyframeDataUrl,
        },
      };

      const nextUnlocked = GUIDED_SCAN_STEPS.findIndex((s) => !next[s.face]);
      if (nextUnlocked !== -1) {
        setActiveStepIdx(nextUnlocked);
      }
      return next;
    });
    trackerRef.current.reset();
    setStabilityProgress(0);
  }, []);

  // Vision detection loop running in Web Worker (<33ms/frame budget) at exact native aspect ratio.
  useEffect(() => {
    const client = new VisionWorkerClient();
    workerRef.current = client;
    setWorkerMode(client.mode);

    let stopped = false;
    let busy = false;

    async function loop() {
      if (stopped) return;
      const video = videoRef.current;
      const overlay = overlayRef.current;

      if (video && overlay && video.readyState >= 2 && video.videoWidth > 0 && !busy) {
        busy = true;
        try {
          const { detection: det, frameWidth, frameHeight } = await client.detectFromVideo(
            video,
            calibration,
            { guideScale }
          );
          if (stopped) return;

          setFrameSize((prev) =>
            prev.w === frameWidth && prev.h === frameHeight
              ? prev
              : { w: frameWidth, h: frameHeight }
          );
          setLastDetection(det);
          frameTimesRef.current.push(det.frameTimeMs);
          if (frameTimesRef.current.length > 60) frameTimesRef.current.shift();

          // Draw 1:1 transparent 3x3 guide overlay so the physical cube remains clearly visible.
          // When mirrorPreview is enabled, map raw camera x -> mirrored screen x so badges sit
          // directly over each physical sticker while det.colors[0..8] keeps true cube L->R order.
          overlay.width = frameWidth;
          overlay.height = frameHeight;
          const ctx = overlay.getContext("2d");
          if (ctx) {
            ctx.clearRect(0, 0, frameWidth, frameHeight);

            const mapX = (rawX: number, rectW: number) =>
              mirrorPreview ? frameWidth - rawX - rectW : rawX;

            const boxX = mapX(det.cubeBox.x, det.cubeBox.width);
            const { y, width, height } = det.cubeBox;
            ctx.strokeStyle = det.accepted ? "#4ADE80" : "#FFFFFF";
            ctx.lineWidth = 2;
            ctx.strokeRect(boxX, y, width, height);

            // Inner 3x3 grid lines
            const cw = width / 3;
            const ch = height / 3;
            ctx.strokeStyle = "rgba(255,255,255,0.75)";
            ctx.lineWidth = 1;
            for (let k = 1; k <= 2; k += 1) {
              ctx.beginPath();
              ctx.moveTo(boxX + cw * k, y);
              ctx.lineTo(boxX + cw * k, y + height);
              ctx.stroke();

              ctx.beginPath();
              ctx.moveTo(boxX, y + ch * k);
              ctx.lineTo(boxX + width, y + ch * k);
              ctx.stroke();
            }

            // Edge orientation cues around the guide box
            const step = GUIDED_SCAN_STEPS[activeStepIdx];
            if (step) {
              ctx.font = "bold 9px monospace";
              ctx.textAlign = "center";
              ctx.textBaseline = "bottom";
              ctx.fillStyle = "rgba(0,0,0,0.7)";
              ctx.fillRect(boxX + width / 2 - 34, Math.max(0, y - 13), 68, 12);
              ctx.fillStyle = "#FFFFFF";
              ctx.fillText(
                `TOP: ${COLOR_FULL_NAME[step.topColor]}`,
                boxX + width / 2,
                Math.max(10, y - 2)
              );
            }

            // Transparent sampling reticle + small top-left color pill per cell
            det.stickerBoxes.forEach((box, idx) => {
              const st = det.stickers[idx]!;
              const drawBoxX = mapX(box.x, box.width);
              ctx.strokeStyle = "rgba(255,255,255,0.85)";
              ctx.lineWidth = 1;
              ctx.strokeRect(drawBoxX, box.y, box.width, box.height);

              const rawCellX = det.cubeBox.x + (idx % 3) * cw;
              const cellX = mapX(rawCellX, cw);
              const cellY = y + Math.floor(idx / 3) * ch;
              const pillW = showDebugOverlay ? 28 : 14;
              const pillH = 12;

              ctx.fillStyle = STICKER_DRAW_COLORS[st.color];
              ctx.fillRect(cellX + 2, cellY + 2, pillW, pillH);
              ctx.strokeStyle = "#161513";
              ctx.lineWidth = 1;
              ctx.strokeRect(cellX + 2, cellY + 2, pillW, pillH);

              ctx.fillStyle =
                st.color === "W" || st.color === "Y" || st.color === "O" ? "#161513" : "#FFFFFF";
              ctx.font = "bold 8px monospace";
              ctx.textAlign = "center";
              ctx.textBaseline = "middle";
              const label = showDebugOverlay
                ? `${st.color}${Math.round(st.confidence * 100)}`
                : st.color;
              ctx.fillText(label, cellX + 2 + pillW / 2, cellY + 2 + pillH / 2 + 0.5);
            });
          }

          const step = GUIDED_SCAN_STEPS[activeStepIdx];
          if (step && !lockedFaces[step.face]) {
            const update = trackerRef.current.push(det, step.expectedCenter);
            setStabilityProgress(update.progress);
            if (update.locked) {
              lockFaceRecord(activeStepIdx, det);
            }
          }
        } catch {
          // Ignore transient frame decode issues while video initializes.
        } finally {
          busy = false;
        }
      }

      if (!stopped) {
        requestAnimationFrame(() => {
          void loop();
        });
      }
    }

    const raf = requestAnimationFrame(() => {
      void loop();
    });

    return () => {
      stopped = true;
      cancelAnimationFrame(raf);
      client.dispose();
      workerRef.current = null;
    };
  }, [activeStepIdx, calibration, guideScale, lockFaceRecord, lockedFaces, mirrorPreview, showDebugOverlay]);

  const evaluation = evaluateFullCubeScan(lockedFaces, mode);
  const avgFrameMs =
    frameTimesRef.current.length > 0
      ? frameTimesRef.current.reduce((a, b) => a + b, 0) / frameTimesRef.current.length
      : 0;

  useEffect(() => {
    if (!evaluation.complete || !evaluation.facelets || submittedRef.current) return;
    if (evaluation.validation?.valid && evaluation.matchesTarget) {
      submittedRef.current = true;
      const keyframes = GUIDED_SCAN_STEPS.map((s) => lockedFaces[s.face])
        .filter((rec): rec is LockedFaceRecord => Boolean(rec?.keyframeDataUrl))
        .map((rec) => ({
          face: rec.face,
          dataUrl: rec.keyframeDataUrl!,
          capturedAtMs: rec.lockedAtMs,
        }));

      onScanComplete({
        facelets: evaluation.facelets,
        perFaceConfidence: evaluation.perFaceConfidence,
        avgFrameMs,
        keyframes,
        matchesTarget: true,
      });
    }
  }, [avgFrameMs, evaluation, lockedFaces, onScanComplete]);

  function handleRescanFace(face: FaceName) {
    const idx = GUIDED_SCAN_STEPS.findIndex((s) => s.face === face);
    if (idx === -1) return;
    setLockedFaces((prev) => {
      const next = { ...prev };
      delete next[face];
      return next;
    });
    setActiveStepIdx(idx);
    trackerRef.current.reset();
    setStabilityProgress(0);
    submittedRef.current = false;
  }

  function handleResetAll() {
    setLockedFaces({});
    setActiveStepIdx(0);
    trackerRef.current.reset();
    setStabilityProgress(0);
    submittedRef.current = false;
  }

  function handleSubmitDisputedAnyway() {
    if (!evaluation.facelets) return;
    submittedRef.current = true;
    const keyframes = GUIDED_SCAN_STEPS.map((s) => lockedFaces[s.face])
      .filter((rec): rec is LockedFaceRecord => Boolean(rec?.keyframeDataUrl))
      .map((rec) => ({
        face: rec.face,
        dataUrl: rec.keyframeDataUrl!,
        capturedAtMs: rec.lockedAtMs,
      }));
    onScanComplete({
      facelets: evaluation.facelets,
      perFaceConfidence: evaluation.perFaceConfidence,
      avgFrameMs,
      keyframes,
      matchesTarget: evaluation.matchesTarget,
    });
  }

  const lockedCount = Object.keys(lockedFaces).length;
  const ringRadius = 22;
  const ringCircumference = 2 * Math.PI * ringRadius;
  const ringOffset = ringCircumference * (1 - stabilityProgress);

  return (
    <section
      aria-label="Guided 6-face cube scanner"
      className="surface-card rounded-lg p-5 space-y-5"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <div>
          <h2 className="text-lg font-bold">
            {mode.kind === "scramble"
              ? "Guided 6-face scramble verification"
              : "Guided 6-face solved-state verification"}
          </h2>
          <p className="text-xs sm:text-sm" style={{ color: "var(--ink-secondary)" }}>
            One camera sees at most 3 faces at once, so hold each face flat inside the square 3x3
            guide for {STABLE_FRAMES_REQUIRED} frames to lock all 6 faces.
          </p>
        </div>

        <div className="flex items-center gap-3">
          {secondsLeft !== null && (
            <span
              className="font-timer text-sm font-bold px-2.5 py-1 rounded"
              style={{
                backgroundColor: secondsLeft <= 6 ? "var(--danger-surface)" : "var(--bg-subtle)",
                color: secondsLeft <= 6 ? "var(--danger)" : "var(--ink-primary)",
              }}
            >
              Scan timer: {secondsLeft}s
            </span>
          )}
          <span className="font-timer text-xs" style={{ color: "var(--ink-secondary)" }}>
            {lockedCount}/6 faces | {avgFrameMs.toFixed(1)} ms/f ({workerMode})
          </span>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        <div className="lg:col-span-6 space-y-3">
          <div
            className="relative w-full overflow-hidden rounded-md bg-black"
            style={{ aspectRatio: `${frameSize.w} / ${frameSize.h}` }}
          >
            <video
              ref={videoRef}
              autoPlay
              muted
              playsInline
              width={640}
              height={360}
              className="h-full w-full object-fill"
              style={{ transform: mirrorPreview ? "scaleX(-1)" : undefined }}
            />
            <canvas
              ref={overlayRef}
              width={frameSize.w}
              height={frameSize.h}
              className="pointer-events-none absolute inset-0 h-full w-full"
            />
            {cameraError && (
              <div className="absolute inset-0 flex items-center justify-center p-4 text-center text-sm text-white bg-black/80">
                {cameraError}
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-4 text-xs">
            <div className="flex items-center gap-2 flex-1 min-w-44">
              <label htmlFor="guide-scale-slider" className="font-semibold shrink-0">
                Guide box: {Math.round(guideScale * 100)}%
              </label>
              <input
                id="guide-scale-slider"
                type="range"
                min={0.35}
                max={0.82}
                step={0.02}
                value={guideScale}
                onChange={(e) => setGuideScale(Number(e.target.value))}
                className="w-full"
              />
            </div>
            <label className="inline-flex items-center gap-2 font-semibold min-h-11">
              <input
                type="checkbox"
                checked={mirrorPreview}
                onChange={(e) => setMirrorPreview(e.target.checked)}
                className="h-4 w-4"
              />
              <span>Mirror camera preview</span>
            </label>
          </div>

          {lastDetection && !lastDetection.lighting.ok && (
            <div
              className="rounded-md p-2.5 text-xs"
              style={{ backgroundColor: "var(--danger-surface)", color: "var(--danger)" }}
            >
              {lastDetection.lighting.warnings[0]}
            </div>
          )}
        </div>

        <div className="lg:col-span-6 space-y-4">
          <div
            className="rounded-md p-4 border flex items-center gap-4"
            style={{
              backgroundColor: "var(--bg-subtle)",
              borderColor: "var(--border-subtle)",
            }}
          >
            <svg width="56" height="56" viewBox="0 0 56 56" className="shrink-0" aria-hidden="true">
              <circle
                cx="28"
                cy="28"
                r={ringRadius}
                fill="none"
                stroke="var(--border-subtle)"
                strokeWidth="5"
              />
              <circle
                cx="28"
                cy="28"
                r={ringRadius}
                fill="none"
                stroke="var(--accent-text)"
                strokeWidth="5"
                strokeDasharray={ringCircumference}
                strokeDashoffset={ringOffset}
                transform="rotate(-90 28 28)"
              />
              <text
                x="28"
                y="32"
                textAnchor="middle"
                fontSize="12"
                fontWeight="700"
                fill="var(--ink-primary)"
                className="font-timer"
              >
                {Math.round(stabilityProgress * 100)}%
              </text>
            </svg>

            <div className="min-w-0 flex-1">
              <div className="font-bold text-base">
                {lockedCount === 6 ? "All 6 faces captured" : `Show ${activeStep.label}`}
              </div>
              <p className="text-sm mt-0.5" style={{ color: "var(--ink-secondary)" }}>
                {lockedCount === 6
                  ? "Evaluating reconstructed 54-sticker state."
                  : activeStep.instruction}
              </p>
              {lockedCount < 6 && (
                <p className="font-timer text-xs mt-1" style={{ color: "var(--ink-secondary)" }}>
                  Orientation: Top {COLOR_FULL_NAME[activeStep.topColor]} | Left{" "}
                  {COLOR_FULL_NAME[activeStep.leftColor]} | Right{" "}
                  {COLOR_FULL_NAME[activeStep.rightColor]}
                </p>
              )}
              {lastDetection && lockedCount < 6 && (
                <p className="font-timer text-xs mt-0.5" style={{ color: "var(--ink-secondary)" }}>
                  Center detected: {lastDetection.colors[4]} (expected {activeStep.expectedCenter}) |
                  Min conf: {Math.round(lastDetection.minConfidence * 100)}%
                </p>
              )}
            </div>
          </div>

          <div className="grid grid-cols-3 gap-2">
            {GUIDED_SCAN_STEPS.map((step, idx) => {
              const rec = lockedFaces[step.face];
              const isCurrent = idx === activeStepIdx && !rec;
              const isSuspect = evaluation.validation?.suspectFaces.includes(step.face) ?? false;

              return (
                <button
                  key={step.face}
                  type="button"
                  onClick={() => handleRescanFace(step.face)}
                  className="min-h-11 rounded-md px-2.5 py-2 text-left text-xs border"
                  style={{
                    backgroundColor: isSuspect
                      ? "var(--danger-surface)"
                      : rec
                        ? "var(--ready-surface)"
                        : isCurrent
                          ? "var(--bg-subtle)"
                          : "var(--bg-surface)",
                    borderColor: isSuspect
                      ? "var(--danger)"
                      : isCurrent
                        ? "var(--accent)"
                        : "var(--border-strong)",
                    color: isSuspect ? "var(--danger)" : "var(--ink-primary)",
                  }}
                >
                  <div className="font-bold">
                    {step.face} ({step.expectedCenter})
                  </div>
                  <div className="font-timer text-[11px]">
                    {rec
                      ? `Locked ${Math.round(rec.confidence * 100)}%`
                      : isCurrent
                        ? "Scanning"
                        : "Pending"}
                  </div>
                </button>
              );
            })}
          </div>

          <div className="flex flex-wrap gap-2">
            {lockedCount < 6 && lastDetection && (
              <button
                type="button"
                className="btn-secondary text-sm"
                disabled={lastDetection.colors[4] !== activeStep.expectedCenter}
                onClick={() => lockFaceRecord(activeStepIdx, lastDetection)}
              >
                Lock {activeStep.face} face now
              </button>
            )}
            <button type="button" onClick={handleResetAll} className="btn-secondary text-sm">
              Rescan all 6 faces
            </button>
          </div>
        </div>
      </div>

      {showDebugOverlay && lastDetection && (
        <div
          className="rounded-md p-3 border space-y-2"
          style={{ backgroundColor: "var(--bg-subtle)", borderColor: "var(--border-subtle)" }}
        >
          <p className="text-xs font-semibold">Live 3x3 sticker diagnostics (cell 0..8)</p>
          <div className="grid grid-cols-3 gap-2 font-timer text-[11px]">
            {lastDetection.stickers.map((st, idx) => (
              <div
                key={idx}
                className="rounded p-2 border flex items-center gap-2"
                style={{ backgroundColor: "var(--bg-surface)", borderColor: "var(--border-subtle)" }}
              >
                <span
                  aria-hidden="true"
                  className="inline-block h-4 w-4 shrink-0 rounded border border-black/30"
                  style={{ backgroundColor: `rgb(${st.rgb.r},${st.rgb.g},${st.rgb.b})` }}
                />
                <div className="min-w-0">
                  <div className="font-bold">
                    #{idx}: {st.color} ({Math.round(st.confidence * 100)}%)
                  </div>
                  <div style={{ color: "var(--ink-secondary)" }}>
                    dE {st.deltaE.toFixed(1)} / {st.runnerUpDeltaE.toFixed(1)}
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {evaluation.complete && evaluation.facelets && (
        <div
          className="rounded-md p-4 border space-y-3"
          style={{
            backgroundColor:
              evaluation.validation?.valid && evaluation.matchesTarget
                ? "var(--ready-surface)"
                : "var(--danger-surface)",
            borderColor:
              evaluation.validation?.valid && evaluation.matchesTarget
                ? "var(--ready)"
                : "var(--danger)",
          }}
        >
          {evaluation.validation && !evaluation.validation.valid ? (
            <div className="space-y-2" role="alert">
              <p className="font-bold text-sm" style={{ color: "var(--danger)" }}>
                Invalid 3x3 cube scan detected
              </p>
              <ul className="text-xs space-y-1" style={{ color: "var(--danger)" }}>
                {evaluation.validation.errors.map((err, i) => (
                  <li key={i}>{err}</li>
                ))}
              </ul>
              {evaluation.validation.suspectFaces.length > 0 && (
                <div className="flex flex-wrap gap-2 pt-1">
                  {evaluation.validation.suspectFaces.map((f) => (
                    <button
                      key={f}
                      type="button"
                      onClick={() => handleRescanFace(f)}
                      className="btn-secondary text-xs"
                    >
                      Rescan {f} face
                    </button>
                  ))}
                </div>
              )}
            </div>
          ) : !evaluation.matchesTarget ? (
            <div className="space-y-2" role="alert">
              <p className="font-bold text-sm" style={{ color: "var(--danger)" }}>
                {mode.kind === "scramble"
                  ? "Scramble mismatch: scanned cube is legal, but does not match the issued scramble."
                  : "Cube is not solved in any orientation."}
              </p>
              <p className="text-xs" style={{ color: "var(--ink-secondary)" }}>
                {mode.kind === "scramble"
                  ? "Re-check your scramble moves (remember Green front, White top) and rescan."
                  : "Finish solving or submit the scan to record a disputed result."}
              </p>
              <div className="flex flex-wrap gap-2 pt-1">
                <button type="button" onClick={handleResetAll} className="btn-primary text-xs">
                  Rescan cube
                </button>
                <button
                  type="button"
                  onClick={handleSubmitDisputedAnyway}
                  className="btn-secondary text-xs"
                >
                  Submit scan to server anyway
                </button>
              </div>
            </div>
          ) : (
            <p className="font-bold text-sm" style={{ color: "var(--ready)" }}>
              {mode.kind === "scramble"
                ? "Scramble verified across all 6 faces."
                : "Solved state verified across all 6 faces."}
            </p>
          )}

          <CubeNetPreview
            facelets={evaluation.facelets}
            highlightSuspectFaces={evaluation.validation?.suspectFaces ?? []}
          />
        </div>
      )}
    </section>
  );
}
