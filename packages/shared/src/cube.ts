import { parseScrambleMoves } from "./scramble.js";

export const FACE_ORDER = ["U", "R", "F", "D", "L", "B"] as const;
export type FaceName = (typeof FACE_ORDER)[number];

export const STANDARD_COLORS = ["W", "R", "G", "Y", "O", "B"] as const;
export type CubeColor = (typeof STANDARD_COLORS)[number];

// Standard Western color scheme: U=W, R=R, F=G, D=Y, L=O, B=B.
export const STANDARD_FACE_COLORS: Readonly<Record<FaceName, CubeColor>> = {
  U: "W",
  R: "R",
  F: "G",
  D: "Y",
  L: "O",
  B: "B",
};

export const OPPOSITE_COLOR: Readonly<Record<CubeColor, CubeColor>> = {
  W: "Y",
  Y: "W",
  R: "O",
  O: "R",
  G: "B",
  B: "G",
};

// Right-handed (U, R, F) color triples for a legal standard Western 3x3 cube.
// Generated from U=W, F=G, R=R across all 24 whole-cube rotations.
const VALID_ORIENTATION_TRIPLES = new Set<string>([
  "WRG", "WGO", "WOB", "WBR",
  "YGR", "YOG", "YBO", "YRB",
  "GWR", "GRY", "GYO", "GOW",
  "BWO", "BOY", "BYR", "BRW",
  "RWG", "RGY", "RYB", "RBW",
  "OWB", "OBY", "OYG", "OGW",
]);

export const SOLVED_FACELETS =
  "UUUUUUUUURRRRRRRRRFFFFFFFFFDDDDDDDDDLLLLLLLLLBBBBBBBBB";

export const SOLVED_COLOR_FACELETS =
  "WWWWWWWWWRRRRRRRRRGGGGGGGGGYYYYYYYYYOOOOOOOOOBBBBBBBBB";

// Corner facelet indices in standard URFDLB order (U/D sticker first, then clockwise).
const CORNER_FACELETS: ReadonlyArray<readonly [number, number, number]> = [
  [8, 9, 20],   // URF
  [6, 18, 38],  // UFL
  [0, 36, 47],  // ULB
  [2, 45, 11],  // UBR
  [29, 26, 15], // DFR
  [27, 44, 24], // DLF
  [33, 53, 42], // DBL
  [35, 17, 51], // DRB
];

const CORNER_FACES: ReadonlyArray<readonly [FaceName, FaceName, FaceName]> = [
  ["U", "R", "F"],
  ["U", "F", "L"],
  ["U", "L", "B"],
  ["U", "B", "R"],
  ["D", "F", "R"],
  ["D", "L", "F"],
  ["D", "B", "L"],
  ["D", "R", "B"],
];

// Edge facelet indices in standard URFDLB order.
const EDGE_FACELETS: ReadonlyArray<readonly [number, number]> = [
  [5, 10],  // UR
  [7, 19],  // UF
  [3, 37],  // UL
  [1, 46],  // UB
  [32, 16], // DR
  [28, 25], // DF
  [30, 43], // DL
  [34, 52], // DB
  [23, 12], // FR
  [21, 41], // FL
  [50, 39], // BL
  [48, 14], // BR
];

const EDGE_FACES: ReadonlyArray<readonly [FaceName, FaceName]> = [
  ["U", "R"],
  ["U", "F"],
  ["U", "L"],
  ["U", "B"],
  ["D", "R"],
  ["D", "F"],
  ["D", "L"],
  ["D", "B"],
  ["F", "R"],
  ["F", "L"],
  ["B", "L"],
  ["B", "R"],
];

function faceIndexToName(idx: number): FaceName {
  return FACE_ORDER[Math.floor(idx / 9)]!;
}

function rotateFaceCW(arr: string[], offset: number): void {
  const copy = arr.slice(offset, offset + 9);
  arr[offset + 0] = copy[6]!;
  arr[offset + 1] = copy[3]!;
  arr[offset + 2] = copy[0]!;
  arr[offset + 3] = copy[7]!;
  arr[offset + 4] = copy[4]!;
  arr[offset + 5] = copy[1]!;
  arr[offset + 6] = copy[8]!;
  arr[offset + 7] = copy[5]!;
  arr[offset + 8] = copy[2]!;
}

