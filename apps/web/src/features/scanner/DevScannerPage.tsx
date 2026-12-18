import { useState } from "react";
import {
  SOLVED_COLOR_FACELETS,
  applyMoveToFacelets,
  applyScrambleToFacelets,
  generateFallback333Scramble,
  isSolvedFacelets,
  matchesScrambleInAnyOrientation,
  validateCubeFacelets,
} from "@cubeduel/shared";
import { ScrambleDisplay } from "../../components/ScrambleDisplay";
import { ColorCalibration } from "./ColorCalibration";
import { CubeNetPreview } from "./CubeNetPreview";
import { GuidedCubeScanner, type CompletedScanOutput } from "./GuidedCubeScanner";

export function DevScannerPage() {
  const [tab, setTab] = useState<"scan" | "calibrate" | "simulator">("scan");
  const [scanMode, setScanMode] = useState<"scramble" | "solved">("scramble");
  const [scramble, setScramble] = useState(() => generateFallback333Scramble(20));
  const [lastCompleted, setLastCompleted] = useState<CompletedScanOutput | null>(null);
  const [calibrationNotice, setCalibrationNotice] = useState<string | null>(null);

  // Synthetic state tester for verifying legality, 1-wrong-move, and swapped-pair rejection.
  const [simFacelets, setSimFacelets] = useState<string>(() =>
    applyScrambleToFacelets(scramble, SOLVED_COLOR_FACELETS)
  );
  const [simLabel, setSimLabel] = useState<string>("Exact expected scramble state");

  function handleNewScramble() {
    const next = generateFallback333Scramble(20);
    setScramble(next);
    setSimFacelets(applyScrambleToFacelets(next, SOLVED_COLOR_FACELETS));
    setSimLabel("Exact expected scramble state");
    setLastCompleted(null);
  }

  function loadExpectedScramble() {
    setSimFacelets(applyScrambleToFacelets(scramble, SOLVED_COLOR_FACELETS));
    setSimLabel("Exact expected scramble state");
  }

  function loadOneWrongMove() {
    const expected = applyScrambleToFacelets(scramble, SOLVED_COLOR_FACELETS);
    setSimFacelets(applyMoveToFacelets(expected, "U"));
    setSimLabel("Expected scramble plus 1 extra U move (mismatch)");
  }

  function loadSolvedCube() {
    setSimFacelets(SOLVED_COLOR_FACELETS);
    setSimLabel("Solved 3x3 cube");
  }

  function loadSwappedPair() {
    const arr = SOLVED_COLOR_FACELETS.split("");
    // Swap UF and UR edges -> odd permutation parity (impossible cube)
    [arr[7], arr[5]] = [arr[5]!, arr[7]!];
    [arr[19], arr[10]] = [arr[10]!, arr[19]!];
    setSimFacelets(arr.join(""));
    setSimLabel("Solved cube with 1 swapped edge pair (impossible parity)");
  }

  const simValidation = validateCubeFacelets(simFacelets);
  const simMatchesScramble = matchesScrambleInAnyOrientation(simFacelets, scramble);
  const simIsSolved = isSolvedFacelets(simFacelets);

  return (
    <div className="mx-auto max-w-6xl px-4 py-8 sm:px-6 space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1
            className="font-bold tracking-tight"
            style={{ fontSize: "clamp(1.75rem, 3.5vw, 2.5rem)" }}
          >
            Dev Scanner Sandbox
          </h1>
          <p className="mt-1 text-sm sm:text-base" style={{ color: "var(--ink-secondary)" }}>
            Standalone webcam debug tool for CIE Lab calibration, per-sticker confidence inspection,
            6-face reconstruction, and state validation without starting a match.
          </p>
        </div>

        <button type="button" onClick={handleNewScramble} className="btn-secondary text-sm">
          Generate new test scramble
        </button>
      </div>

      <div
        role="tablist"
        aria-label="Scanner tool sections"
        className="inline-flex flex-wrap gap-2 p-1 rounded-md"
        style={{ backgroundColor: "var(--bg-subtle)" }}
      >
        {(
          [
            { id: "scan", label: "Live debug scanner" },
            { id: "calibrate", label: "Color calibration" },
            { id: "simulator", label: "State validator & simulator" },
          ] as const
        ).map((item) => (
          <button
            key={item.id}
            type="button"
            role="tab"
            aria-selected={tab === item.id}
            onClick={() => setTab(item.id)}
            className="min-h-11 px-4 rounded text-sm font-semibold"
            style={{
              backgroundColor: tab === item.id ? "var(--bg-surface)" : "transparent",
              color: tab === item.id ? "var(--ink-primary)" : "var(--ink-secondary)",
            }}
          >
            {item.label}
          </button>
        ))}
      </div>

      {calibrationNotice && (
        <div
          role="status"
          aria-live="polite"
          className="rounded-md px-4 py-2.5 text-sm font-semibold"
          style={{ backgroundColor: "var(--ready-surface)", color: "var(--ready)" }}
        >
          {calibrationNotice}
        </div>
      )}

      {tab === "calibrate" && (
        <ColorCalibration
          onComplete={(profile) => {
            const isDefault = profile.calibratedAtIso === "1970-01-01T00:00:00.000Z";
            setCalibrationNotice(
              isDefault
                ? "Calibration reset to standard daylight defaults."
                : "Custom room color calibration saved."
            );
            setTab("scan");
          }}
        />
      )}

      {tab === "scan" && (
        <div className="space-y-5">
          <div className="surface-card rounded-lg p-4 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-sm font-semibold">Target check:</span>
              <button
                type="button"
                onClick={() => setScanMode("scramble")}
                className={scanMode === "scramble" ? "btn-primary text-xs" : "btn-secondary text-xs"}
              >
                Scramble verification
              </button>
              <button
                type="button"
                onClick={() => setScanMode("solved")}
                className={scanMode === "solved" ? "btn-primary text-xs" : "btn-secondary text-xs"}
              >
                Solved-state check
              </button>
            </div>
            <span className="font-timer text-xs" style={{ color: "var(--ink-secondary)" }}>
              Debug overlay ON (shows per-sticker label + confidence %)
            </span>
          </div>

          {scanMode === "scramble" && <ScrambleDisplay scramble={scramble} interactive />}

          <GuidedCubeScanner
            mode={scanMode === "scramble" ? { kind: "scramble", scramble } : { kind: "solved" }}
            showDebugOverlay
            onScanComplete={(output) => setLastCompleted(output)}
          />

          {lastCompleted && (
            <section className="surface-card rounded-lg p-5 space-y-2">
              <h2 className="text-base font-bold">Last completed 6-face scan payload</h2>
              <p className="font-timer text-xs break-all" style={{ color: "var(--ink-secondary)" }}>
                Facelets: {lastCompleted.facelets}
              </p>
              <p className="font-timer text-xs" style={{ color: "var(--ink-secondary)" }}>
                Avg worker frame time: {lastCompleted.avgFrameMs.toFixed(2)} ms | Keyframes
                captured: {lastCompleted.keyframes.length}
              </p>
            </section>
          )}
        </div>
      )}

      {tab === "simulator" && (
        <section className="surface-card rounded-lg p-5 sm:p-6 space-y-5">
          <div>
            <h2 className="text-lg font-bold">Synthetic 54-sticker state verification tester</h2>
            <p className="text-sm" style={{ color: "var(--ink-secondary)" }}>
              Verify that the validator passes a true scramble or solved cube, catches 1 wrong move,
              and rejects an impossible swapped pair.
            </p>
          </div>

          <ScrambleDisplay scramble={scramble} interactive={false} />

          <div className="flex flex-wrap gap-2">
            <button type="button" onClick={loadExpectedScramble} className="btn-primary text-xs">
              Load exact scramble
            </button>
            <button type="button" onClick={loadOneWrongMove} className="btn-secondary text-xs">
              Inject 1 wrong move
            </button>
            <button type="button" onClick={loadSolvedCube} className="btn-secondary text-xs">
              Load solved cube
            </button>
            <button type="button" onClick={loadSwappedPair} className="btn-danger text-xs">
              Inject 1 swapped pair
            </button>
          </div>

          <div
            className="rounded-md p-4 border space-y-3"
            style={{ backgroundColor: "var(--bg-subtle)", borderColor: "var(--border-subtle)" }}
          >
            <p className="text-sm font-bold">{simLabel}</p>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs font-semibold">
              <div
                className="rounded p-2.5"
                style={{
                  backgroundColor: simValidation.valid
                    ? "var(--ready-surface)"
                    : "var(--danger-surface)",
                  color: simValidation.valid ? "var(--ready)" : "var(--danger)",
                }}
              >
                Legal 3x3 cube: {simValidation.valid ? "PASS" : "REJECTED"}
              </div>
              <div
                className="rounded p-2.5"
                style={{
                  backgroundColor: simMatchesScramble
                    ? "var(--ready-surface)"
                    : "var(--danger-surface)",
                  color: simMatchesScramble ? "var(--ready)" : "var(--danger)",
                }}
              >
                Matches scramble (24 ori): {simMatchesScramble ? "PASS" : "MISMATCH"}
              </div>
              <div
                className="rounded p-2.5"
                style={{
                  backgroundColor: simIsSolved
                    ? "var(--ready-surface)"
                    : "var(--danger-surface)",
                  color: simIsSolved ? "var(--ready)" : "var(--danger)",
                }}
              >
                Solved check: {simIsSolved ? "PASS" : "NOT SOLVED"}
              </div>
            </div>

            {simValidation.errors.length > 0 && (
              <ul className="text-xs space-y-1" style={{ color: "var(--danger)" }}>
                {simValidation.errors.map((e, i) => (
                  <li key={i}>{e}</li>
                ))}
              </ul>
            )}

            <CubeNetPreview
              facelets={simFacelets}
              highlightSuspectFaces={simValidation.suspectFaces}
            />
          </div>
        </section>
      )}
    </div>
  );
}
