import { useCallback, useEffect, useRef, useState } from "react";
import {
  INSPECTION_DNF_MS,
  INSPECTION_DURATION_MS,
  type PresenceFlagEvent,
  type SolvePenalty,
} from "@cubeduel/shared";
import {
  AutoStopDetector,
  CubePresenceTracker,
  reconcileAutoAndManualTimes,
} from "@cubeduel/vision";
import { useVisionStore } from "../stores/visionStore";
import { VisionWorkerClient } from "../workers/visionClient";
import { formatSolveOutcome, formatTimeMs } from "./formatTime";

type TimerPhase = "countdown" | "inspection" | "holding" | "armed" | "running" | "finished";

export interface SolveCompletionPayload {
  timeMs: number | null;
  penalty: SolvePenalty;
  inspectionElapsedMs: number;
  inputMethod: "keyboard" | "touch" | "auto";
  timingMode: "manual" | "auto";
  autoStopMs: number | null;
  manualStopMs: number | null;
  autoStopLatencyFrames: number;
  presenceEvents: PresenceFlagEvent[];
}

interface SolveTimerProps {
  countdownEndsAt: number | null;
  inspectionEndsAt: number | null;
  alreadyFinished: boolean;
  monitorStream?: MediaStream | null;
  onStartSolving: () => void;
  onSolveComplete: (payload: SolveCompletionPayload) => void;
}

const HOLD_TO_ARM_MS = 300;

function speakCue(text: string) {
  if (typeof window === "undefined") return;
  try {
    if ("speechSynthesis" in window) {
      const utter = new SpeechSynthesisUtterance(text);
      utter.rate = 1.1;
      window.speechSynthesis.speak(utter);
    }
  } catch {
    // Visual cues remain active when speech synthesis is unavailable.
  }
}

