import { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import {
  ELO_TITLE_TIERS,
  HIGH_RANK_ELO_THRESHOLD,
  RANKED_UNLOCK_UNRANKED_GAMES,
  getEloTitle,
  getUnrankedGamesRemaining,
  isHighRankElo,
  isRankedUnlocked,
  type QueueStatusPayload,
} from "@cubeduel/shared";
import { apiRequest } from "../../api/client";
import { connectSocket } from "../../api/socket";
import { DualCamBadge, TitleBadge } from "../../components/TitleBadge";
import { formatTimeMs } from "../../components/formatTime";
import { useAuthStore } from "../../stores/authStore";
import { useMatchStore } from "../../stores/matchStore";

export function LobbyPage() {
  const user = useAuthStore((s) => s.user);
  const fetchMe = useAuthStore((s) => s.fetchMe);
  const queueStatus = useMatchStore((s) => s.queueStatus);
  const setQueueStatus = useMatchStore((s) => s.setQueueStatus);
  const navigate = useNavigate();

  const rankedUnlocked = user
    ? isRankedUnlocked(user.unrankedGamesPlayed, user.gamesPlayed)
    : false;

  const [socketConnected, setSocketConnected] = useState(false);
  const [socketError, setSocketError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [selectedRanked, setSelectedRanked] = useState(rankedUnlocked);
  const [consentOpen, setConsentOpen] = useState(false);
  const [consentSaving, setConsentSaving] = useState(false);

  // Keep mode selection aligned when Ranked is locked or unlocks after matches.
  useEffect(() => {
    if (!rankedUnlocked && selectedRanked) {
      setSelectedRanked(false);
    }
  }, [rankedUnlocked, selectedRanked]);

  useEffect(() => {
    const socket = connectSocket();

    function onConnect() {
      setSocketConnected(true);
      setSocketError(null);
    }

    function onDisconnect() {
      setSocketConnected(false);
    }

    function onConnectError(err: Error) {
      setSocketConnected(false);
      setSocketError(err.message || "Could not connect to matchmaking server");
    }

    function onQueueStatus(status: QueueStatusPayload) {
      setQueueStatus(status);
    }

    function onMatchFound(payload: { matchId: string }) {
      setQueueStatus({
        inQueue: false,
        ranked: false,
        waitSeconds: 0,
        currentWindow: 0,
        currentTimeWindowMs: null,
        matchingMode: "elo_and_time",
        queueSize: 0,
      });
      navigate(`/match/${payload.matchId}`);
    }

    setSocketConnected(socket.connected);
    socket.on("connect", onConnect);
    socket.on("disconnect", onDisconnect);
    socket.on("connect_error", onConnectError);
    socket.on("queue:status", onQueueStatus);
    socket.on("match:found", onMatchFound);

    return () => {
      socket.off("connect", onConnect);
      socket.off("disconnect", onDisconnect);
      socket.off("connect_error", onConnectError);
      socket.off("queue:status", onQueueStatus);
      socket.off("match:found", onMatchFound);
    };
  }, [navigate, setQueueStatus]);

  useEffect(() => {
    if (!consentOpen) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") setConsentOpen(false);
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [consentOpen]);

  function emitJoinQueue(ranked: boolean) {
    setBusy(true);
    setSocketError(null);
    const socket = connectSocket();
    socket.emit("queue:join", { ranked }, (res?: { ok: boolean; error?: string }) => {
      setBusy(false);
      if (res && !res.ok) {
        setSocketError(res.error ?? "Unable to join queue");
      }
    });
  }

  function handleJoinQueueClick() {
    if (selectedRanked && !rankedUnlocked) {
      setSocketError(
        `Ranked unlocks after ${RANKED_UNLOCK_UNRANKED_GAMES} unranked games.`
      );
      return;
    }
    if (user && !user.cameraConsentAt) {
      setConsentOpen(true);
      return;
    }
    emitJoinQueue(selectedRanked);
  }

  async function handleAcceptConsent() {
    setConsentSaving(true);
    try {
      await apiRequest("/api/users/me/consent", { method: "POST" });
      await fetchMe();
      setConsentOpen(false);
      emitJoinQueue(selectedRanked);
    } catch (err) {
      setSocketError(err instanceof Error ? err.message : "Could not record consent");
    } finally {
      setConsentSaving(false);
    }
  }

  function handleLeaveQueue() {
    setBusy(true);
    const socket = connectSocket();
    socket.emit("queue:leave", () => {
      setBusy(false);
    });
  }

  if (!user) return null;

  const titleInfo = getEloTitle(user.elo, user.gamesPlayed, user.unrankedGamesPlayed);
  const remainingUnranked = getUnrankedGamesRemaining(user.unrankedGamesPlayed, user.gamesPlayed);
  const unlockPercent = Math.min(
    100,
    Math.round((Math.min(user.unrankedGamesPlayed, RANKED_UNLOCK_UNRANKED_GAMES) / RANKED_UNLOCK_UNRANKED_GAMES) * 100)
  );
  const highRankMode = isHighRankElo(user.elo);

  return (
    <div className="mx-auto max-w-6xl px-4 py-6 sm:px-6 sm:py-8 space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1
            className="font-display font-bold uppercase tracking-tight"
            style={{ fontSize: "clamp(1.75rem, 3.6vw, 2.5rem)", lineHeight: 1.08 }}
          >
            3x3 Competition Arena
          </h1>
          <p className="mt-1 text-sm sm:text-base" style={{ color: "var(--ink-secondary)" }}>
            Fast-paced 1v1 duels with shared WCA scrambles, 6-face verification, and live video.
          </p>
        </div>

        <div
          className="font-timer text-xs font-semibold px-3 py-1.5 rounded-sm border flex items-center gap-2"
          style={{
            backgroundColor: "var(--bg-surface)",
            borderColor: socketConnected ? "var(--ready)" : "var(--danger)",
            color: socketConnected ? "var(--ready)" : "var(--danger)",
          }}
        >
          <span
            aria-hidden="true"
            className="inline-block h-2 w-2 rounded-full"
            style={{ backgroundColor: socketConnected ? "var(--ready)" : "var(--danger)" }}
          />
          <span>{socketConnected ? "MATCH SERVER LIVE" : "MATCH SERVER OFFLINE"}</span>
        </div>
      </div>

      {socketError && (
        <div
          role="alert"
          className="rounded-sm border px-4 py-3 text-sm font-medium"
          style={{
            backgroundColor: "var(--danger-surface)",
            borderColor: "var(--danger)",
            color: "var(--danger)",
          }}
        >
          {socketError}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <section
          aria-label="Queue desk"
          className="lg:col-span-8 arena-panel p-5 sm:p-7 space-y-6"
          style={{ boxShadow: "var(--shadow-elevated)" }}
        >
          {/* Competitor telemetry strip */}
          <div
            className="grid grid-cols-1 sm:grid-cols-3 gap-4 pb-5 border-b"
            style={{ borderColor: "var(--border-subtle)" }}
          >
            <div className="space-y-1">
              <div className="text-xs font-semibold uppercase tracking-wide" style={{ color: "var(--ink-secondary)" }}>
                Competitor Rank
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <TitleBadge
                  elo={user.elo}
                  gamesPlayed={user.gamesPlayed}
                  unrankedGamesPlayed={user.unrankedGamesPlayed}
                  showFullLabel
                />
                {user.dualCamVerified && <DualCamBadge />}
              </div>
              {titleInfo.nextTitleLabel && (
                <div className="text-xs" style={{ color: "var(--ink-secondary)" }}>
                  {titleInfo.unlocked
                    ? `${titleInfo.eloToNext} Elo to ${titleInfo.nextTitleLabel}`
                    : titleInfo.nextTitleLabel}
                </div>
              )}
            </div>

            <div className="space-y-0.5">
              <div className="text-xs font-semibold uppercase tracking-wide" style={{ color: "var(--ink-secondary)" }}>
                Arena Rating
              </div>
              <div className="font-timer text-2xl font-bold">{user.elo} Elo</div>
              <div className="text-xs" style={{ color: "var(--ink-secondary)" }}>
                {user.gamesPlayed} rated | {user.unrankedGamesPlayed} unranked
              </div>
            </div>

            <div className="space-y-0.5">
              <div className="text-xs font-semibold uppercase tracking-wide" style={{ color: "var(--ink-secondary)" }}>
                Rolling Solve Avg
              </div>
              <div className="font-timer text-2xl font-bold">
                {user.averageTimeMs !== null ? formatTimeMs(user.averageTimeMs) : "Uncalibrated"}
              </div>
              <div className="text-xs" style={{ color: "var(--ink-secondary)" }}>
                {highRankMode
                  ? `High rank (${HIGH_RANK_ELO_THRESHOLD}+): Elo-only pairing`
                  : "Used with Elo for fair matches"}
              </div>
            </div>
          </div>

          {!rankedUnlocked && (
            <div
              className="rounded-sm border p-4 space-y-2"
              style={{
                backgroundColor: "var(--bg-subtle)",
                borderColor: "var(--border-strong)",
              }}
            >
              <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
                <span className="font-display font-bold uppercase">
                  Ranked Ladder Qualifier Progress
                </span>
                <span className="font-timer text-xs font-bold">
                  {user.unrankedGamesPlayed} / {RANKED_UNLOCK_UNRANKED_GAMES} unranked games
                </span>
              </div>
              <div
                className="h-2 w-full rounded-sm overflow-hidden"
                style={{ backgroundColor: "var(--bg-surface)" }}
                role="progressbar"
                aria-valuenow={user.unrankedGamesPlayed}
                aria-valuemin={0}
                aria-valuemax={RANKED_UNLOCK_UNRANKED_GAMES}
                aria-label="Unranked matches completed toward unlocking Ranked 1v1"
              >
                <div
                  className="h-full transition-all"
                  style={{
                    width: `${unlockPercent}%`,
                    backgroundColor: "var(--accent)",
                  }}
                />
              </div>
              <p className="text-xs" style={{ color: "var(--ink-secondary)" }}>
                Complete {remainingUnranked} more unranked{" "}
                {remainingUnranked === 1 ? "match" : "matches"} to calibrate your solve average and
                unlock Ranked 1v1 and CubeDuel Elo titles.
              </p>
            </div>
          )}

          {/* Queue mode selector */}
          <fieldset disabled={queueStatus.inQueue} className="space-y-2.5">
            <legend className="font-display text-xs font-bold uppercase tracking-wide" style={{ color: "var(--ink-secondary)" }}>
              Select Duel Format
            </legend>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <button
                type="button"
                aria-pressed={!selectedRanked}
                onClick={() => setSelectedRanked(false)}
                className="min-h-11 rounded-sm p-4 text-left border-2 transition-colors"
                style={{
                  backgroundColor: !selectedRanked ? "var(--bg-subtle)" : "var(--bg-surface)",
                  borderColor: !selectedRanked ? "var(--accent)" : "var(--border-subtle)",
                }}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-display font-bold text-base uppercase">Unranked 1v1</span>
                  <span
                    className="font-timer text-xs font-bold px-1.5 py-0.5 rounded-sm"
                    style={{
                      backgroundColor: "var(--ready-surface)",
                      color: "var(--ready)",
                    }}
                  >
                    OPEN
                  </span>
                </div>
                <p className="text-xs mt-1" style={{ color: "var(--ink-secondary)" }}>
                  Pairs by Elo and average solve time. Zero Elo risk; counts toward the 10-game
                  Ranked unlock.
                </p>
              </button>

              <button
                type="button"
                aria-pressed={selectedRanked}
                disabled={!rankedUnlocked || queueStatus.inQueue}
                onClick={() => {
                  if (rankedUnlocked) setSelectedRanked(true);
                }}
                className="min-h-11 rounded-sm p-4 text-left border-2 transition-colors"
                style={{
                  backgroundColor: selectedRanked ? "var(--bg-subtle)" : "var(--bg-surface)",
                  borderColor: selectedRanked ? "var(--accent)" : "var(--border-subtle)",
                  opacity: rankedUnlocked ? 1 : 0.72,
                }}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-display font-bold text-base uppercase">Ranked 1v1</span>
                  <span
                    className="font-timer text-xs font-bold px-1.5 py-0.5 rounded-sm"
                    style={{
                      backgroundColor: rankedUnlocked ? "var(--accent)" : "var(--bg-subtle)",
                      color: rankedUnlocked ? "var(--accent-ink)" : "var(--ink-secondary)",
                    }}
                  >
                    {rankedUnlocked ? "UNLOCKED" : `LOCKED ${user.unrankedGamesPlayed}/10`}
                  </span>
                </div>
                <p className="text-xs mt-1" style={{ color: "var(--ink-secondary)" }}>
                  {rankedUnlocked
                    ? highRankMode
                      ? `High-Rank (${HIGH_RANK_ELO_THRESHOLD}+): prioritizes Elo only. Counts toward titles.`
                      : "Pairs by Elo + avg solve time. Updates rating and climbs CubeDuel titles."
                    : `Finish ${remainingUnranked} more unranked ${remainingUnranked === 1 ? "game" : "games"} to unlock Ranked 1v1.`}
                </p>
              </button>
            </div>
          </fieldset>

          {/* Live queue status radar */}
          <div
            className="rounded-sm p-4 border"
            style={{
              backgroundColor: "var(--bg-subtle)",
              borderColor: queueStatus.inQueue ? "var(--accent)" : "var(--border-subtle)",
            }}
          >
            {queueStatus.inQueue ? (
              <div className="space-y-2" role="status" aria-live="polite">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-display font-bold uppercase" style={{ color: "var(--accent-text)" }}>
                    Searching {queueStatus.ranked ? "Ranked 1v1" : "Unranked 1v1"} Queue...
                  </span>
                  <span className="font-timer text-sm font-bold">
                    WAIT {queueStatus.waitSeconds}s
                  </span>
                </div>
                <p className="text-sm" style={{ color: "var(--ink-secondary)" }}>
                  {queueStatus.matchingMode === "elo_only_high_rank"
                    ? `High-Rank priority (${HIGH_RANK_ELO_THRESHOLD}+ Elo): matching by Elo only (+/-${queueStatus.currentWindow} Elo).`
                    : queueStatus.currentTimeWindowMs !== null
                      ? `Hybrid pairing: +/-${queueStatus.currentWindow} Elo and +/-${(queueStatus.currentTimeWindowMs / 1000).toFixed(1)}s solve average.`
                      : `Hybrid pairing: +/-${queueStatus.currentWindow} Elo (average time calibrates after your first valid solve).`}{" "}
                  Players queued in mode: {queueStatus.queueSize}.
                </p>
              </div>
            ) : (
              <p className="text-sm" style={{ color: "var(--ink-secondary)" }}>
                Standby. Select{" "}
                {rankedUnlocked ? "Unranked or Ranked" : "Unranked 1v1"} above and press the queue
                button when your cube is in hand.
              </p>
            )}
          </div>

          <div className="flex flex-wrap gap-3">
            {!queueStatus.inQueue ? (
              <button
                type="button"
                disabled={!socketConnected || busy || (selectedRanked && !rankedUnlocked)}
                onClick={handleJoinQueueClick}
                className="btn-primary uppercase"
              >
                {busy
                  ? "Entering Queue..."
                  : selectedRanked
                    ? "Enter Ranked Queue"
                    : "Enter Unranked Queue"}
              </button>
            ) : (
              <button
                type="button"
                disabled={busy}
                onClick={handleLeaveQueue}
                className="btn-secondary"
              >
                Leave queue
              </button>
            )}

            <Link to="/practice" className="btn-secondary inline-flex items-center justify-center">
              Solo practice
            </Link>
            <Link to="/profile" className="btn-secondary inline-flex items-center justify-center">
              Titles & dossier
            </Link>
          </div>
        </section>

        <aside className="lg:col-span-4 space-y-4">
          <div className="surface-card p-5 space-y-3">
            <h2 className="font-display text-sm font-bold uppercase tracking-wide">
              Matchmaking Rules
            </h2>
            <ul className="space-y-2.5 text-sm" style={{ color: "var(--ink-secondary)" }}>
              <li>
                <strong style={{ color: "var(--ink-primary)" }}>Ranked Unlock:</strong> Complete{" "}
                {RANKED_UNLOCK_UNRANKED_GAMES} unranked duels to unlock Ranked 1v1 and titles.
              </li>
              <li>
                <strong style={{ color: "var(--ink-primary)" }}>Hybrid Pairing:</strong> Below{" "}
                {HIGH_RANK_ELO_THRESHOLD} Elo, opponents are matched on both Elo and rolling average
                solve time.
              </li>
              <li>
                <strong style={{ color: "var(--ink-primary)" }}>High-Rank Priority:</strong> At{" "}
                {HIGH_RANK_ELO_THRESHOLD}+ Elo (PLL Finisher and above), queue prioritizes Elo only.
              </li>
              <li>
                <strong style={{ color: "var(--ink-primary)" }}>Fair Play:</strong> 6-face webcam
                verification, liveness check, presence tracking, and optional phone side-cam.
              </li>
            </ul>
          </div>

          <div className="surface-card p-5 space-y-2.5">
            <div className="flex items-center justify-between">
              <h2 className="font-display text-sm font-bold uppercase tracking-wide">
                Top Ladder Titles
              </h2>
              <Link
                to="/profile"
                className="text-xs font-semibold underline"
                style={{ color: "var(--accent-text)" }}
              >
                All {ELO_TITLE_TIERS.length} tiers
              </Link>
            </div>
            <div className="space-y-1.5 text-xs">
              {ELO_TITLE_TIERS.slice(4).map((tier) => (
                <div
                  key={tier.code}
                  className="flex items-center justify-between py-1 border-b last:border-b-0"
                  style={{ borderColor: "var(--border-subtle)" }}
                >
                  <span className="font-semibold">
                    <span className="font-timer font-bold mr-1.5" style={{ color: "var(--accent-text)" }}>
                      {tier.code}
                    </span>
                    {tier.label}
                  </span>
                  <span className="font-timer" style={{ color: "var(--ink-secondary)" }}>
                    {tier.minElo}+ Elo
                  </span>
                </div>
              ))}
            </div>
          </div>
        </aside>
      </div>

      {consentOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="consent-dialog-title"
        >
          <div className="arena-panel w-full max-w-md p-6 space-y-4">
            <h2 id="consent-dialog-title" className="font-display text-lg font-bold uppercase">
              Camera & Video Recording Consent
            </h2>
            <p className="text-sm" style={{ color: "var(--ink-secondary)" }}>
              Before your first live match, confirm that you consent to streaming your webcam to
              your opponent via LiveKit and storing short solve evidence clips and verification
              keyframes for up to 7 days for anti-cheat review.
            </p>
            <p className="text-xs" style={{ color: "var(--ink-secondary)" }}>
              You can export your data or delete your account and clips anytime in{" "}
              <Link to="/profile" className="underline font-semibold" style={{ color: "var(--accent-text)" }}>
                Profile
              </Link>
              . Read the full{" "}
              <Link to="/privacy" className="underline font-semibold" style={{ color: "var(--accent-text)" }}>
                Privacy Policy
              </Link>
              .
            </p>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                className="btn-secondary text-sm"
                onClick={() => setConsentOpen(false)}
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={consentSaving}
                onClick={handleAcceptConsent}
                className="btn-primary text-sm uppercase"
              >
                {consentSaving ? "Saving consent..." : "I agree, enter queue"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