function rotateFaceCCW(arr: string[], offset: number): void {
  rotateFaceCW(arr, offset);
  rotateFaceCW(arr, offset);
  rotateFaceCW(arr, offset);
}

function rotateFace180(arr: string[], offset: number): void {
  rotateFaceCW(arr, offset);
  rotateFaceCW(arr, offset);
}

function cycle4(arr: string[], a: number, b: number, c: number, d: number): void {
  const temp = arr[d]!;
  arr[d] = arr[c]!;
  arr[c] = arr[b]!;
  arr[b] = arr[a]!;
  arr[a] = temp;
}

function applyQuarterTurnCW(arr: string[], face: FaceName): void {
  switch (face) {
    case "U":
      rotateFaceCW(arr, 0);
      // F top -> L top -> B top -> R top -> F top
      cycle4(arr, 18, 36, 45, 9);
      cycle4(arr, 19, 37, 46, 10);
      cycle4(arr, 20, 38, 47, 11);
      break;
    case "D":
      rotateFaceCW(arr, 27);
      // F bottom -> R bottom -> B bottom -> L bottom -> F bottom
      cycle4(arr, 24, 15, 51, 42);
      cycle4(arr, 25, 16, 52, 43);
      cycle4(arr, 26, 17, 53, 44);
      break;
    case "R":
      rotateFaceCW(arr, 9);
      // F right -> U right -> B left (reversed) -> D right -> F right
      cycle4(arr, 20, 2, 51, 29);
      cycle4(arr, 23, 5, 48, 32);
      cycle4(arr, 26, 8, 45, 35);
      break;
    case "L":
      rotateFaceCW(arr, 36);
      // U left -> F left -> D left -> B right (reversed) -> U left
      cycle4(arr, 0, 18, 27, 53);
      cycle4(arr, 3, 21, 30, 50);
      cycle4(arr, 6, 24, 33, 47);
      break;
    case "F":
      rotateFaceCW(arr, 18);
      // U bottom -> R left -> D top (reversed) -> L right (reversed) -> U bottom
      cycle4(arr, 6, 9, 29, 44);
      cycle4(arr, 7, 12, 28, 41);
      cycle4(arr, 8, 15, 27, 38);
      break;
    case "B":
      rotateFaceCW(arr, 45);
      // U top -> L left (reversed) -> D bottom (reversed) -> R right -> U top
      cycle4(arr, 2, 36, 33, 17);
      cycle4(arr, 1, 39, 34, 14);
      cycle4(arr, 0, 42, 35, 11);
      break;
  }
}

export function applyMoveToFacelets(facelets: string, move: string): string {
  if (facelets.length !== 54) {
    throw new Error(`Expected 54 facelets, got ${facelets.length}`);
  }
  const face = move[0] as FaceName;
  if (!FACE_ORDER.includes(face)) {
    throw new Error(`Unsupported move: ${move}`);
  }
  const mod = move.slice(1);
  const turns = mod === "" ? 1 : mod === "2" ? 2 : mod === "'" ? 3 : 0;
  if (turns === 0) {
    throw new Error(`Unsupported move modifier: ${move}`);
  }
  const arr = facelets.split("");
  for (let i = 0; i < turns; i += 1) {
    applyQuarterTurnCW(arr, face);
  }
  return arr.join("");
}

export function applyScrambleToFacelets(
  scramble: string,
  baseFacelets = SOLVED_FACELETS
): string {
  let state = baseFacelets;
  for (const move of parseScrambleMoves(scramble)) {
    state = applyMoveToFacelets(state, move);
  }
  return state;
}

// Whole-cube rotations (x: along R, y: along U, z: along F).
function rotateWholeCubeY(facelets: string): string {
  const src = facelets.split("");
  const out = new Array<string>(54);
  const copyFace = (fromIdx: number, toIdx: number) => {
    for (let i = 0; i < 9; i += 1) out[toIdx + i] = src[fromIdx + i]!;
  };
  // y (CW looking from U): F->L, L->B, B->R, R->F; U CW, D CCW
  copyFace(0, 0);
  copyFace(27, 27);
  copyFace(18, 36);
  copyFace(36, 45);
  copyFace(45, 9);
  copyFace(9, 18);
  rotateFaceCW(out, 0);
  rotateFaceCCW(out, 27);
  return out.join("");
}

