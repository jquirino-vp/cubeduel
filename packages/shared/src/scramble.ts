const WCA_333_MOVE_RE = /^[URFDLB](?:2|')?$/;

const FACES = ["U", "R", "F", "D", "L", "B"] as const;
const AXIS: Record<(typeof FACES)[number], number> = {
  U: 0,
  D: 0,
  R: 1,
  L: 1,
  F: 2,
  B: 2,
};
const MODIFIERS = ["", "'", "2"] as const;

function randomIndex(max: number): number {
  const buf = new Uint32Array(1);
  globalThis.crypto.getRandomValues(buf);
  return buf[0]! % max;
}

export function parseScrambleMoves(scramble: string): string[] {
  return scramble
    .trim()
    .split(/\s+/)
    .filter((token) => token.length > 0);
}

export function isValidWca333Scramble(scramble: string): boolean {
  const moves = parseScrambleMoves(scramble);
  if (moves.length < 15 || moves.length > 30) {
    return false;
  }

  let prevFace: string | null = null;
  let prevPrevFace: string | null = null;

  for (const move of moves) {
    if (!WCA_333_MOVE_RE.test(move)) {
      return false;
    }
    const face = move[0] as (typeof FACES)[number];
    if (face === prevFace) {
      return false;
    }
    if (
      prevFace !== null &&
      prevPrevFace !== null &&
      face === prevPrevFace &&
      AXIS[face] === AXIS[prevFace as (typeof FACES)[number]]
    ) {
      return false;
    }
    prevPrevFace = prevFace;
    prevFace = face;
  }

  return true;
}

export function generateFallback333Scramble(length = 20): string {
  const moves: string[] = [];
  let prevFace: (typeof FACES)[number] | null = null;
  let prevPrevFace: (typeof FACES)[number] | null = null;

  while (moves.length < length) {
    const face = FACES[randomIndex(FACES.length)]!;
    if (face === prevFace) {
      continue;
    }
    if (
      prevFace !== null &&
      prevPrevFace !== null &&
      face === prevPrevFace &&
      AXIS[face] === AXIS[prevFace]
    ) {
      continue;
    }
    const mod = MODIFIERS[randomIndex(MODIFIERS.length)]!;
    moves.push(`${face}${mod}`);
    prevPrevFace = prevFace;
    prevFace = face;
  }

  return moves.join(" ");
}

export async function verifyScrambleWithCubingJs(scramble: string): Promise<boolean> {
  if (!isValidWca333Scramble(scramble)) return false;
  const { cube3x3x3 } = await import("cubing/puzzles");
  const kpuzzle = await cube3x3x3.kpuzzle();
  const scrambled = kpuzzle.defaultPattern().applyAlg(scramble);
  return !scrambled.experimentalIsSolved({
    ignorePuzzleOrientation: true,
    ignoreCenterOrientation: true,
  });
}

// Uses cubing/scramble random-state WCA generator where supported; falls back
// to a cryptographically random 20-move non-redundant scramble verified via
// cubing/puzzles on runtimes where cubing's twsearch worker stalls (Windows Node).
export async function generateWca333Scramble(): Promise<string> {
  const isWindowsNode =
    typeof process !== "undefined" && process.platform === "win32";

  if (!isWindowsNode) {
    try {
      const { randomScrambleForEvent } = await import("cubing/scramble");
      const alg = await Promise.race([
        randomScrambleForEvent("333"),
        new Promise<never>((_, reject) =>
          setTimeout(() => reject(new Error("cubing/scramble timeout")), 1500)
        ),
      ]);
      const text = alg.toString().trim();
      if (isValidWca333Scramble(text)) {
        return text;
      }
    } catch {
      // Fallback below guarantees deterministic non-blocking issuance.
    }
  }

  for (let attempt = 0; attempt < 5; attempt += 1) {
    const candidate = generateFallback333Scramble(20);
    if (await verifyScrambleWithCubingJs(candidate)) {
      return candidate;
    }
  }
  return generateFallback333Scramble(20);
}
