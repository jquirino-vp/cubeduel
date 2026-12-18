export interface EloTitleTier {
  code: string;
  label: string;
  minElo: number;
  highRank: boolean;
  cubeFace: "W" | "G" | "B" | "R" | "O" | "Y";
}

export interface EloTitleInfo {
  code: string;
  label: string;
  minElo: number;
  unlocked: boolean;
  provisional: boolean;
  highRank: boolean;
  cubeFace: "W" | "G" | "B" | "R" | "O" | "Y";
  nextTitleLabel: string | null;
  eloToNext: number | null;
}

export const RANKED_UNLOCK_UNRANKED_GAMES = 10;
export const PROVISIONAL_GAMES_THRESHOLD = RANKED_UNLOCK_UNRANKED_GAMES;
export const HIGH_RANK_ELO_THRESHOLD = 1600;

export const ELO_TITLE_TIERS: ReadonlyArray<EloTitleTier> = [
  { code: "L1", label: "Layer One", minElo: 0, highRank: false, cubeFace: "W" },
  { code: "CRS", label: "Cross Builder", minElo: 1000, highRank: false, cubeFace: "G" },
  { code: "F2L", label: "F2L Runner", minElo: 1200, highRank: false, cubeFace: "B" },
  { code: "OLL", label: "OLL Tactician", minElo: 1400, highRank: false, cubeFace: "R" },
  { code: "PLL", label: "PLL Finisher", minElo: 1600, highRank: true, cubeFace: "O" },
  { code: "LKH", label: "Lookahead", minElo: 1800, highRank: true, cubeFace: "Y" },
  { code: "ZBL", label: "ZBLL Master", minElo: 2000, highRank: true, cubeFace: "O" },
  { code: "G20", label: "God's Number", minElo: 2200, highRank: true, cubeFace: "Y" },
];

export function isRankedUnlocked(unrankedGamesPlayed: number, ratedGamesPlayed = 0): boolean {
  return unrankedGamesPlayed >= RANKED_UNLOCK_UNRANKED_GAMES || ratedGamesPlayed > 0;
}

export function getUnrankedGamesRemaining(
  unrankedGamesPlayed: number,
  ratedGamesPlayed = 0
): number {
  if (isRankedUnlocked(unrankedGamesPlayed, ratedGamesPlayed)) return 0;
  return Math.max(0, RANKED_UNLOCK_UNRANKED_GAMES - unrankedGamesPlayed);
}

export function isHighRankElo(elo: number): boolean {
  return elo >= HIGH_RANK_ELO_THRESHOLD;
}

export function isProvisionalRating(unrankedGamesPlayed: number, ratedGamesPlayed = 0): boolean {
  return !isRankedUnlocked(unrankedGamesPlayed, ratedGamesPlayed);
}

export function getEloTitle(
  elo: number,
  ratedGamesPlayed: number,
  unrankedGamesPlayed = 0
): EloTitleInfo {
  if (!isRankedUnlocked(unrankedGamesPlayed, ratedGamesPlayed)) {
    const remaining = getUnrankedGamesRemaining(unrankedGamesPlayed, ratedGamesPlayed);
    return {
      code: "QLF",
      label: "Qualifier",
      minElo: 0,
      unlocked: false,
      provisional: true,
      highRank: false,
      cubeFace: "W",
      nextTitleLabel: `${remaining} more unranked ${remaining === 1 ? "game" : "games"} to unlock Ranked`,
      eloToNext: null,
    };
  }

  let currentIdx = 0;
  for (let i = 0; i < ELO_TITLE_TIERS.length; i += 1) {
    if (elo >= ELO_TITLE_TIERS[i]!.minElo) {
      currentIdx = i;
    }
  }

  const current = ELO_TITLE_TIERS[currentIdx]!;
  const next = ELO_TITLE_TIERS[currentIdx + 1] ?? null;

  return {
    code: current.code,
    label: current.label,
    minElo: current.minElo,
    unlocked: true,
    provisional: false,
    highRank: current.highRank,
    cubeFace: current.cubeFace,
    nextTitleLabel: next ? `${next.label} (${next.code})` : null,
    eloToNext: next ? Math.max(0, next.minElo - elo) : null,
  };
}
