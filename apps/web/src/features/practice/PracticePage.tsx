import { useCallback, useState } from "react";
import {
  SOLVE_VERIFY_TIMEOUT_MS,
  generateFallback333Scramble,
  type FaceName,
  type SolvePenalty,
} from "@cubeduel/shared";
import { apiRequest } from "../../api/client";
import { ScrambleDisplay } from "../../components/ScrambleDisplay";
import { SolveTimer, type SolveCompletionPayload } from "../../components/SolveTimer";
import { formatSolveOutcome } from "../../components/formatTime";
import { useVisionStore } from "../../stores/visionStore";
import { ColorCalibration } from "../scanner/ColorCalibration";
import { CubeNetPreview } from "../scanner/CubeNetPreview";
import { GuidedCubeScanner, type CompletedScanOutput } from "../scanner/GuidedCubeScanner";

type PracticeStage = "setup" | "scramble_scan" | "solve" | "solve_scan" | "summary";

interface PracticeVerifyResponse {
  ok: boolean;
  validCube: boolean;
  matchesTarget: boolean;
  errors: string[];
  suspectFaces: FaceName[];
}

export function PracticePage() {
  const isCustomCalibrated = useVisionStore((s) => s.isCustomCalibrated);

  const [stage, setStage] = useState<PracticeStage>("setup");
  const [showCalibration, setShowCalibration] = useState(!isCustomCalibrated);
  const [loadingScramble, setLoadingScramble] = useState(false);
  const [scramble, setScramble] = useState<string | null>(null);

  const [scrambleScanOutput, setScrambleScanOutput] = useState<CompletedScanOutput | null>(null);
  const [scrambleServerVerdict, setScrambleServerVerdict] = useState<string | null>(null);

  const [countdownEndsAt, setCountdownEndsAt] = useState<number | null>(null);
  const [inspectionEndsAt, setInspectionEndsAt] = useState<number | null>(null);
  const [solveResult, setSolveResult] = useState<{
    timeMs: number | null;
    penalty: SolvePenalty;
    inspectionElapsedMs: number;
  } | null>(null);

  const [solveScanDeadlineMs, setSolveScanDeadlineMs] = useState<number | null>(null);
  const [solveScanOutput, setSolveScanOutput] = useState<CompletedScanOutput | null>(null);
  const [solveServerVerdict, setSolveServerVerdict] = useState<PracticeVerifyResponse | null>(null);
  const [solveTimedOut, setSolveTimedOut] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  async function startNewPractice() {
    setLoadingScramble(true);
    setErrorMessage(null);
    setScrambleScanOutput(null);
    setScrambleServerVerdict(null);
    setSolveResult(null);
    setSolveScanOutput(null);
    setSolveServerVerdict(null);
    setSolveTimedOut(false);

    try {
      const res = await apiRequest<{ scramble: string }>("/api/practice/scramble", {
        method: "POST",
      });
      setScramble(res.scramble);
    } catch {
      // Allow offline solo practice even if backend is unreachable.
      setScramble(generateFallback333Scramble(20));
    } finally {
      setLoadingScramble(false);
      setStage("scramble_scan");
    }
  }

  function startSolvePhase() {
    const now = Date.now();
    setCountdownEndsAt(now + 3000);
    setInspectionEndsAt(now + 3000 + 15_000);
    setStage("solve");
  }

  const handleScrambleScanComplete = useCallback(
    async (output: CompletedScanOutput) => {
      setScrambleScanOutput(output);
      if (!scramble) return;

      try {
        const verdict = await apiRequest<PracticeVerifyResponse>("/api/practice/verify", {
          method: "POST",
          body: JSON.stringify({
            kind: "scramble",
            scramble,
            facelets: output.facelets,
          }),
        });
        if (verdict.ok) {
          setScrambleServerVerdict("Server verified scramble match across 24 orientations.");
          startSolvePhase();
        } else {
          setScrambleServerVerdict(
            verdict.errors[0] ?? "Server rejected scramble scan."
          );
        }
      } catch {
        // Local match still allows continuing in offline mode.
        if (output.matchesTarget) {
          setScrambleServerVerdict("Verified locally (server unreachable).");
          startSolvePhase();
        }
      }
    },
    [scramble]
  );

  const handleSolveComplete = useCallback(
    (payload: SolveCompletionPayload) => {
      setSolveResult(payload);
      if (payload.penalty === "DNF") {
        setStage("summary");
        return;
      }
      setSolveScanDeadlineMs(Date.now() + SOLVE_VERIFY_TIMEOUT_MS);
      setStage("solve_scan");
    },
    []
  );

  const handleSolveScanComplete = useCallback(async (output: CompletedScanOutput) => {
    setSolveScanOutput(output);
    try {
      const verdict = await apiRequest<PracticeVerifyResponse>("/api/practice/verify", {
        method: "POST",
        body: JSON.stringify({
          kind: "solved",
          facelets: output.facelets,
        }),
      });
      setSolveServerVerdict(verdict);
    } catch {
      setSolveServerVerdict({
        ok: output.matchesTarget,
        validCube: true,
        matchesTarget: output.matchesTarget,
        errors: output.matchesTarget ? [] : ["Cube is not solved."],
        suspectFaces: [],
      });
    } finally {
      setStage("summary");
    }
  }, []);

  const handleSolveScanTimeout = useCallback(() => {
    setSolveTimedOut(true);
    setStage("summary");
  }, []);

  return (
    <div className="mx-auto max-w-6xl px-4 py-8 sm:px-6 space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1
            className="font-display font-bold uppercase tracking-tight"
            style={{ fontSize: "clamp(1.75rem, 3.5vw, 2.5rem)" }}
          >
            Solo Practice Mode
          </h1>
          <p className="mt-1 text-sm sm:text-base" style={{ color: "var(--ink-secondary)" }}>
            Test webcam color calibration, 6-face scramble scanning, 15s inspection timing, and the
            60s post-solve check without affecting Elo.
          </p>
        </div>

        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            className="btn-secondary text-sm"
            onClick={() => setShowCalibration((v) => !v)}
          >
            {showCalibration ? "Hide color calibration" : "Calibrate colors"}
          </button>
          {stage !== "setup" && (
            <button
              type="button"
              className="btn-secondary text-sm"
              onClick={() => setStage("setup")}
            >
              Reset session
            </button>
          )}
        </div>
      </div>

      {errorMessage && (
        <div
          role="alert"
          className="rounded-md p-4 text-sm font-medium"
          style={{ backgroundColor: "var(--danger-surface)", color: "var(--danger)" }}
        >
          {errorMessage}
        </div>
      )}

      {showCalibration && (
        <ColorCalibration onComplete={() => setShowCalibration(false)} />
      )}

      {stage === "setup" && (
        <section
          className="arena-panel p-6 sm:p-8 space-y-5"
          style={{ boxShadow: "var(--shadow-elevated)" }}
        >
          <div className="space-y-2">
            <h2 className="text-xl font-bold">Full Phase 2 Verification Rehearsal</h2>
            <p className="text-sm" style={{ color: "var(--ink-secondary)" }}>
              Runs the exact 4-stage flow used in ranked duels: WCA scramble issuance, 6-face
              scramble verification, 15-second inspection plus local timer, and a 60-second
              post-solve 6-face check.
            </p>
          </div>

          <div
            className="rounded-md p-4 border text-sm"
            style={{
              backgroundColor: "var(--bg-subtle)",
              borderColor: "var(--border-subtle)",
            }}
          >
            Color calibration status:{" "}
            <span
              className="font-semibold"
              style={{ color: isCustomCalibrated ? "var(--ready)" : "var(--ink-primary)" }}
            >
              {isCustomCalibrated
                ? "Custom room lighting calibrated"
                : "Using standard daylight defaults (calibrating under your room light is recommended)"}
            </span>
          </div>

          <div className="flex flex-wrap gap-3">
            <button
              type="button"
              disabled={loadingScramble}
              onClick={startNewPractice}
              className="btn-primary"
            >
              {loadingScramble ? "Generating scramble..." : "Start practice solve"}
            </button>
          </div>
        </section>
      )}

      {stage === "scramble_scan" && scramble && (
        <div className="space-y-5">
          <ScrambleDisplay scramble={scramble} interactive />

          {scrambleServerVerdict && (
            <div
              role="status"
              className="rounded-md p-3 text-sm font-semibold"
              style={{ backgroundColor: "var(--danger-surface)", color: "var(--danger)" }}
            >
              {scrambleServerVerdict}
            </div>
          )}

          <GuidedCubeScanner
            mode={{ kind: "scramble", scramble }}
            onScanComplete={handleScrambleScanComplete}
          />

          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-xs" style={{ color: "var(--ink-secondary)" }}>
              Tip: deliberately make 1 wrong move to verify mismatch detection, or skip straight to
              timing to test post-solve verification alone.
            </p>
            <button type="button" onClick={startSolvePhase} className="btn-secondary text-sm">
              Skip scramble scan (test timer and post-solve scan)
            </button>
          </div>
        </div>
      )}

      {stage === "solve" && (
        <div className="space-y-5">
          <SolveTimer
            countdownEndsAt={countdownEndsAt}
            inspectionEndsAt={inspectionEndsAt}
            alreadyFinished={false}
            onStartSolving={() => {}}
            onSolveComplete={handleSolveComplete}
          />
          {scramble && <ScrambleDisplay scramble={scramble} interactive={false} />}
        </div>
      )}

      {stage === "solve_scan" && (
        <div className="space-y-4">
          <div
            className="surface-card rounded-lg p-4 flex flex-wrap items-center justify-between gap-3"
          >
            <div>
              <p className="text-xs font-semibold" style={{ color: "var(--ink-secondary)" }}>
                Recorded solve time (post-solve scan is excluded from this time)
              </p>
              <p className="font-timer text-2xl font-bold">
                {solveResult ? formatSolveOutcome(solveResult.timeMs, solveResult.penalty) : "-"}
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() =>
                  setSolveScanDeadlineMs((prev) =>
                    Math.max(Date.now(), prev ?? Date.now()) + 30_000
                  )
                }
                className="btn-secondary text-xs"
              >
                +30s scan time
              </button>
              <button
                type="button"
                onClick={() => setSolveScanDeadlineMs(Date.now() + SOLVE_VERIFY_TIMEOUT_MS)}
                className="btn-secondary text-xs"
              >
                Restart 60s timer
              </button>
            </div>
          </div>

          <GuidedCubeScanner
            mode={{ kind: "solved" }}
            deadlineMs={solveScanDeadlineMs}
            onScanComplete={handleSolveScanComplete}
            onTimeout={handleSolveScanTimeout}
          />
        </div>
      )}

      {stage === "summary" && (
        <section
          className="surface-card rounded-lg p-6 space-y-5"
          style={{ boxShadow: "var(--shadow-elevated)" }}
        >
          <div className="flex flex-wrap items-baseline justify-between gap-3">
            <div>
              <h2 className="text-2xl font-bold">Practice solve summary</h2>
              <p className="text-sm" style={{ color: "var(--ink-secondary)" }}>
                No Elo ratings were affected.
              </p>
            </div>
            <div className="font-timer text-3xl font-bold">
              {solveResult ? formatSolveOutcome(solveResult.timeMs, solveResult.penalty) : "DNF"}
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div
              className="rounded-md p-4 border space-y-1"
              style={{ backgroundColor: "var(--bg-subtle)", borderColor: "var(--border-subtle)" }}
            >
              <div className="text-xs font-semibold" style={{ color: "var(--ink-secondary)" }}>
                Scramble verification
              </div>
              <div className="font-semibold text-sm">
                {scrambleScanOutput
                  ? scrambleServerVerdict ?? "Scanned and verified"
                  : "Skipped"}
              </div>
              {scrambleScanOutput && (
                <div className="font-timer text-xs" style={{ color: "var(--ink-secondary)" }}>
                  Avg scan latency: {scrambleScanOutput.avgFrameMs.toFixed(1)} ms/frame
                </div>
              )}
            </div>

            <div
              className="rounded-md p-4 border space-y-1"
              style={{
                backgroundColor: solveServerVerdict?.ok
                  ? "var(--ready-surface)"
                  : "var(--danger-surface)",
                borderColor: solveServerVerdict?.ok ? "var(--ready)" : "var(--danger)",
                color: solveServerVerdict?.ok ? "var(--ready)" : "var(--danger)",
              }}
            >
              <div className="text-xs font-semibold">Post-solve verification</div>
              <div className="font-semibold text-sm">
                {solveTimedOut
                  ? "Timed out (exceeded 60-second post-solve scan window)"
                  : solveResult?.penalty === "DNF"
                    ? "Not required for DNF"
                    : solveServerVerdict?.ok
                      ? "Verified solved in valid 3x3 orientation"
                      : solveServerVerdict?.errors[0] ?? "Unsolved or invalid cube state"}
              </div>
              {solveScanOutput && (
                <div className="font-timer text-xs">
                  Avg scan latency: {solveScanOutput.avgFrameMs.toFixed(1)} ms/frame | Min face
                  confidence:{" "}
                  {Math.round(
                    Math.min(...Object.values(solveScanOutput.perFaceConfidence)) * 100
                  )}
                  %
                </div>
              )}
            </div>
          </div>

          {solveScanOutput && (
            <div className="space-y-2">
              <h3 className="text-sm font-semibold">Reconstructed post-solve 54-sticker net</h3>
              <CubeNetPreview
                facelets={solveScanOutput.facelets}
                highlightSuspectFaces={solveServerVerdict?.suspectFaces ?? []}
              />
            </div>
          )}

          <div className="flex flex-wrap gap-3">
            <button type="button" onClick={startNewPractice} className="btn-primary">
              Start new practice solve
            </button>
            <button
              type="button"
              onClick={() => setStage("setup")}
              className="btn-secondary"
            >
              Back to setup
            </button>
          </div>
        </section>
      )}
    </div>
  );
}
