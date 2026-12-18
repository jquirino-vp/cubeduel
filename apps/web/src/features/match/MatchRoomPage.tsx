import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import type { MatchSnapshot } from "@cubeduel/shared";
import { LivenessChallengeVerifier, computeVerificationSignature } from "@cubeduel/vision";
import { apiRequest } from "../../api/client";
import { connectSocket } from "../../api/socket";
import { CubeSpectrumRail } from "../../components/CubeMark";
import { LiveVideoPanel } from "../../components/LiveVideoPanel";
import { ScrambleDisplay } from "../../components/ScrambleDisplay";
import { SolveTimer, type SolveCompletionPayload } from "../../components/SolveTimer";
import { DualCamBadge, TitleBadge } from "../../components/TitleBadge";
import { formatSolveOutcome } from "../../components/formatTime";
import { useAuthStore } from "../../stores/authStore";
import { useMatchStore, type MatchWarning } from "../../stores/matchStore";
import { useVisionStore } from "../../stores/visionStore";
import { VisionWorkerClient } from "../../workers/visionClient";
import { DualCamPairingCard } from "../dualcam/DualCamPairingCard";
import { ColorCalibration } from "../scanner/ColorCalibration";
import { GuidedCubeScanner, type CompletedScanOutput } from "../scanner/GuidedCubeScanner";

