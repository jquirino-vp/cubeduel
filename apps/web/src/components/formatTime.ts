import type { SolvePenalty } from "@cubeduel/shared";

export function formatTimeMs(ms: number): string {
  const clamped = Math.max(0, Math.round(ms));
  const minutes = Math.floor(clamped / 60_000);
  const seconds = Math.floor((clamped % 60_000) / 1000);
  const millis = clamped % 1000;
  const msStr = String(millis).padStart(3, "0");

  if (minutes > 0) {
    return `${minutes}:${String(seconds).padStart(2, "0")}.${msStr}`;
  }
  return `${seconds}.${msStr}`;
}

export function formatSolveOutcome(timeMs: number | null, penalty: SolvePenalty): string {
  if (penalty === "DNF" || timeMs === null) {
    return "DNF";
  }
  if (penalty === "PLUS_TWO") {
    return `${formatTimeMs(timeMs + 2000)} (+2)`;
  }
  return formatTimeMs(timeMs);
}
