import { useCallback, useEffect, useState } from "react";
import type { ReportStatus, SolvePenalty, VerificationState } from "@cubeduel/shared";
import { apiRequest, getApiUrl } from "../../api/client";
import { formatSolveOutcome } from "../../components/formatTime";

interface AdminReportItem {
  id: string;
  matchId: string;
  reason: string;
  status: ReportStatus;
  resolution: string | null;
  maxRiskScore: number;
  riskTier: "LOW" | "MEDIUM" | "HIGH";
  createdAt: string;
  reporter: { id: string; username: string } | null;
  match: {
    id: string;
    ranked: boolean;
    dualCamVerified: boolean;
    state: string;
    scramble: string;
    winnerId: string | null;
    eloDeltaA: number | null;
    eloDeltaB: number | null;
    eloApplied: boolean;
    playerA: { id: string; username: string; elo: number; status: string } | null;
    playerB: { id: string; username: string; elo: number; status: string } | null;
  } | null;
  solves: Array<{
    id: string;
    userId: string;
    timeMs: number | null;
    penalty: SolvePenalty;
    verifiedState: VerificationState;
    riskScore: number;
    verificationMeta: Record<string, unknown>;
  }>;
  clips: Array<{
    id: string;
    userId: string;
    mimeType: string;
    sizeBytes: number;
    expiresAt: string;
    createdAt: string;
    url: string;
  }>;
}

interface AdminAuditLogItem {
  id: string;
  adminUsername: string;
  action: string;
  targetType: string;
  targetId: string;
  details: Record<string, unknown>;
  createdAt: string;
}