export function MatchRoomPage() {
  const { matchId } = useParams<{ matchId: string }>();
  const navigate = useNavigate();
  const user = useAuthStore((s) => s.user);
  const fetchMe = useAuthStore((s) => s.fetchMe);
  const match = useMatchStore((s) => s.activeMatch);
  const warning = useMatchStore((s) => s.warning);
  const setActiveMatch = useMatchStore((s) => s.setActiveMatch);
  const setWarning = useMatchStore((s) => s.setWarning);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [localCameraReady, setLocalCameraReady] = useState(false);
  const [localStream, setLocalStream] = useState<MediaStream | null>(null);
  const isCustomCalibrated = useVisionStore((s) => s.isCustomCalibrated);
  const calibration = useVisionStore((s) => s.calibration);
  const [showCalibration, setShowCalibration] = useState(false);
  const [scanFeedback, setScanFeedback] = useState<string | null>(null);
  const [solveScanSubmitted, setSolveScanSubmitted] = useState(false);
  const [livenessVisible, setLivenessVisible] = useState(false);
  const [livenessProgress, setLivenessProgress] = useState(0);
  const [livenessPassedLocal, setLivenessPassedLocal] = useState(false);

  // Pre-match camera setup checklist
  const [checkCubeVisible, setCheckCubeVisible] = useState(false);
  const [checkLighting, setCheckLighting] = useState(false);
  const [checkHandsVisible, setCheckHandsVisible] = useState(false);

  // Report modal state
  const [reportOpen, setReportOpen] = useState(false);
  const [reportReason, setReportReason] = useState("");
  const [reportSubmitting, setReportSubmitting] = useState(false);
  const [reportFeedback, setReportFeedback] = useState<string | null>(null);
  const reportTriggerRef = useRef<HTMLButtonElement>(null);
  const refreshedResultForMatchRef = useRef<string | null>(null);
  const userId = user?.id ?? null;

  useEffect(() => {
    if (!matchId || !userId) return;
    let active = true;
    setLoading(true);
    setError(null);
    setWarning(null);
    refreshedResultForMatchRef.current = null;

    const socket = connectSocket();

    function onMatchState(snapshot: MatchSnapshot) {
      if (snapshot.matchId !== matchId) return;
      setActiveMatch(snapshot);
      setLoading(false);
      if (
        snapshot.state === "RESULT" &&
        refreshedResultForMatchRef.current !== snapshot.matchId
      ) {
        refreshedResultForMatchRef.current = snapshot.matchId;
        void fetchMe();
      }
    }

    function onMatchWarning(payload: MatchWarning) {
      setWarning(payload);
    }

    function onMatchFound(payload: { matchId: string }) {
      if (payload.matchId !== matchId) {
        navigate(`/match/${payload.matchId}`);
      }
    }

    socket.on("match:state", onMatchState);
    socket.on("match:warning", onMatchWarning);
    socket.on("match:found", onMatchFound);

    socket.emit(
      "match:join",
      { matchId },
      (res?: { ok: boolean; snapshot?: MatchSnapshot; error?: string }) => {
        if (!active) return;
        if (res?.ok && res.snapshot) {
          setActiveMatch(res.snapshot);
          setLoading(false);
        } else {
          // Fallback to REST load for completed/historical matches.
          void apiRequest<{ match: MatchSnapshot }>(`/api/matches/${matchId}`)
            .then((data) => {
              if (!active) return;
              setActiveMatch(data.match);
              setLoading(false);
            })
            .catch((err) => {
              if (!active) return;
              setError(err instanceof Error ? err.message : "Could not load match");
              setLoading(false);
            });
        }
      }
    );

    return () => {
      active = false;
      socket.off("match:state", onMatchState);
      socket.off("match:warning", onMatchWarning);
      socket.off("match:found", onMatchFound);
    };
  }, [fetchMe, matchId, navigate, setActiveMatch, setWarning, userId]);

  useEffect(() => {
    if (!reportOpen) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") {
        setReportOpen(false);
        reportTriggerRef.current?.focus();
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [reportOpen]);

  const handleCameraActiveChange = useCallback(
    (active: boolean) => {
      if (!matchId) return;
      const socket = connectSocket();
      socket.emit("match:camera_state", { matchId, active });
    },
    [matchId]
  );

  const handleStartSolving = useCallback(() => {
    if (!matchId) return;
    connectSocket().emit("match:status", { matchId, status: "solving" });
  }, [matchId]);

  const handleSolveComplete = useCallback(
    (payload: SolveCompletionPayload) => {
      if (!matchId) return;
      setSolveScanSubmitted(false);
      setScanFeedback(null);
      connectSocket().emit("match:submit_solve", {
        matchId,
        timeMs: payload.timeMs,
        penalty: payload.penalty,
        inspectionElapsedMs: payload.inspectionElapsedMs,
        awaitSolveScan: payload.penalty !== "DNF",
        timingMode: payload.timingMode,
        autoStopMs: payload.autoStopMs,
        manualStopMs: payload.manualStopMs,
        autoStopLatencyFrames: payload.autoStopLatencyFrames,
        presenceEvents: payload.presenceEvents,
        clientMeta: {
          stoppedAtEpochMs: Date.now(),
          inputMethod: payload.inputMethod,
        },
      });
    },
    [matchId]
  );

  const handleScrambleScanSubmit = useCallback(
    async (output: CompletedScanOutput) => {
      if (!matchId || !match?.verificationNonce) return;
      setScanFeedback("Verifying scramble scan on server...");
      const timestampMs = Date.now();
      const signature = await computeVerificationSignature({
        nonce: match.verificationNonce,
        matchId,
        kind: "scramble",
        facelets: output.facelets,
        timestampMs,
      });

      connectSocket().emit(
        "match:submit_scramble_scan",
        {
          matchId,
          kind: "scramble",
          facelets: output.facelets,
          perFaceConfidence: output.perFaceConfidence,
          avgFrameMs: output.avgFrameMs,
          timestampMs,
          nonce: match.verificationNonce,
          signature,
          keyframes: output.keyframes,
        },
        (res?: { ok: boolean; reason?: string; attemptsRemaining?: number }) => {
          if (res?.ok) {
            setScanFeedback("Scramble verified by server.");
          } else {
            const left =
              res?.attemptsRemaining !== undefined
                ? ` (${res.attemptsRemaining} attempts remaining)`
                : "";
            setScanFeedback(
              `${res?.reason ?? "Scramble scan rejected by server."}${left}`
            );
          }
        }
      );
    },
    [match?.verificationNonce, matchId]
  );

  const handleSolveScanSubmit = useCallback(
    async (output: CompletedScanOutput) => {
      if (!matchId || !match?.verificationNonce) return;
      setSolveScanSubmitted(true);
      setScanFeedback("Submitting solved-state scan to server...");
      const timestampMs = Date.now();
      const signature = await computeVerificationSignature({
        nonce: match.verificationNonce,
        matchId,
        kind: "solved",
        facelets: output.facelets,
        timestampMs,
      });

      connectSocket().emit(
        "match:submit_solve_scan",
        {
          matchId,
          kind: "solved",
          facelets: output.facelets,
          perFaceConfidence: output.perFaceConfidence,
          avgFrameMs: output.avgFrameMs,
          timestampMs,
          nonce: match.verificationNonce,
          signature,
          keyframes: output.keyframes,
        },
        (res?: { ok: boolean; reason?: string }) => {
          if (res?.ok) {
            setScanFeedback("Solved state verified by server.");
          } else {
            setScanFeedback(res?.reason ?? "Solve held for moderation review.");
          }
        }
      );
    },
    [match?.verificationNonce, matchId]
  );

  async function handleSubmitReport(e: FormEvent) {
    e.preventDefault();
    if (!matchId || reportReason.trim().length < 5) {
      setReportFeedback("Please enter at least 5 characters describing the issue.");
      return;
    }

    setReportSubmitting(true);
    setReportFeedback(null);
    try {
      const res = await apiRequest<{ report: { id: string; attachedClipCount: number } }>(
        "/api/reports",
        {
          method: "POST",
          body: JSON.stringify({ matchId, reason: reportReason.trim() }),
        }
      );
      setReportFeedback(
        `Report submitted (${res.report.attachedClipCount} saved video clip${res.report.attachedClipCount === 1 ? "" : "s"} attached).`
      );
      setReportReason("");
    } catch (err) {
      setReportFeedback(err instanceof Error ? err.message : "Could not submit report");
    } finally {
      setReportSubmitting(false);
    }
  }

  const myLivenessChallenge =
    match && user
      ? match.playerA.userId === user.id
        ? match.livenessChallengeA
        : match.livenessChallengeB
      : null;

  // Randomized liveness challenge runner during CAMERA_CHECK.
  useEffect(() => {
    if (!match || match.state !== "CAMERA_CHECK" || !myLivenessChallenge || !localStream) {
      return;
    }
    if (livenessPassedLocal) return;

    let cancelled = false;
    const delayTimer = setTimeout(() => {
      if (!cancelled) setLivenessVisible(true);
    }, myLivenessChallenge.delayMs);

    const video = document.createElement("video");
    video.srcObject = localStream;
    video.muted = true;
    video.playsInline = true;
    void video.play().catch(() => {});

    const worker = new VisionWorkerClient();
    const verifier = new LivenessChallengeVerifier(myLivenessChallenge.targetColor, 6, 0.52);

    const poll = setInterval(async () => {
      if (cancelled || video.readyState < 2 || !video.videoWidth) return;
      try {
        const { detection } = await worker.detectFromVideo(video, calibration);
        const prog = verifier.push(detection);
        setLivenessProgress(prog.progress);
        if (prog.passed) {
          cancelled = true;
          setLivenessPassedLocal(true);
          connectSocket().emit("match:liveness_result", {
            matchId: match.matchId,
            challengeId: myLivenessChallenge.id,
            passed: true,
            observedColor: prog.observedColor,
            confidence: prog.confidence,
          });
        }
      } catch {
        // Ignore transient decode skips.
      }
    }, 200);

    return () => {
      cancelled = true;
      clearTimeout(delayTimer);
      clearInterval(poll);
      worker.dispose();
      video.srcObject = null;
    };
  }, [calibration, livenessPassedLocal, localStream, match, myLivenessChallenge]);

  if (!user || !matchId) return null;

  if (loading) {
    return (
      <div className="mx-auto max-w-5xl px-4 py-12" role="status" aria-live="polite">
        <p className="text-base font-medium">Loading match room...</p>
      </div>
    );
  }

  if (error || !match) {
    return (
      <div className="mx-auto max-w-3xl px-4 py-12 space-y-4">
        <div
          role="alert"
          className="rounded-md p-4 text-sm font-medium"
          style={{ backgroundColor: "var(--danger-surface)", color: "var(--danger)" }}
        >
          {error ?? "Match room not found."}
        </div>
        <Link to="/" className="btn-secondary inline-flex items-center">
          Return to lobby
        </Link>
      </div>
    );
  }

  const isPlayerA = match.playerA.userId === user.id;
  const me = isPlayerA ? match.playerA : match.playerB;
  const opponent = isPlayerA ? match.playerB : match.playerA;
  const myDelta = isPlayerA ? match.eloDeltaA : match.eloDeltaB;
  const checklistDone = checkCubeVisible && checkLighting && checkHandsVisible;
  const recordingActive = match.state === "INSPECTION" || match.state === "SOLVING";

  return (
    <div className="mx-auto max-w-6xl px-4 py-6 sm:px-6 space-y-6">
      <section className="arena-panel overflow-hidden">
        <div className="p-4 sm:p-5 flex flex-wrap items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <span
                className="font-timer text-xs font-bold px-2 py-0.5 rounded-sm"
                style={{
                  backgroundColor: match.ranked ? "var(--accent)" : "var(--bg-subtle)",
                  color: match.ranked ? "var(--accent-ink)" : "var(--ink-primary)",
                }}
              >
                {match.ranked ? "RANKED 1v1" : "UNRANKED 1v1"}
              </span>
              {match.dualCamVerified && <DualCamBadge />}
              <span className="font-timer text-xs font-semibold uppercase" style={{ color: "var(--ink-secondary)" }}>
                STAGE: {match.state.replace(/_/g, " ")}
              </span>
            </div>
            <h1 className="font-display text-xl sm:text-2xl font-bold uppercase tracking-tight">
              {match.playerA.username}{" "}
              <span style={{ color: "var(--accent-text)" }}>vs</span>{" "}
              {match.playerB.username}
            </h1>
          </div>

          <div className="flex flex-wrap items-center gap-2 font-timer text-sm">
            <TitleBadge
              elo={match.playerA.elo}
              gamesPlayed={match.playerA.gamesPlayed}
              unrankedGamesPlayed={match.playerA.unrankedGamesPlayed}
            />
            <span className="font-bold">{match.playerA.elo}</span>
            <span style={{ color: "var(--ink-secondary)" }}>vs</span>
            <TitleBadge
              elo={match.playerB.elo}
              gamesPlayed={match.playerB.gamesPlayed}
              unrankedGamesPlayed={match.playerB.unrankedGamesPlayed}
            />
            <span className="font-bold">{match.playerB.elo} Elo</span>
          </div>
        </div>
        <CubeSpectrumRail />
      </section>

      {warning && match.state !== "RESULT" && match.state !== "ABANDONED" && (
        <div
          role="alert"
          className="rounded-md px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-sm font-semibold"
          style={{ backgroundColor: "var(--danger-surface)", color: "var(--danger)" }}
        >
          <span>{warning.message}</span>
          {warning.kind === "DISCONNECT" && (
            <button
              type="button"
              className="btn-secondary text-xs"
              onClick={() => connectSocket().emit("match:disconnect_rematch_agree", { matchId })}
            >
              Agree to rematch instead of forfeit
            </button>
          )}
        </div>
      )}

      <LiveVideoPanel
        matchId={matchId}
        myUsername={me.username}
        opponentUsername={opponent.username}
        opponentLiveStatus={opponent.liveStatus}
        recordingActive={recordingActive}
        onLocalStreamReady={setLocalCameraReady}
        onStreamChange={setLocalStream}
        onCameraActiveChange={handleCameraActiveChange}
      />

      {match.state === "CAMERA_CHECK" && (
        <section
          aria-label="Pre-match camera setup checklist"
          className="surface-card rounded-lg p-5 sm:p-6 space-y-4"
        >
          <div>
            <h2 className="text-lg font-bold">Camera setup checklist</h2>
            <p className="mt-1 text-sm" style={{ color: "var(--ink-secondary)" }}>
              Verify your framing in the preview above before the scramble is issued.
            </p>
          </div>

          <div className="space-y-2">
            <label className="flex items-center gap-3 min-h-11 text-sm font-medium">
              <input
                type="checkbox"
                checked={checkCubeVisible}
                onChange={(e) => setCheckCubeVisible(e.target.checked)}
                className="h-5 w-5"
              />
              <span>3x3 cube is clearly visible inside the camera frame</span>
            </label>
            <label className="flex items-center gap-3 min-h-11 text-sm font-medium">
              <input
                type="checkbox"
                checked={checkLighting}
                onChange={(e) => setCheckLighting(e.target.checked)}
                className="h-5 w-5"
              />
              <span>Lighting is even and stickers are distinguishable</span>
            </label>
            <label className="flex items-center gap-3 min-h-11 text-sm font-medium">
              <input
                type="checkbox"
                checked={checkHandsVisible}
                onChange={(e) => setCheckHandsVisible(e.target.checked)}
                className="h-5 w-5"
              />
              <span>Face and hands stay visible in the frame</span>
            </label>
          </div>

          {myLivenessChallenge && (
            <div
              className="rounded-md p-4 border space-y-2"
              style={{
                backgroundColor:
                  me.livenessPassed || livenessPassedLocal
                    ? "var(--ready-surface)"
                    : "var(--bg-subtle)",
                borderColor:
                  me.livenessPassed || livenessPassedLocal
                    ? "var(--ready)"
                    : "var(--border-subtle)",
              }}
            >
              <div className="flex items-center justify-between gap-2 text-sm">
                <span className="font-bold">Anti-spoof liveness check</span>
                <span className="font-timer text-xs font-semibold">
                  {me.livenessPassed || livenessPassedLocal
                    ? "Verified"
                    : livenessVisible
                      ? `${Math.round(livenessProgress * 100)}%`
                      : "Issuing prompt..."}
                </span>
              </div>
              <p className="text-sm" style={{ color: "var(--ink-secondary)" }}>
                {me.livenessPassed || livenessPassedLocal
                  ? "Live camera verified."
                  : livenessVisible
                    ? myLivenessChallenge.prompt
                    : "Hold your cube ready for a brief randomized center-color prompt."}
              </p>
            </div>
          )}

          <DualCamPairingCard matchId={matchId} dualCamVerified={match.dualCamVerified} />

          <div className="flex flex-wrap items-center gap-4 pt-2">
            <button
              type="button"
              disabled={!checklistDone || me.cameraReady}
              onClick={() => connectSocket().emit("match:camera_ready", { matchId })}
              className="btn-primary"
            >
              {me.cameraReady ? "Waiting for opponent..." : "Confirm camera ready"}
            </button>

            {!localCameraReady && (
              <span className="text-xs font-medium" style={{ color: "var(--danger)" }}>
                Allow webcam permission in your browser for live video verification.
              </span>
            )}
          </div>
        </section>
      )}

      {match.state === "SCRAMBLE_VERIFY" && match.scramble && (
        <div className="space-y-4">
          <ScrambleDisplay scramble={match.scramble} interactive />

          <div className="surface-card rounded-lg p-4 flex flex-wrap items-center justify-between gap-3">
            <div className="text-sm">
              <p className="font-semibold">
                {me.scrambleReady
                  ? "Your scramble is verified. Waiting for opponent."
                  : "Apply the scramble above, then complete the 6-face webcam scan."}
              </p>
              <p style={{ color: "var(--ink-secondary)" }}>
                Opponent status: {opponent.scrambleReady ? "Verified and ready" : "Scrambling / scanning"} |
                Color calibration: {isCustomCalibrated ? "Calibrated" : "Daylight defaults"}
              </p>
            </div>

            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => setShowCalibration((v) => !v)}
                className="btn-secondary text-xs"
              >
                {showCalibration ? "Hide calibration" : "Calibrate colors"}
              </button>
              <button
                type="button"
                disabled={me.scrambleReady}
                onClick={() => connectSocket().emit("match:scramble_ready", { matchId })}
                className="btn-secondary text-xs"
              >
                Honor-system ready fallback
              </button>
            </div>
          </div>

          {scanFeedback && (
            <div
              role="status"
              className="rounded-md p-3 text-sm font-semibold"
              style={{ backgroundColor: "var(--bg-subtle)", color: "var(--ink-primary)" }}
            >
              {scanFeedback}
            </div>
          )}

          {showCalibration && (
            <ColorCalibration
              externalStream={localStream}
              onComplete={() => setShowCalibration(false)}
            />
          )}

          {!me.scrambleReady && (
            <GuidedCubeScanner
              mode={{ kind: "scramble", scramble: match.scramble }}
              externalStream={localStream}
              onScanComplete={handleScrambleScanSubmit}
            />
          )}
        </div>
      )}

      {(match.state === "INSPECTION" || match.state === "SOLVING") && (
        <div className="space-y-4">
          <SolveTimer
            countdownEndsAt={match.countdownEndsAt}
            inspectionEndsAt={match.inspectionEndsAt}
            alreadyFinished={me.liveStatus === "finished"}
            monitorStream={localStream}
            onStartSolving={handleStartSolving}
            onSolveComplete={handleSolveComplete}
          />
          {me.liveStatus === "finished" && !solveScanSubmitted && (
            <GuidedCubeScanner
              mode={{ kind: "solved" }}
              externalStream={localStream}
              deadlineMs={match.solveVerifyEndsAt}
              onScanComplete={handleSolveScanSubmit}
            />
          )}
          {match.scramble && <ScrambleDisplay scramble={match.scramble} interactive={false} />}
        </div>
      )}

      {match.state === "SOLVE_VERIFY" && (
        <div className="space-y-4">
          {scanFeedback && (
            <div
              role="status"
              className="rounded-md p-3 text-sm font-semibold"
              style={{ backgroundColor: "var(--bg-subtle)", color: "var(--ink-primary)" }}
            >
              {scanFeedback}
            </div>
          )}

          {me.solveVerified || solveScanSubmitted ? (
            <section className="surface-card rounded-lg p-6">
              <h2 className="text-lg font-bold">Post-solve scan submitted</h2>
              <p className="mt-1 text-sm" style={{ color: "var(--ink-secondary)" }}>
                Waiting for {opponent.username} to complete the 6-face solved verification scan.
              </p>
            </section>
          ) : (
            <GuidedCubeScanner
              mode={{ kind: "solved" }}
              externalStream={localStream}
              deadlineMs={match.solveVerifyEndsAt}
              onScanComplete={handleSolveScanSubmit}
            />
          )}
        </div>
      )}

      {(match.state === "RESULT" || match.state === "DISPUTE" || match.state === "ABANDONED") && (
        <section
          aria-label="Match result"
          className="surface-card rounded-lg p-6 space-y-5"
          style={{ boxShadow: "var(--shadow-elevated)" }}
        >
          <div className="flex flex-wrap items-baseline justify-between gap-3">
            <div>
              <h2 className="text-2xl font-bold">
                {match.state === "DISPUTE" && "Result held for review"}
                {match.state === "ABANDONED" && "Match ended without rating change"}
                {match.state === "RESULT" &&
                  (match.winnerId === null
                    ? "Draw (no winner)"
                    : match.winnerId === user.id
                      ? "You won this match"
                      : `${opponent.username} won this match`)}
              </h2>
              {match.disputeReason && (
                <p className="mt-1 text-sm font-medium" style={{ color: "var(--danger)" }}>
                  {match.disputeReason}
                </p>
              )}
            </div>

            {match.eloApplied && myDelta !== null && (
              <div
                className="font-timer text-lg font-bold px-3 py-1 rounded-md"
                style={{
                  backgroundColor:
                    myDelta >= 0 ? "var(--ready-surface)" : "var(--danger-surface)",
                  color: myDelta >= 0 ? "var(--ready)" : "var(--danger)",
                }}
              >
                {myDelta >= 0 ? `+${myDelta}` : myDelta} Elo
              </div>
            )}
          </div>

          {match.solves && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              {[match.playerA, match.playerB].map((p) => {
                const solve = match.solves?.find((s) => s.userId === p.userId);
                const delta = p.userId === match.playerA.userId ? match.eloDeltaA : match.eloDeltaB;
                return (
                  <div
                    key={p.userId}
                    className="rounded-md p-4 border"
                    style={{
                      backgroundColor: "var(--bg-subtle)",
                      borderColor: "var(--border-subtle)",
                    }}
                  >
                    <div className="flex items-center justify-between text-sm">
                      <span className="font-semibold">{p.username}</span>
                      {match.eloApplied && delta !== null && (
                        <span className="font-timer text-xs">
                          {delta >= 0 ? `+${delta}` : delta} Elo
                        </span>
                      )}
                    </div>
                    <div className="font-timer mt-2 text-2xl font-bold">
                      {solve ? formatSolveOutcome(solve.timeMs, solve.penalty) : "No submission"}
                    </div>
                    {solve && solve.sanityFlags.length > 0 && (
                      <p className="mt-1 text-xs font-medium" style={{ color: "var(--danger)" }}>
                        Flags: {solve.sanityFlags.join(", ")}
                      </p>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          <div className="flex flex-wrap gap-3 pt-2">
            <button
              type="button"
              disabled={me.rematchRequested}
              onClick={() => connectSocket().emit("match:rematch_request", { matchId })}
              className="btn-primary"
            >
              {me.rematchRequested
                ? "Rematch requested (waiting)"
                : opponent.rematchRequested
                  ? "Accept rematch"
                  : "Request rematch"}
            </button>

            <button
              ref={reportTriggerRef}
              type="button"
              onClick={() => {
                setReportFeedback(null);
                setReportOpen(true);
              }}
              className="btn-secondary"
            >
              Report match
            </button>

            <Link to="/" className="btn-secondary inline-flex items-center">
              Return to lobby
            </Link>
          </div>
        </section>
      )}

      {reportOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="report-dialog-title"
        >
          <div className="surface-card w-full max-w-md rounded-lg p-6 space-y-4">
            <div className="flex items-center justify-between gap-2">
              <h2 id="report-dialog-title" className="text-lg font-bold">
                Report this match
              </h2>
              <button
                type="button"
                className="btn-secondary text-sm px-3"
                onClick={() => {
                  setReportOpen(false);
                  reportTriggerRef.current?.focus();
                }}
              >
                Close
              </button>
            </div>

            <p className="text-sm" style={{ color: "var(--ink-secondary)" }}>
              Saved video clips from this match are attached automatically for admin review.
            </p>

            <form onSubmit={handleSubmitReport} className="space-y-4">
              <div>
                <label htmlFor="report-reason" className="block text-sm font-semibold mb-1.5">
                  What happened?
                </label>
                <textarea
                  id="report-reason"
                  rows={4}
                  required
                  value={reportReason}
                  onChange={(e) => setReportReason(e.target.value)}
                  placeholder="Describe the rule violation or verification concern"
                  className="input-field"
                />
              </div>

              {reportFeedback && (
                <p className="text-sm font-medium" role="status">
                  {reportFeedback}
                </p>
              )}

              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  className="btn-secondary text-sm"
                  onClick={() => {
                    setReportOpen(false);
                    reportTriggerRef.current?.focus();
                  }}
                >
                  Cancel
                </button>
                <button type="submit" disabled={reportSubmitting} className="btn-danger text-sm">
                  {reportSubmitting ? "Submitting..." : "Submit report"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
