import { getEloTitle } from "@cubeduel/shared";

interface TitleBadgeProps {
  elo: number;
  gamesPlayed: number;
  unrankedGamesPlayed?: number;
  showFullLabel?: boolean;
}

const FACE_PIP_COLOR: Record<"W" | "G" | "B" | "R" | "O" | "Y", string> = {
  W: "var(--cube-w)",
  G: "var(--cube-g)",
  B: "var(--cube-b)",
  R: "var(--cube-r)",
  O: "var(--cube-o)",
  Y: "var(--cube-y)",
};

export function TitleBadge({
  elo,
  gamesPlayed,
  unrankedGamesPlayed = 0,
  showFullLabel = false,
}: TitleBadgeProps) {
  const title = getEloTitle(elo, gamesPlayed, unrankedGamesPlayed);

  return (
    <span
      title={
        title.unlocked
          ? `${title.label} (${elo} Elo${title.highRank ? ", High-Rank Elo-only queue" : ""})`
          : `${title.label}: ${title.nextTitleLabel}`
      }
      className="font-timer inline-flex items-center gap-1.5 px-2 py-0.5 rounded-sm text-xs font-bold tracking-tight"
      style={{
        backgroundColor: title.highRank ? "var(--accent)" : "var(--bg-subtle)",
        color: title.highRank ? "var(--accent-ink)" : "var(--ink-primary)",
        border: title.highRank ? "1px solid var(--accent)" : "1px solid var(--border-strong)",
      }}
    >
      <span
        aria-hidden="true"
        className="inline-block h-2 w-2 rounded-[1px] shrink-0"
        style={{
          backgroundColor: title.highRank ? "var(--accent-ink)" : FACE_PIP_COLOR[title.cubeFace],
        }}
      />
      <span>{showFullLabel ? `${title.code} ${title.label}` : title.code}</span>
    </span>
  );
}

export function DualCamBadge() {
  return (
    <span
      title="Player has completed dual-camera side-angle verification"
      className="font-timer inline-flex items-center px-2 py-0.5 rounded-sm text-xs font-semibold"
      style={{
        backgroundColor: "var(--ready-surface)",
        color: "var(--ready)",
        border: "1px solid var(--ready)",
      }}
    >
      DUAL-CAM
    </span>
  );
}