export function AdminPage() {
  const [tab, setTab] = useState<"queue" | "audit">("queue");
  const [reports, setReports] = useState<AdminReportItem[]>([]);
  const [auditLogs, setAuditLogs] = useState<AdminAuditLogItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notesById, setNotesById] = useState<Record<string, string>>({});
  const [reverseEloById, setReverseEloById] = useState<Record<string, boolean>>({});
  const [banUserById, setBanUserById] = useState<Record<string, string>>({});
  const [actionStatus, setActionStatus] = useState<string | null>(null);

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [repRes, audRes] = await Promise.all([
        apiRequest<{ reports: AdminReportItem[] }>("/api/admin/reports"),
        apiRequest<{ logs: AdminAuditLogItem[] }>("/api/admin/audit-logs"),
      ]);
      setReports(repRes.reports);
      setAuditLogs(audRes.logs);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load moderation queue");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  async function resolveReport(reportId: string, decision: "VALID" | "INVALID" | "DISMISSED") {
    const note = (notesById[reportId] ?? "").trim();
    const resolution =
      note.length >= 3 ? note : `Marked ${decision.toLowerCase()} after evidence review`;

    setActionStatus(null);
    try {
      const banUserId = banUserById[reportId] || undefined;
      const res = await apiRequest<{
        eloReversed: boolean;
        eloAppliedNow: boolean;
        bannedUserId: string | null;
      }>(`/api/admin/reports/${reportId}/resolve`, {
        method: "POST",
        body: JSON.stringify({
          decision,
          resolution,
          reverseElo: Boolean(reverseEloById[reportId]),
          banUserId,
        }),
      });

      const details: string[] = [`Report resolved as ${decision}.`];
      if (res.eloReversed) details.push("Elo reversed.");
      if (res.eloAppliedNow) details.push("Held Elo applied.");
      if (res.bannedUserId) details.push("Selected user banned.");
      setActionStatus(details.join(" "));
      await loadAll();
    } catch (err) {
      setActionStatus(err instanceof Error ? err.message : "Resolution failed");
    }
  }

  return (
    <div className="mx-auto max-w-6xl px-4 py-8 sm:px-6 space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl sm:text-3xl font-bold uppercase tracking-tight">
            Moderation Queue
          </h1>
          <p className="text-sm" style={{ color: "var(--ink-secondary)" }}>
            Sorted by anti-cheat risk score descending. Inspect keyframe timelines, presence flags,
            and every audited moderator action.
          </p>
        </div>
        <button type="button" onClick={loadAll} className="btn-secondary text-sm">
          Refresh queue
        </button>
      </div>

      <div
        role="tablist"
        aria-label="Moderation sections"
        className="inline-flex gap-2 p-1 rounded-md"
        style={{ backgroundColor: "var(--bg-subtle)" }}
      >
        <button
          type="button"
          role="tab"
          aria-selected={tab === "queue"}
          onClick={() => setTab("queue")}
          className="min-h-11 px-4 rounded text-sm font-semibold"
          style={{
            backgroundColor: tab === "queue" ? "var(--bg-surface)" : "transparent",
            color: tab === "queue" ? "var(--ink-primary)" : "var(--ink-secondary)",
          }}
        >
          Review queue ({reports.length})
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === "audit"}
          onClick={() => setTab("audit")}
          className="min-h-11 px-4 rounded text-sm font-semibold"
          style={{
            backgroundColor: tab === "audit" ? "var(--bg-surface)" : "transparent",
            color: tab === "audit" ? "var(--ink-primary)" : "var(--ink-secondary)",
          }}
        >
          Admin audit log ({auditLogs.length})
        </button>
      </div>

      {actionStatus && (
        <div
          role="status"
          aria-live="polite"
          className="rounded-md px-4 py-3 text-sm font-semibold"
          style={{ backgroundColor: "var(--ready-surface)", color: "var(--ready)" }}
        >
          {actionStatus}
        </div>
      )}

      {loading && (
        <p role="status" aria-live="polite" className="text-base font-medium">
          Loading moderation reports and audit logs...
        </p>
      )}

      {!loading && error && (
        <div
          role="alert"
          className="rounded-md p-4 text-sm font-medium space-y-3"
          style={{ backgroundColor: "var(--danger-surface)", color: "var(--danger)" }}
        >
          <p>{error}</p>
          <button type="button" onClick={loadAll} className="btn-secondary text-sm">
            Retry
          </button>
        </div>
      )}

      {!loading && !error && tab === "queue" && reports.length === 0 && (
        <div className="surface-card rounded-lg p-6">
          <p className="text-sm" style={{ color: "var(--ink-secondary)" }}>
            No open or historical reports yet. Flagged solves and user reports will appear here.
          </p>
        </div>
      )}

      {!loading && !error && tab === "queue" && (
        <div className="space-y-6">
          {reports.map((report) => {
            const players = [report.match?.playerA, report.match?.playerB].filter(
              (p): p is NonNullable<typeof p> => Boolean(p)
            );

            return (
              <article key={report.id} className="surface-card rounded-lg p-5 sm:p-6 space-y-4">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <div>
                    <h2 className="text-lg font-bold">
                      Match {report.matchId}{" "}
                      {report.match?.playerA && report.match?.playerB
                        ? `(${report.match.playerA.username} vs ${report.match.playerB.username})`
                        : ""}
                    </h2>
                    <p className="text-xs" style={{ color: "var(--ink-secondary)" }}>
                      Reported by {report.reporter?.username ?? "System"} on{" "}
                      {new Date(report.createdAt).toLocaleString()}
                      {report.match ? ` | ${report.match.ranked ? "Ranked" : "Unranked"}` : ""}
                      {report.match?.dualCamVerified ? " | Dual-Cam Verified" : ""}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <span
                      className="font-timer text-xs font-bold px-2.5 py-1 rounded"
                      style={{
                        backgroundColor:
                          report.riskTier === "HIGH"
                            ? "var(--danger-surface)"
                            : report.riskTier === "MEDIUM"
                              ? "var(--bg-subtle)"
                              : "var(--ready-surface)",
                        color:
                          report.riskTier === "HIGH"
                            ? "var(--danger)"
                            : report.riskTier === "MEDIUM"
                              ? "var(--ink-primary)"
                              : "var(--ready)",
                      }}
                    >
                      Risk: {report.maxRiskScore}/100 ({report.riskTier})
                    </span>
                    <span
                      className="font-timer text-xs font-bold px-2.5 py-1 rounded"
                      style={{
                        backgroundColor:
                          report.status === "OPEN" ? "var(--danger-surface)" : "var(--bg-subtle)",
                        color: report.status === "OPEN" ? "var(--danger)" : "var(--ink-primary)",
                      }}
                    >
                      {report.status}
                    </span>
                  </div>
                </div>

                <p className="text-sm font-medium">{report.reason}</p>

                {report.solves.length > 0 && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    {report.solves.map((s) => {
                      const player = players.find((p) => p.id === s.userId);
                      const flags = Array.isArray(s.verificationMeta?.sanityFlags)
                        ? (s.verificationMeta.sanityFlags as string[])
                        : [];
                      const reasons = Array.isArray(s.verificationMeta?.riskReasons)
                        ? (s.verificationMeta.riskReasons as string[])
                        : [];

                      return (
                        <div
                          key={s.id}
                          className="rounded-md p-3 border text-sm space-y-1"
                          style={{
                            backgroundColor: "var(--bg-subtle)",
                            borderColor: "var(--border-subtle)",
                          }}
                        >
                          <div className="flex justify-between">
                            <span className="font-semibold">{player?.username ?? s.userId}</span>
                            <span className="font-timer font-bold">
                              {formatSolveOutcome(s.timeMs, s.penalty)}
                            </span>
                          </div>
                          <div className="font-timer text-xs" style={{ color: "var(--ink-secondary)" }}>
                            State: {s.verifiedState} | Risk: {s.riskScore}/100
                          </div>
                          {flags.length > 0 && (
                            <div className="text-xs font-semibold" style={{ color: "var(--danger)" }}>
                              Flags: {flags.join(", ")}
                            </div>
                          )}
                          {reasons.length > 0 && (
                            <ul className="text-xs space-y-0.5" style={{ color: "var(--ink-secondary)" }}>
                              {reasons.map((r, idx) => (
                                <li key={idx}>{r}</li>
                              ))}
                            </ul>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}

                {report.clips.length > 0 ? (
                  <div className="space-y-4">
                    {report.clips.some((c) => c.mimeType.startsWith("video/")) && (
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                        {report.clips
                          .filter((c) => c.mimeType.startsWith("video/"))
                          .map((clip) => {
                            const owner = players.find((p) => p.id === clip.userId);
                            return (
                              <div key={clip.id} className="space-y-1">
                                <p className="text-xs font-semibold">
                                  Evidence clip: {owner?.username ?? clip.userId} (
                                  {Math.max(1, Math.round(clip.sizeBytes / 1024))} KB)
                                </p>
                                <video
                                  controls
                                  preload="metadata"
                                  width={640}
                                  height={360}
                                  className="aspect-video w-full rounded bg-black"
                                  src={getApiUrl(clip.url)}
                                />
                              </div>
                            );
                          })}
                      </div>
                    )}

                    {report.clips.some((c) => c.mimeType.startsWith("image/")) && (
                      <div className="space-y-2">
                        <p className="text-xs font-semibold">Verification keyframe timeline</p>
                        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-6 gap-2">
                          {report.clips
                            .filter((c) => c.mimeType.startsWith("image/"))
                            .map((kf) => {
                              const owner = players.find((p) => p.id === kf.userId);
                              return (
                                <figure key={kf.id} className="space-y-1">
                                  <img
                                    src={getApiUrl(kf.url)}
                                    alt={`Verification keyframe for ${owner?.username ?? kf.userId}`}
                                    width={160}
                                    height={120}
                                    className="aspect-4/3 w-full rounded object-cover bg-black"
                                  />
                                  <figcaption
                                    className="text-[11px] truncate"
                                    style={{ color: "var(--ink-secondary)" }}
                                  >
                                    {owner?.username ?? kf.userId} (
                                    {new Date(kf.createdAt).toLocaleTimeString()})
                                  </figcaption>
                                </figure>
                              );
                            })}
                        </div>
                      </div>
                    )}
                  </div>
                ) : (
                  <p className="text-xs" style={{ color: "var(--ink-secondary)" }}>
                    No recorded video clips or keyframes attached to this match.
                  </p>
                )}

                <div
                  className="border-t pt-4 space-y-3"
                  style={{ borderColor: "var(--border-subtle)" }}
                >
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    <div>
                      <label
                        htmlFor={`note-${report.id}`}
                        className="block text-xs font-semibold mb-1"
                      >
                        Resolution note
                      </label>
                      <input
                        id={`note-${report.id}`}
                        type="text"
                        value={notesById[report.id] ?? report.resolution ?? ""}
                        onChange={(e) =>
                          setNotesById((prev) => ({ ...prev, [report.id]: e.target.value }))
                        }
                        placeholder="Summarize decision for audit record"
                        className="input-field text-sm"
                      />
                    </div>

                    <div>
                      <label
                        htmlFor={`ban-${report.id}`}
                        className="block text-xs font-semibold mb-1"
                      >
                        Optional ban target
                      </label>
                      <select
                        id={`ban-${report.id}`}
                        value={banUserById[report.id] ?? ""}
                        onChange={(e) =>
                          setBanUserById((prev) => ({ ...prev, [report.id]: e.target.value }))
                        }
                        className="input-field text-sm"
                      >
                        <option value="">Do not ban any player</option>
                        {players.map((p) => (
                          <option key={p.id} value={p.id}>
                            Ban {p.username} (currently {p.status})
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  <label className="inline-flex items-center gap-2 text-sm min-h-11">
                    <input
                      type="checkbox"
                      checked={Boolean(reverseEloById[report.id])}
                      onChange={(e) =>
                        setReverseEloById((prev) => ({ ...prev, [report.id]: e.target.checked }))
                      }
                      className="h-4 w-4"
                    />
                    <span>Reverse applied Elo if marking match invalid</span>
                  </label>

                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => resolveReport(report.id, "VALID")}
                      className="btn-primary text-sm"
                    >
                      Mark match valid
                    </button>
                    <button
                      type="button"
                      onClick={() => resolveReport(report.id, "INVALID")}
                      className="btn-danger text-sm"
                    >
                      Mark match invalid
                    </button>
                    <button
                      type="button"
                      onClick={() => resolveReport(report.id, "DISMISSED")}
                      className="btn-secondary text-sm"
                    >
                      Dismiss report
                    </button>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {!loading && !error && tab === "audit" && (
        <section className="surface-card rounded-lg p-5 space-y-4">
          <h2 className="text-lg font-bold">Persisted admin audit log</h2>
          {auditLogs.length === 0 ? (
            <p className="text-sm" style={{ color: "var(--ink-secondary)" }}>
              No moderation actions logged yet.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm border-collapse">
                <thead>
                  <tr className="border-b" style={{ borderColor: "var(--border-subtle)" }}>
                    <th className="py-2 pr-4 font-semibold">Time</th>
                    <th className="py-2 pr-4 font-semibold">Admin</th>
                    <th className="py-2 pr-4 font-semibold">Action</th>
                    <th className="py-2 pr-4 font-semibold">Target</th>
                    <th className="py-2 font-semibold">Details</th>
                  </tr>
                </thead>
                <tbody>
                  {auditLogs.map((log) => (
                    <tr
                      key={log.id}
                      className="border-b last:border-b-0"
                      style={{ borderColor: "var(--border-subtle)" }}
                    >
                      <td className="py-2.5 pr-4 font-timer text-xs">
                        {new Date(log.createdAt).toLocaleString()}
                      </td>
                      <td className="py-2.5 pr-4 font-semibold">{log.adminUsername}</td>
                      <td className="py-2.5 pr-4 font-timer text-xs font-bold">{log.action}</td>
                      <td className="py-2.5 pr-4 font-timer text-xs">
                        {log.targetType}:{log.targetId}
                      </td>
                      <td className="py-2.5 font-timer text-xs" style={{ color: "var(--ink-secondary)" }}>
                        {JSON.stringify(log.details)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}
    </div>
  );
}