export function SolveTimer({
  countdownEndsAt,
  inspectionEndsAt,
  alreadyFinished,
  monitorStream = null,
  onStartSolving,
  onSolveComplete,
}: SolveTimerProps) {
  const calibration = useVisionStore((s) => s.calibration);

  const [phase, setPhase] = useState<TimerPhase>(alreadyFinished ? "finished" : "countdown");
  const [timingMode, setTimingMode] = useState<"manual" | "auto">("manual");
  const [countdownSec, setCountdownSec] = useState(3);
  const [inspectionElapsedMs, setInspectionElapsedMs] = useState(0);
  const [elapsedMs, setElapsedMs] = useState(0);
  const [finalOutcome, setFinalOutcome] = useState<string | null>(null);
  const [voiceEnabled, setVoiceEnabled] = useState(true);
  const [cueBanner, setCueBanner] = useState<string | null>(null);
  const [presenceWarning, setPresenceWarning] = useState<string | null>(null);
  const [autoLatencyNote, setAutoLatencyNote] = useState<string | null>(null);

  const phaseRef = useRef<TimerPhase>(phase);
  const timingModeRef = useRef<"manual" | "auto">(timingMode);
  const startPerfRef = useRef<number>(0);
  const inspectionStartPerfRef = useRef<number>(0);
  const inspectionElapsedAtStartRef = useRef<number>(0);
  const holdTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const inputMethodRef = useRef<"keyboard" | "touch" | "auto">("keyboard");
  const spoken8Ref = useRef(false);
  const spoken12Ref = useRef(false);
  const submittedRef = useRef(alreadyFinished);

  const autoStopMsRef = useRef<number | null>(null);
  const autoLatencyFramesRef = useRef<number>(0);
  const presenceTrackerRef = useRef(new CubePresenceTracker());
  const autoDetectorRef = useRef(new AutoStopDetector());
  const hiddenVideoRef = useRef<HTMLVideoElement | null>(null);

  useEffect(() => {
    timingModeRef.current = timingMode;
  }, [timingMode]);

  const updatePhase = useCallback((next: TimerPhase) => {
    phaseRef.current = next;
    setPhase(next);
  }, []);

  const submitResult = useCallback(
    (
      manualTimeMs: number | null,
      penalty: SolvePenalty,
      inspMs: number,
      method: "keyboard" | "touch" | "auto"
    ) => {
      if (submittedRef.current) return;
      submittedRef.current = true;

      const reconciled =
        penalty === "DNF"
          ? { chosenTimeMs: null, source: "none" as const, divergedOver200ms: false, diffMs: null }
          : reconcileAutoAndManualTimes({
              autoStopMs: autoStopMsRef.current,
              manualStopMs: manualTimeMs,
              manualFlagged: false,
            });

      const finalMs = penalty === "DNF" ? null : reconciled.chosenTimeMs;
      updatePhase("finished");
      setFinalOutcome(formatSolveOutcome(finalMs, penalty));

      onSolveComplete({
        timeMs: finalMs,
        penalty,
        inspectionElapsedMs: Math.round(inspMs),
        inputMethod: method,
        timingMode: timingModeRef.current,
        autoStopMs: autoStopMsRef.current,
        manualStopMs: manualTimeMs,
        autoStopLatencyFrames: autoLatencyFramesRef.current,
        presenceEvents: presenceTrackerRef.current.getEvents(),
      });
    },
    [onSolveComplete, updatePhase]
  );

  // Continuous cube presence tracking + optional auto-stop during inspection and solving.
  useEffect(() => {
    if (!monitorStream || alreadyFinished) return;

    const video = document.createElement("video");
    video.srcObject = monitorStream;
    video.muted = true;
    video.playsInline = true;
    void video.play().catch(() => {});
    hiddenVideoRef.current = video;

    const worker = new VisionWorkerClient();
    const canvas = document.createElement("canvas");
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    let stopped = false;

    const timer = setInterval(async () => {
      if (stopped || submittedRef.current) return;
      if (video.readyState < 2 || !video.videoWidth || !ctx) return;
      const p = phaseRef.current;
      if (p !== "inspection" && p !== "holding" && p !== "armed" && p !== "running") return;

      const w = 160;
      const h = Math.max(90, Math.round((w * video.videoHeight) / video.videoWidth));
      canvas.width = w;
      canvas.height = h;
      ctx.drawImage(video, 0, 0, w, h);
      const img = ctx.getImageData(0, 0, w, h);

      const pres = presenceTrackerRef.current.update(
        { width: w, height: h, data: img.data },
        calibration,
        Date.now()
      );

      if (pres.newEvents.length > 0) {
        const latest = pres.newEvents[pres.newEvents.length - 1]!;
        setPresenceWarning(
          latest.type === "CUBE_SWAP_SUSPECTED"
            ? "Warning: Cube left and re-entered frame (possible cube swap flagged)."
            : "Warning: Cube left frame for over 1.5s without hand occlusion."
        );
      } else if (pres.cubePresent && pres.absentMs === 0) {
        setPresenceWarning(null);
      }

      // Auto-stop monitoring only when running in "auto" mode and >2.5s elapsed to avoid start-frame triggers.
      if (p === "running" && timingModeRef.current === "auto") {
        const runningMs = performance.now() - startPerfRef.current;
        if (runningMs >= 2500) {
          try {
            const { detection } = await worker.detectFromVideo(video, calibration);
            const autoRes = autoDetectorRef.current.push(detection, performance.now());
            if (autoRes.triggered && autoStopMsRef.current === null) {
              const autoTime = Math.round(performance.now() - startPerfRef.current);
              autoStopMsRef.current = autoTime;
              autoLatencyFramesRef.current = autoRes.detectionLatencyFrames;
              setAutoLatencyNote(
                `Auto-stop triggered (${autoRes.detectionLatencyFrames} frames, ~${autoRes.estimatedLatencyMs}ms latency)`
              );
              const inspMs = inspectionElapsedAtStartRef.current;
              const penalty: SolvePenalty =
                inspMs > INSPECTION_DNF_MS
                  ? "DNF"
                  : inspMs > INSPECTION_DURATION_MS
                    ? "PLUS_TWO"
                    : "NONE";
              setElapsedMs(autoTime);
              submitResult(null, penalty, inspMs, "auto");
            }
          } catch {
            // Manual stop remains active if worker detection skips a frame.
          }
        }
      }
    }, 220);

    return () => {
      stopped = true;
      clearInterval(timer);
      worker.dispose();
      video.srcObject = null;
      hiddenVideoRef.current = null;
    };
  }, [alreadyFinished, calibration, monitorStream, submitResult]);

  // Synchronized countdown -> 15s inspection loop
  useEffect(() => {
    if (alreadyFinished || submittedRef.current) return;
    if (!countdownEndsAt) return;

    const tick = setInterval(() => {
      const now = Date.now();
      if (phaseRef.current === "countdown") {
        const remainMs = countdownEndsAt - now;
        if (remainMs <= 0) {
          inspectionStartPerfRef.current = performance.now();
          updatePhase("inspection");
          setCountdownSec(0);
        } else {
          setCountdownSec(Math.ceil(remainMs / 1000));
        }
        return;
      }

      if (
        phaseRef.current === "inspection" ||
        phaseRef.current === "holding" ||
        phaseRef.current === "armed"
      ) {
        const inspStart = inspectionEndsAt
          ? inspectionEndsAt - INSPECTION_DURATION_MS
          : countdownEndsAt;
        const elapsed = Math.max(0, now - inspStart);
        setInspectionElapsedMs(elapsed);

        if (elapsed >= 8000 && !spoken8Ref.current) {
          spoken8Ref.current = true;
          setCueBanner("8 seconds elapsed");
          if (voiceEnabled) speakCue("8 seconds");
        }
        if (elapsed >= 12000 && !spoken12Ref.current) {
          spoken12Ref.current = true;
          setCueBanner("12 seconds elapsed");
          if (voiceEnabled) speakCue("12 seconds");
        }
        if (elapsed > INSPECTION_DNF_MS) {
          setCueBanner("Inspection exceeded 17 seconds (DNF)");
          submitResult(null, "DNF", elapsed, inputMethodRef.current);
        }
      }
    }, 50);

    return () => clearInterval(tick);
  }, [alreadyFinished, countdownEndsAt, inspectionEndsAt, submitResult, updatePhase, voiceEnabled]);

  // High-precision animation frame loop while solving
  useEffect(() => {
    if (phase !== "running") return;
    let rafId = 0;
    const frame = () => {
      if (phaseRef.current !== "running") return;
      setElapsedMs(performance.now() - startPerfRef.current);
      rafId = requestAnimationFrame(frame);
    };
    rafId = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(rafId);
  }, [phase]);

  const beginHold = useCallback(
    (method: "keyboard" | "touch") => {
      if (submittedRef.current) return;
      if (phaseRef.current === "running") {
        const finalMs = Math.round(performance.now() - startPerfRef.current);
        setElapsedMs(finalMs);
        const inspMs = inspectionElapsedAtStartRef.current;
        const penalty: SolvePenalty =
          inspMs > INSPECTION_DNF_MS
            ? "DNF"
            : inspMs > INSPECTION_DURATION_MS
              ? "PLUS_TWO"
              : "NONE";
        submitResult(finalMs, penalty, inspMs, method);
        return;
      }

      if (phaseRef.current !== "inspection") return;
      inputMethodRef.current = method;
      updatePhase("holding");
      if (holdTimerRef.current) clearTimeout(holdTimerRef.current);
      holdTimerRef.current = setTimeout(() => {
        if (phaseRef.current === "holding") {
          updatePhase("armed");
        }
      }, HOLD_TO_ARM_MS);
    },
    [submitResult, updatePhase]
  );

  const releaseHold = useCallback(() => {
    if (holdTimerRef.current) {
      clearTimeout(holdTimerRef.current);
      holdTimerRef.current = null;
    }

    if (phaseRef.current === "holding") {
      updatePhase("inspection");
      return;
    }

    if (phaseRef.current === "armed") {
      const inspStart = inspectionEndsAt
        ? inspectionEndsAt - INSPECTION_DURATION_MS
        : countdownEndsAt ?? Date.now();
      inspectionElapsedAtStartRef.current = Math.max(0, Date.now() - inspStart);
      startPerfRef.current = performance.now();
      autoStopMsRef.current = null;
      autoDetectorRef.current.reset();
      setElapsedMs(0);
      setCueBanner(null);
      updatePhase("running");
      onStartSolving();
    }
  }, [countdownEndsAt, inspectionEndsAt, onStartSolving, updatePhase]);

  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (e.repeat) return;
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;

      if (phaseRef.current === "running") {
        e.preventDefault();
        beginHold("keyboard");
        return;
      }

      if (e.code === "Space" && phaseRef.current === "inspection") {
        e.preventDefault();
        beginHold("keyboard");
      }
    }

    function onKeyUp(e: KeyboardEvent) {
      if (e.code === "Space" && (phaseRef.current === "holding" || phaseRef.current === "armed")) {
        e.preventDefault();
        releaseHold();
      }
    }

    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
    };
  }, [beginHold, releaseHold]);

  const inspectionRemainingSec = Math.max(
    0,
    Math.ceil((INSPECTION_DURATION_MS - inspectionElapsedMs) / 1000)
  );
  const inOvertime =
    inspectionElapsedMs > INSPECTION_DURATION_MS && phase !== "running" && phase !== "finished";

  let readoutColor = "var(--ink-primary)";
  if (phase === "armed") readoutColor = "var(--ready)";
  else if (phase === "holding" || inOvertime) readoutColor = "var(--danger)";

  return (
    <section
      aria-label="Solve timer"
      className="arena-panel p-5 sm:p-7 text-center"
      style={{ boxShadow: "var(--shadow-elevated)" }}
    >
      <div className="flex flex-wrap items-center justify-between gap-2 text-left">
        <span className="font-display text-sm font-bold uppercase tracking-wide" style={{ color: "var(--accent-text)" }}>
          {phase === "countdown" && "Synchronized start countdown"}
          {phase === "inspection" && "15-second WCA inspection"}
          {phase === "holding" && "Hold pad steady to arm timer..."}
          {phase === "armed" && "Armed: release to launch solve"}
          {phase === "running" &&
            (timingMode === "auto"
              ? "Solving (Auto-stop armed; any key or tap for manual fallback)"
              : "Solving: hit any key or tap pad to stop")}
          {phase === "finished" && "Solve locked"}
        </span>

        <div className="flex flex-wrap items-center gap-3">
          <div
            role="group"
            aria-label="Timer stop mode"
            className="inline-flex rounded border p-0.5 text-xs"
            style={{ borderColor: "var(--border-strong)", backgroundColor: "var(--bg-subtle)" }}
          >
            <button
              type="button"
              aria-pressed={timingMode === "manual"}
              onClick={() => setTimingMode("manual")}
              className="min-h-9 px-2.5 rounded font-semibold"
              style={{
                backgroundColor: timingMode === "manual" ? "var(--bg-surface)" : "transparent",
                color: "var(--ink-primary)",
              }}
            >
              Manual stop
            </button>
            <button
              type="button"
              aria-pressed={timingMode === "auto"}
              onClick={() => setTimingMode("auto")}
              className="min-h-9 px-2.5 rounded font-semibold"
              style={{
                backgroundColor: timingMode === "auto" ? "var(--accent)" : "transparent",
                color: timingMode === "auto" ? "var(--accent-ink)" : "var(--ink-primary)",
              }}
            >
              Auto stop
            </button>
          </div>

          <label className="inline-flex items-center gap-2 text-xs font-medium min-h-11 px-1">
            <input
              type="checkbox"
              checked={voiceEnabled}
              onChange={(e) => setVoiceEnabled(e.target.checked)}
              className="h-4 w-4"
            />
            <span>8s / 12s cues</span>
          </label>
        </div>
      </div>

      {presenceWarning && (
        <div
          role="alert"
          className="mt-3 rounded-md px-3 py-2 text-sm font-semibold"
          style={{ backgroundColor: "var(--danger-surface)", color: "var(--danger)" }}
        >
          {presenceWarning}
        </div>
      )}

      {cueBanner && (
        <div
          role="status"
          aria-live="assertive"
          className="mt-3 rounded-md px-3 py-2 text-sm font-semibold"
          style={{ backgroundColor: "var(--danger-surface)", color: "var(--danger)" }}
        >
          {cueBanner}
        </div>
      )}

      {autoLatencyNote && (
        <div
          role="status"
          className="mt-3 rounded-md px-3 py-2 text-xs font-semibold font-timer"
          style={{ backgroundColor: "var(--ready-surface)", color: "var(--ready)" }}
        >
          {autoLatencyNote}
        </div>
      )}

      <div
        role="button"
        tabIndex={0}
        aria-label="Timer touch pad. Hold spacebar or press and hold here to arm, release to start, tap to stop."
        onPointerDown={(e) => {
          e.preventDefault();
          beginHold("touch");
        }}
        onPointerUp={(e) => {
          e.preventDefault();
          releaseHold();
        }}
        onPointerCancel={() => releaseHold()}
        className="mt-4 select-none rounded-sm border-2 px-4 py-10 sm:py-14 transition-colors"
        style={{
          borderColor:
            phase === "armed"
              ? "var(--ready)"
              : phase === "holding" || inOvertime
                ? "var(--danger)"
                : phase === "running"
                  ? "var(--accent)"
                  : "var(--border-strong)",
          backgroundColor: phase === "armed" ? "var(--ready-surface)" : "var(--bg-subtle)",
          touchAction: "none",
        }}
      >
        <div
          className="font-timer font-bold leading-none tracking-tight"
          style={{
            fontSize: "clamp(3rem, 9vw, 5.25rem)",
            color: readoutColor,
          }}
        >
          {phase === "countdown" && `Starting in ${countdownSec}`}
          {(phase === "inspection" || phase === "holding" || phase === "armed") &&
            (inOvertime ? "+2" : `${inspectionRemainingSec}s`)}
          {phase === "running" && formatTimeMs(elapsedMs)}
          {phase === "finished" && (finalOutcome ?? formatTimeMs(elapsedMs))}
        </div>

        <p className="mt-4 text-sm font-medium" style={{ color: "var(--ink-secondary)" }}>
          {phase === "countdown" && "Hands off the cube until inspection begins."}
          {phase === "inspection" &&
            "Hold Spacebar (or press and hold this pad) until green, then release to start."}
          {phase === "holding" && "Hold steady until the timer turns green."}
          {phase === "armed" && "Release now to start solving."}
          {phase === "running" &&
            (timingMode === "auto"
              ? "Auto-stop watches for a solved face; press any key or tap as manual fallback."
              : "Press any key or tap this pad when the cube is solved.")}
          {phase === "finished" && "Waiting for post-solve verification and opponent completion."}
        </p>
      </div>

      {phase !== "countdown" && phase !== "finished" && (
        <div className="mt-4 flex justify-center">
          <button
            type="button"
            className="btn-secondary text-sm"
            onClick={() => submitResult(null, "DNF", inspectionElapsedMs, "keyboard")}
          >
            Forfeit solve (DNF)
          </button>
        </div>
      )}
    </section>
  );
}
