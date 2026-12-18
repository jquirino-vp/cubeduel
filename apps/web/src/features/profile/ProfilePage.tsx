import { useCallback, useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import {
  ELO_TITLE_TIERS,
  HIGH_RANK_ELO_THRESHOLD,
  RANKED_UNLOCK_UNRANKED_GAMES,
  getEloTitle,
  isRankedUnlocked,
  type PublicUser,
  type SolvePenalty,
  type VerificationState,
} from "@cubeduel/shared";
import { apiRequest } from "../../api/client";
import { EloChart } from "../../components/EloChart";
import { DualCamBadge, TitleBadge } from "../../components/TitleBadge";
import { formatSolveOutcome, formatTimeMs } from "../../components/formatTime";
import { useAuthStore } from "../../stores/authStore";

const FACE_HEX: Record<"W" | "G" | "B" | "R" | "O" | "Y", string> = {
  W: "var(--cube-w)",
  G: "var(--cube-g)",
  B: "var(--cube-b)",
  R: "var(--cube-r)",
  O: "var(--cube-o)",
  Y: "var(--cube-y)",
};

interface ProfileResponse {
  user: PublicUser;
  eloHistory: Array<{
    id: string;
    matchId: string | null;
    eloBefore: number;
    eloAfter: number;
    delta: number;
    reason: string;
    createdAt: string;
  }>;
  recentMatches: Array<{
    id: string;
    ranked: boolean;
    dualCamVerified: boolean;
    state: string;
    startedAt: string;
    winnerId: string | null;
    eloApplied: boolean;
    eloDelta: number | null;
    opponent: {
      id: string;
      username: string;
      elo: number;
      gamesPlayed: number;
      unrankedGamesPlayed?: number;
    };
    mySolve: { timeMs: number | null; penalty: SolvePenalty; verifiedState: VerificationState } | null;
    opponentSolve: { timeMs: number | null; penalty: SolvePenalty; verifiedState: VerificationState } | null;
  }>;
}

export function ProfilePage() {
  const logout = useAuthStore((s) => s.logout);
  const navigate = useNavigate();

  const [data, setData] = useState<ProfileResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [exportBusy, setExportBusy] = useState(false);
  const [deleteConfirmOpen, setDeleteConfirmOpen] = useState(false);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [privacyStatus, setPrivacyStatus] = useState<string | null>(null);

  const loadProfile = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await apiRequest<ProfileResponse>("/api/users/me/profile");
      setData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load your profile");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadProfile();
  }, [loadProfile]);

  useEffect(() => {
    if (!deleteConfirmOpen) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") setDeleteConfirmOpen(false);
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [deleteConfirmOpen]);

  async function handleExportData() {
    setExportBusy(true);
    setPrivacyStatus(null);
    try {
      const exported = await apiRequest<Record<string, unknown>>("/api/users/me/export");
      const blob = new Blob([JSON.stringify(exported, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `cubeduel-data-${data?.user.username ?? "account"}.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      setPrivacyStatus("Downloaded your complete account data export (JSON).");
    } catch (err) {
      setPrivacyStatus(err instanceof Error ? err.message : "Could not export account data.");
    } finally {
      setExportBusy(false);
    }
  }

  async function handleDeleteAccount() {
    setDeleteBusy(true);
    try {
      await apiRequest("/api/users/me", { method: "DELETE" });
      await logout();
      navigate("/");
    } catch (err) {
      setPrivacyStatus(err instanceof Error ? err.message : "Could not delete account.");
      setDeleteBusy(false);
    }
  }

  if (loading) {
    return (
      <div className="mx-auto max-w-5xl px-4 py-10" role="status" aria-live="polite">
        <p className="text-base font-medium">Loading competitor dossier and rating history...</p>
      </div>
    );
  }

  if (error || !data) {
    return (
      <div className="mx-auto max-w-3xl px-4 py-10 space-y-4">
        <div
          role="alert"
          className="rounded-sm border p-4 text-sm font-medium"
          style={{
            backgroundColor: "var(--danger-surface)",
            borderColor: "var(--danger)",
            color: "var(--danger)",
          }}
        >
          {error ?? "Profile unavailable."}
        </div>
        <button type="button" onClick={loadProfile} className="btn-secondary">
          Retry loading profile
        </button>
      </div>
    );
  }

  const titleInfo = getEloTitle(
    data.user.elo,
    data.user.gamesPlayed,
    data.user.unrankedGamesPlayed
  );
  const unlocked = isRankedUnlocked(data.user.unrankedGamesPlayed, data.user.gamesPlayed);

  return (
    <div className="mx-auto max-w-5xl px-4 py-8 sm:px-6 space-y-7">
      <section className="arena-panel p-5 sm:p-6 flex flex-wrap items-center justify-between gap-5">
        <div className="flex items-center gap-4">
          <div
            aria-hidden="true"
            className="font-display flex h-14 w-14 items-center justify-center rounded-sm text-xl font-bold shrink-0"
            style={{ backgroundColor: "var(--accent)", color: "var(--accent-ink)" }}
          >
            {data.user.username.slice(0, 2).toUpperCase()}
          </div>
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="font-display text-2xl sm:text-3xl font-bold uppercase tracking-tight">
                {data.user.username}
              </h1>
              <TitleBadge
                elo={data.user.elo}
                gamesPlayed={data.user.gamesPlayed}
                unrankedGamesPlayed={data.user.unrankedGamesPlayed}
                showFullLabel
              />
              {data.user.dualCamVerified && <DualCamBadge />}
            </div>
            <p className="text-sm" style={{ color: "var(--ink-secondary)" }}>
              {data.user.gamesPlayed} rated | {data.user.unrankedGamesPlayed} unranked
              {titleInfo.nextTitleLabel
                ? titleInfo.unlocked
                  ? ` | ${titleInfo.eloToNext} Elo to ${titleInfo.nextTitleLabel}`
                  : ` | ${titleInfo.nextTitleLabel}`
                : " | Top CubeDuel title achieved"}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap gap-3">
          <div
            className="rounded-sm border px-4 py-2.5 text-right"
            style={{ backgroundColor: "var(--bg-subtle)", borderColor: "var(--border-subtle)" }}
          >
            <div className="text-xs font-semibold uppercase" style={{ color: "var(--ink-secondary)" }}>
              Rating
            </div>
            <div className="font-timer text-xl font-bold">{data.user.elo} Elo</div>
            {data.user.ratingDeviation !== undefined && (
              <div className="font-timer text-xs" style={{ color: "var(--ink-secondary)" }}>
                RD {Math.round(data.user.ratingDeviation)}
              </div>
            )}
          </div>

          <div
            className="rounded-sm border px-4 py-2.5 text-right"
            style={{ backgroundColor: "var(--bg-subtle)", borderColor: "var(--border-subtle)" }}
          >
            <div className="text-xs font-semibold uppercase" style={{ color: "var(--ink-secondary)" }}>
              Rolling Avg
            </div>
            <div className="font-timer text-xl font-bold">
              {data.user.averageTimeMs !== null ? formatTimeMs(data.user.averageTimeMs) : "N/A"}
            </div>
            <div className="font-timer text-xs" style={{ color: "var(--ink-secondary)" }}>
              {unlocked ? "Ranked unlocked" : `${data.user.unrankedGamesPlayed}/${RANKED_UNLOCK_UNRANKED_GAMES} unranked`}
            </div>
          </div>
        </div>
      </section>

      <EloChart history={data.eloHistory} />

      <section className="surface-card p-5 space-y-3">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="font-display text-base font-bold uppercase tracking-wide">
            CubeDuel 3x3 Elo Title Ladder
          </h2>
          <span className="font-timer text-xs" style={{ color: "var(--ink-secondary)" }}>
            High-Rank Elo-only matchmaking starts at {HIGH_RANK_ELO_THRESHOLD}+ (PLL)
          </span>
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs">
          {ELO_TITLE_TIERS.map((tier) => {
            const active = titleInfo.unlocked && titleInfo.code === tier.code;
            return (
              <div
                key={tier.code}
                className="rounded-sm p-3 border-2 space-y-1"
                style={{
                  backgroundColor: active ? "var(--bg-subtle)" : "var(--bg-surface)",
                  borderColor: active
                    ? "var(--accent)"
                    : tier.highRank
                      ? "var(--border-strong)"
                      : "var(--border-subtle)",
                }}
              >
                <div className="flex items-center justify-between gap-1.5">
                  <span className="font-timer font-bold flex items-center gap-1.5 min-w-0 whitespace-nowrap">
                    <span
                      aria-hidden="true"
                      className="inline-block h-2.5 w-2.5 rounded-[1px] shrink-0"
                      style={{ backgroundColor: FACE_HEX[tier.cubeFace] }}
                    />
                    <span>
                      {tier.code} ({tier.minElo}+)
                    </span>
                  </span>
                  {tier.highRank && (
                    <span
                      className="font-timer text-[10px] font-bold px-1 rounded-sm shrink-0 whitespace-nowrap"
                      style={{ backgroundColor: "var(--bg-subtle)", color: "var(--accent-text)" }}
                    >
                      HI-ELO
                    </span>
                  )}
                </div>
                <div className="font-semibold">{tier.label}</div>
              </div>
            );
          })}
        </div>
      </section>

      <section className="surface-card p-5 space-y-4">
        <div className="flex items-center justify-between gap-2">
          <h2 className="font-display text-base font-bold uppercase tracking-wide">Recent Matches</h2>
          <Link to="/" className="text-sm font-semibold underline" style={{ color: "var(--accent-text)" }}>
            Return to arena
          </Link>
        </div>

        {data.recentMatches.length === 0 ? (
          <p className="text-sm" style={{ color: "var(--ink-secondary)" }}>
            No completed matches yet. Enter the unranked queue in the arena to start calibrating
            your solve average.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm border-collapse">
              <thead>
                <tr className="border-b" style={{ borderColor: "var(--border-subtle)" }}>
                  <th className="py-2.5 pr-4 font-semibold">Opponent</th>
                  <th className="py-2.5 pr-4 font-semibold">Mode</th>
                  <th className="py-2.5 pr-4 font-semibold">Your time</th>
                  <th className="py-2.5 pr-4 font-semibold">Opponent time</th>
                  <th className="py-2.5 pr-4 font-semibold">Outcome</th>
                  <th className="py-2.5 font-semibold">Rating change</th>
                </tr>
              </thead>
              <tbody>
                {data.recentMatches.map((m) => {
                  const outcome =
                    m.state === "DISPUTE"
                      ? "Disputed"
                      : m.state === "ABANDONED"
                        ? "Void"
                        : m.winnerId === null
                          ? "Draw"
                          : m.winnerId === data.user.id
                            ? "Win"
                            : "Loss";

                  return (
                    <tr
                      key={m.id}
                      className="border-b last:border-b-0"
                      style={{ borderColor: "var(--border-subtle)" }}
                    >
                      <td className="py-3 pr-4 font-medium">
                        <Link
                          to={`/match/${m.id}`}
                          className="underline"
                          style={{ color: "var(--accent-text)" }}
                        >
                          {m.opponent.username}
                        </Link>
                      </td>
                      <td className="py-3 pr-4 font-timer text-xs">
                        {m.ranked ? "Ranked" : "Unranked"}
                        {m.dualCamVerified ? " / Dual-Cam" : ""}
                      </td>
                      <td className="py-3 pr-4 font-timer">
                        {m.mySolve ? formatSolveOutcome(m.mySolve.timeMs, m.mySolve.penalty) : "-"}
                      </td>
                      <td className="py-3 pr-4 font-timer">
                        {m.opponentSolve
                          ? formatSolveOutcome(m.opponentSolve.timeMs, m.opponentSolve.penalty)
                          : "-"}
                      </td>
                      <td className="py-3 pr-4 font-semibold">{outcome}</td>
                      <td className="py-3 font-timer">
                        {!m.ranked
                          ? "Unranked"
                          : m.eloApplied && m.eloDelta !== null
                            ? m.eloDelta >= 0
                              ? `+${m.eloDelta}`
                              : m.eloDelta
                            : "Held"}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="surface-card p-5 space-y-4">
        <div>
          <h2 className="font-display text-base font-bold uppercase tracking-wide">
            Privacy & Account Data
          </h2>
          <p className="text-sm mt-1" style={{ color: "var(--ink-secondary)" }}>
            Evidence clips and keyframes expire automatically after 7 days. Review our{" "}
            <Link to="/privacy" className="underline font-semibold" style={{ color: "var(--accent-text)" }}>
              Privacy Policy
            </Link>{" "}
            or export / delete your account below.
          </p>
        </div>

        {privacyStatus && (
          <p role="status" className="text-sm font-semibold">
            {privacyStatus}
          </p>
        )}

        <div className="flex flex-wrap gap-3">
          <button
            type="button"
            disabled={exportBusy}
            onClick={handleExportData}
            className="btn-secondary text-sm"
          >
            {exportBusy ? "Exporting..." : "Export my data (JSON)"}
          </button>
          <button
            type="button"
            onClick={() => setDeleteConfirmOpen(true)}
            className="btn-danger text-sm uppercase"
          >
            Delete account
          </button>
        </div>
      </section>

      {deleteConfirmOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="delete-account-title"
        >
          <div className="arena-panel w-full max-w-md p-6 space-y-4">
            <h2 id="delete-account-title" className="font-display text-lg font-bold uppercase">
              Permanently Delete Account?
            </h2>
            <p className="text-sm" style={{ color: "var(--ink-secondary)" }}>
              This anonymizes your email and handle, deletes your saved video clips and keyframes,
              and signs you out permanently.
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                className="btn-secondary text-sm"
                onClick={() => setDeleteConfirmOpen(false)}
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={deleteBusy}
                onClick={handleDeleteAccount}
                className="btn-danger text-sm uppercase"
              >
                {deleteBusy ? "Deleting..." : "Confirm permanent deletion"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