function rotateWholeCubeX(facelets: string): string {
  const src = facelets.split("");
  const out = new Array<string>(54);
  const copyFace = (fromIdx: number, toIdx: number) => {
    for (let i = 0; i < 9; i += 1) out[toIdx + i] = src[fromIdx + i]!;
  };
  // x (CW looking from R): F->U, U->B (180), B->D (180), D->F; R CW, L CCW
  copyFace(9, 9);
  copyFace(36, 36);
  copyFace(18, 0);
  copyFace(0, 45);
  copyFace(45, 27);
  copyFace(27, 18);
  rotateFaceCW(out, 9);
  rotateFaceCCW(out, 36);
  rotateFace180(out, 45);
  rotateFace180(out, 27);
  return out.join("");
}

function rotateWholeCubeZ(facelets: string): string {
  const src = facelets.split("");
  const out = new Array<string>(54);
  const copyFace = (fromIdx: number, toIdx: number) => {
    for (let i = 0; i < 9; i += 1) out[toIdx + i] = src[fromIdx + i]!;
  };
  // z (CW looking from F): U->R (CW), R->D (CW), D->L (CW), L->U (CW); F CW, B CCW
  copyFace(18, 18);
  copyFace(45, 45);
  copyFace(0, 9);
  copyFace(9, 27);
  copyFace(27, 36);
  copyFace(36, 0);
  rotateFaceCW(out, 18);
  rotateFaceCCW(out, 45);
  rotateFaceCW(out, 9);
  rotateFaceCW(out, 27);
  rotateFaceCW(out, 36);
  rotateFaceCW(out, 0);
  return out.join("");
}

// Re-label a 54-char facelet string so each face's center defines its canonical U/R/F/D/L/B label.
export function canonicalizeFaceletLabels(facelets: string): string | null {
  if (facelets.length !== 54) return null;
  const centerToFace = new Map<string, FaceName>();
  for (let i = 0; i < 6; i += 1) {
    const center = facelets[i * 9 + 4]!;
    if (centerToFace.has(center)) return null;
    centerToFace.set(center, FACE_ORDER[i]!);
  }
  let out = "";
  for (let i = 0; i < 54; i += 1) {
    const mapped = centerToFace.get(facelets[i]!);
    if (!mapped) return null;
    out += mapped;
  }
  return out;
}

// Generates all 24 whole-cube rotations of a 54-sticker state (with canonical U/R/F/D/L/B labels).
export function getAll24Orientations(facelets: string): string[] {
  const base = canonicalizeFaceletLabels(facelets);
  if (!base) return [];

  // Put each of the 6 faces on U, then spin 4 times around Y.
  const upBases: string[] = [
    base,
    rotateWholeCubeX(base),
    rotateWholeCubeX(rotateWholeCubeX(base)),
    rotateWholeCubeX(rotateWholeCubeX(rotateWholeCubeX(base))),
    rotateWholeCubeZ(base),
    rotateWholeCubeZ(rotateWholeCubeZ(rotateWholeCubeZ(base))),
  ];

  const orientations: string[] = [];
  for (const ub of upBases) {
    let cur = ub;
    for (let r = 0; r < 4; r += 1) {
      const canonical = canonicalizeFaceletLabels(cur);
      if (canonical) orientations.push(canonical);
      cur = rotateWholeCubeY(cur);
    }
  }

  return orientations;
}

export function isLegalStandardColorScheme(
  centers: Readonly<Record<FaceName, CubeColor>>
): boolean {
  const unique = new Set(Object.values(centers));
  if (unique.size !== 6) return false;
  if (OPPOSITE_COLOR[centers.U] !== centers.D) return false;
  if (OPPOSITE_COLOR[centers.R] !== centers.L) return false;
  if (OPPOSITE_COLOR[centers.F] !== centers.B) return false;
  return VALID_ORIENTATION_TRIPLES.has(`${centers.U}${centers.R}${centers.F}`);
}

export interface CubeValidationResult {
  valid: boolean;
  canonicalFacelets: string | null;
  errors: string[];
  suspectFaces: FaceName[];
}

function permutationParity(perm: number[]): number {
  let swaps = 0;
  const visited = new Array<boolean>(perm.length).fill(false);
  for (let i = 0; i < perm.length; i += 1) {
    if (visited[i]) continue;
    let cycleLen = 0;
    let cur = i;
    while (!visited[cur]) {
      visited[cur] = true;
      cur = perm[cur]!;
      cycleLen += 1;
    }
    if (cycleLen > 1) swaps += cycleLen - 1;
  }
  return swaps % 2;
}

export function validateCubeFacelets(facelets: string): CubeValidationResult {
  const errors: string[] = [];
  const suspect = new Set<FaceName>();

  if (facelets.length !== 54) {
    return {
      valid: false,
      canonicalFacelets: null,
      errors: [`Expected 54 stickers, got ${facelets.length}.`],
      suspectFaces: [...FACE_ORDER],
    };
  }

  // Check 6 unique center colors
  const centerChars = FACE_ORDER.map((_, idx) => facelets[idx * 9 + 4]!);
  const uniqueCenters = new Set(centerChars);
  if (uniqueCenters.size !== 6) {
    errors.push("Duplicate center colors detected. Rescan faces with matching centers.");
    for (let i = 0; i < 6; i += 1) {
      if (centerChars.filter((c) => c === centerChars[i]).length > 1) {
        suspect.add(FACE_ORDER[i]!);
      }
    }
    return {
      valid: false,
      canonicalFacelets: null,
      errors,
      suspectFaces: [...suspect],
    };
  }

  // If color symbols are standard W/R/G/Y/O/B, verify standard opposite-pair chirality too.
  const allStandardColors = centerChars.every((c) =>
    (STANDARD_COLORS as readonly string[]).includes(c)
  );
  if (allStandardColors) {
    const centerMap = {
      U: centerChars[0] as CubeColor,
      R: centerChars[1] as CubeColor,
      F: centerChars[2] as CubeColor,
      D: centerChars[3] as CubeColor,
      L: centerChars[4] as CubeColor,
      B: centerChars[5] as CubeColor,
    };
    if (!isLegalStandardColorScheme(centerMap)) {
      errors.push(
        "Center colors do not form a legal standard Western color scheme (W/Y, R/O, G/B opposites)."
      );
      return {
        valid: false,
        canonicalFacelets: null,
        errors,
        suspectFaces: [...FACE_ORDER],
      };
    }
  }

  // Verify every sticker belongs to one of the 6 centers and each appears exactly 9 times.
  const counts = new Map<string, number>();
  for (const c of centerChars) counts.set(c, 0);
  for (let i = 0; i < 54; i += 1) {
    const ch = facelets[i]!;
    if (!counts.has(ch)) {
      errors.push(`Unknown sticker symbol "${ch}" on face ${faceIndexToName(i)}.`);
      suspect.add(faceIndexToName(i));
    } else {
      counts.set(ch, (counts.get(ch) ?? 0) + 1);
    }
  }

  for (const [color, count] of counts.entries()) {
    if (count !== 9) {
      errors.push(`Color "${color}" appears ${count} times (expected 9).`);
      // Flag faces containing excess or center of deficient color
      for (let f = 0; f < 6; f += 1) {
        const faceSlice = facelets.slice(f * 9, f * 9 + 9);
        if ((count > 9 && faceSlice.includes(color)) || faceSlice[4] === color) {
          suspect.add(FACE_ORDER[f]!);
        }
      }
    }
  }

  if (errors.length > 0) {
    return {
      valid: false,
      canonicalFacelets: null,
      errors,
      suspectFaces: [...suspect],
    };
  }

  const canonical = canonicalizeFaceletLabels(facelets)!;

  // Validate corners (identity, twist sum === 0 mod 3, permutation).
  const cornerPerm: number[] = [];
  let cornerOriSum = 0;
  const seenCorners = new Set<number>();

  for (let pos = 0; pos < 8; pos += 1) {
    const [i0, i1, i2] = CORNER_FACELETS[pos]!;
    const stickers = [canonical[i0]!, canonical[i1]!, canonical[i2]!] as [
      FaceName,
      FaceName,
      FaceName,
    ];
    let ori = -1;
    for (let o = 0; o < 3; o += 1) {
      if (stickers[o] === "U" || stickers[o] === "D") {
        ori = o;
        break;
      }
    }
    if (ori === -1) {
      errors.push(`Corner at ${CORNER_FACES[pos]!.join("")} is missing a U/D sticker.`);
      suspect.add(faceIndexToName(i0));
      suspect.add(faceIndexToName(i1));
      suspect.add(faceIndexToName(i2));
      continue;
    }

    const col1 = stickers[(ori + 1) % 3]!;
    const col2 = stickers[(ori + 2) % 3]!;
    let matchedId = -1;
    for (let cid = 0; cid < 8; cid += 1) {
      const target = CORNER_FACES[cid]!;
      if (stickers[ori] === target[0] && col1 === target[1] && col2 === target[2]) {
        matchedId = cid;
        break;
      }
    }

    if (matchedId === -1 || seenCorners.has(matchedId)) {
      errors.push(`Invalid or duplicate corner at ${CORNER_FACES[pos]!.join("")}.`);
      suspect.add(faceIndexToName(i0));
      suspect.add(faceIndexToName(i1));
      suspect.add(faceIndexToName(i2));
      continue;
    }

    seenCorners.add(matchedId);
    cornerPerm.push(matchedId);
    cornerOriSum += ori;
  }

  // Validate edges (identity, flip sum === 0 mod 2, permutation).
  const edgePerm: number[] = [];
  let edgeOriSum = 0;
  const seenEdges = new Set<number>();

  for (let pos = 0; pos < 12; pos += 1) {
    const [i0, i1] = EDGE_FACELETS[pos]!;
    const s0 = canonical[i0] as FaceName;
    const s1 = canonical[i1] as FaceName;
    let matchedId = -1;
    let flip = 0;

    for (let eid = 0; eid < 12; eid += 1) {
      const target = EDGE_FACES[eid]!;
      if (s0 === target[0] && s1 === target[1]) {
        matchedId = eid;
        flip = 0;
        break;
      }
      if (s0 === target[1] && s1 === target[0]) {
        matchedId = eid;
        flip = 1;
        break;
      }
    }

    if (matchedId === -1 || seenEdges.has(matchedId)) {
      errors.push(`Invalid or duplicate edge at ${EDGE_FACES[pos]!.join("")}.`);
      suspect.add(faceIndexToName(i0));
      suspect.add(faceIndexToName(i1));
      continue;
    }

    seenEdges.add(matchedId);
    edgePerm.push(matchedId);
    edgeOriSum += flip;
  }

  if (errors.length > 0) {
    return {
      valid: false,
      canonicalFacelets: null,
      errors,
      suspectFaces: [...suspect],
    };
  }

  if (cornerOriSum % 3 !== 0) {
    errors.push("Corner orientation parity error (impossible twisted corner).");
    FACE_ORDER.forEach((f) => suspect.add(f));
  }

  if (edgeOriSum % 2 !== 0) {
    errors.push("Edge orientation parity error (impossible flipped edge).");
    FACE_ORDER.forEach((f) => suspect.add(f));
  }

  if (permutationParity(cornerPerm) !== permutationParity(edgePerm)) {
    errors.push("Permutation parity error (single swapped pair detected; impossible 3x3 state).");
    FACE_ORDER.forEach((f) => suspect.add(f));
  }

  return {
    valid: errors.length === 0,
    canonicalFacelets: errors.length === 0 ? canonical : null,
    errors,
    suspectFaces: [...suspect],
  };
}

export function isSolvedFacelets(facelets: string): boolean {
  const check = validateCubeFacelets(facelets);
  if (!check.valid || !check.canonicalFacelets) return false;
  return check.canonicalFacelets === SOLVED_FACELETS;
}

export function matchesCubeStateInAnyOrientation(
  scannedFacelets: string,
  expectedFacelets: string
): boolean {
  const scanned = validateCubeFacelets(scannedFacelets);
  const expected = validateCubeFacelets(expectedFacelets);
  if (!scanned.valid || !scanned.canonicalFacelets) return false;
  if (!expected.valid || !expected.canonicalFacelets) return false;

  const rotations = getAll24Orientations(expected.canonicalFacelets);
  return rotations.includes(scanned.canonicalFacelets);
}

export function matchesScrambleInAnyOrientation(
  scannedFacelets: string,
  scramble: string
): boolean {
  const expected = applyScrambleToFacelets(scramble, SOLVED_FACELETS);
  return matchesCubeStateInAnyOrientation(scannedFacelets, expected);
}
