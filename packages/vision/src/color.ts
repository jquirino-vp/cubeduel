export interface RgbColor {
  r: number;
  g: number;
  b: number;
}

export interface LabColor {
  L: number;
  a: number;
  b: number;
}

export interface RgbaFrame {
  width: number;
  height: number;
  data: Uint8ClampedArray;
}

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface LightingDiagnostics {
  ok: boolean;
  meanLuminance: number;
  glareRatio: number;
  warmBias: number;
  meanSaturation: number;
  warnings: string[];
}

function linearizeChannel(v: number): number {
  const s = v / 255;
  return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
}

// Converts sRGB (0..255) to CIE L*a*b* under D65 reference illuminant.
export function rgbToLab(rgb: RgbColor): LabColor {
  const rl = linearizeChannel(rgb.r);
  const gl = linearizeChannel(rgb.g);
  const bl = linearizeChannel(rgb.b);

  const x = (rl * 0.4124564 + gl * 0.3575761 + bl * 0.1804375) / 0.95047;
  const y = (rl * 0.2126729 + gl * 0.7151522 + bl * 0.072175) / 1.0;
  const z = (rl * 0.0193339 + gl * 0.119192 + bl * 0.9503041) / 1.08883;

  const f = (t: number) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
  const fx = f(x);
  const fy = f(y);
  const fz = f(z);

  return {
    L: 116 * fy - 16,
    a: 500 * (fx - fy),
    b: 200 * (fy - fz),
  };
}

export function deltaE76(c1: LabColor, c2: LabColor): number {
  const dL = c1.L - c2.L;
  const da = c1.a - c2.a;
  const db = c1.b - c2.b;
  return Math.sqrt(dL * dL + da * da + db * db);
}

// CIEDE2000 perceptual color difference with configurable luminance weight (kL > 1
// makes classification more resilient to webcam auto-exposure and shadows).
export function deltaE2000(lab1: LabColor, lab2: LabColor, kL = 1): number {
  const deg2rad = Math.PI / 180;
  const rad2deg = 180 / Math.PI;

  const avgL = (lab1.L + lab2.L) / 2;
  const C1 = Math.sqrt(lab1.a * lab1.a + lab1.b * lab1.b);
  const C2 = Math.sqrt(lab2.a * lab2.a + lab2.b * lab2.b);
  const avgC = (C1 + C2) / 2;

  const avgC7 = Math.pow(avgC, 7);
  const G = 0.5 * (1 - Math.sqrt(avgC7 / (avgC7 + Math.pow(25, 7))));
  const a1p = lab1.a * (1 + G);
  const a2p = lab2.a * (1 + G);

  const C1p = Math.sqrt(a1p * a1p + lab1.b * lab1.b);
  const C2p = Math.sqrt(a2p * a2p + lab2.b * lab2.b);
  const avgCp = (C1p + C2p) / 2;

  const h1p = C1p === 0 ? 0 : (Math.atan2(lab1.b, a1p) * rad2deg + 360) % 360;
  const h2p = C2p === 0 ? 0 : (Math.atan2(lab2.b, a2p) * rad2deg + 360) % 360;

  let dhp = 0;
  if (C1p * C2p !== 0) {
    const diff = h2p - h1p;
    if (Math.abs(diff) <= 180) dhp = diff;
    else if (diff > 180) dhp = diff - 360;
    else dhp = diff + 360;
  }

  const dLp = lab2.L - lab1.L;
  const dCp = C2p - C1p;
  const dHp = 2 * Math.sqrt(C1p * C2p) * Math.sin((dhp / 2) * deg2rad);

  let avgHp = h1p + h2p;
  if (C1p * C2p === 0) {
    avgHp = h1p + h2p;
  } else if (Math.abs(h1p - h2p) <= 180) {
    avgHp = (h1p + h2p) / 2;
  } else if (h1p + h2p < 360) {
    avgHp = (h1p + h2p + 360) / 2;
  } else {
    avgHp = (h1p + h2p - 360) / 2;
  }

  const T =
    1 -
    0.17 * Math.cos((avgHp - 30) * deg2rad) +
    0.24 * Math.cos(2 * avgHp * deg2rad) +
    0.32 * Math.cos((3 * avgHp + 6) * deg2rad) -
    0.2 * Math.cos((4 * avgHp - 63) * deg2rad);

  const avgLMinus50Sq = (avgL - 50) * (avgL - 50);
  const SL = 1 + (0.015 * avgLMinus50Sq) / Math.sqrt(20 + avgLMinus50Sq);
  const SC = 1 + 0.045 * avgCp;
  const SH = 1 + 0.015 * avgCp * T;

  const avgCp7 = Math.pow(avgCp, 7);
  const RC = 2 * Math.sqrt(avgCp7 / (avgCp7 + Math.pow(25, 7)));
  const dTheta = 30 * Math.exp(-Math.pow((avgHp - 275) / 25, 2));
  const RT = -Math.sin(2 * dTheta * deg2rad) * RC;

  const termL = dLp / (kL * SL);
  const termC = dCp / SC;
  const termH = dHp / SH;

  return Math.sqrt(termL * termL + termC * termC + termH * termH + RT * termC * termH);
}

// Fast histogram-based median RGB inside a rectangle, ignoring black plastic cube borders.
export function sampleMedianRgb(frame: RgbaFrame, rect: Rect): RgbColor {
  const histRAll = new Uint32Array(256);
  const histGAll = new Uint32Array(256);
  const histBAll = new Uint32Array(256);

  const histRSticker = new Uint32Array(256);
  const histGSticker = new Uint32Array(256);
  const histBSticker = new Uint32Array(256);

  const x0 = Math.max(0, Math.floor(rect.x));
  const y0 = Math.max(0, Math.floor(rect.y));
  const x1 = Math.min(frame.width, Math.ceil(rect.x + rect.width));
  const y1 = Math.min(frame.height, Math.ceil(rect.y + rect.height));

  const area = Math.max(1, (x1 - x0) * (y1 - y0));
  const stride = area > 2500 ? 2 : 1;

  let allCount = 0;
  let stickerCount = 0;

  for (let y = y0; y < y1; y += stride) {
    const rowOffset = y * frame.width * 4;
    for (let x = x0; x < x1; x += stride) {
      const idx = rowOffset + x * 4;
      const r = frame.data[idx]!;
      const g = frame.data[idx + 1]!;
      const b = frame.data[idx + 2]!;
      histRAll[r]! += 1;
      histGAll[g]! += 1;
      histBAll[b]! += 1;
      allCount += 1;

      // Ignore dark plastic gaps/shadows around stickered cube edges when brighter sticker pixels exist.
      const maxC = Math.max(r, g, b);
      if (maxC >= 42) {
        histRSticker[r]! += 1;
        histGSticker[g]! += 1;
        histBSticker[b]! += 1;
        stickerCount += 1;
      }
    }
  }

  if (allCount === 0) {
    return { r: 0, g: 0, b: 0 };
  }

  const useFiltered = stickerCount >= allCount * 0.35;
  const count = useFiltered ? stickerCount : allCount;
  const hR = useFiltered ? histRSticker : histRAll;
  const hG = useFiltered ? histGSticker : histGAll;
  const hB = useFiltered ? histBSticker : histBAll;

  const medianFromHist = (hist: Uint32Array): number => {
    const half = count / 2;
    let acc = 0;
    for (let v = 0; v < 256; v += 1) {
      acc += hist[v]!;
      if (acc >= half) return v;
    }
    return 128;
  };

  return {
    r: medianFromHist(hR),
    g: medianFromHist(hG),
    b: medianFromHist(hB),
  };
}

export function analyzeLighting(frame: RgbaFrame, roi?: Rect): LightingDiagnostics {
  const region: Rect = roi ?? { x: 0, y: 0, width: frame.width, height: frame.height };
  const x0 = Math.max(0, Math.floor(region.x));
  const y0 = Math.max(0, Math.floor(region.y));
  const x1 = Math.min(frame.width, Math.ceil(region.x + region.width));
  const y1 = Math.min(frame.height, Math.ceil(region.y + region.height));

  const stride = Math.max(1, Math.floor(Math.min(x1 - x0, y1 - y0) / 48));
  let count = 0;
  let lumSum = 0;
  let glareCount = 0;
  let rSum = 0;
  let bSum = 0;
  let satSum = 0;

  for (let y = y0; y < y1; y += stride) {
    const rowOffset = y * frame.width * 4;
    for (let x = x0; x < x1; x += stride) {
      const idx = rowOffset + x * 4;
      const r = frame.data[idx]!;
      const g = frame.data[idx + 1]!;
      const b = frame.data[idx + 2]!;
      const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      const maxC = Math.max(r, g, b);
      const minC = Math.min(r, g, b);
      const sat = maxC === 0 ? 0 : (maxC - minC) / maxC;

      lumSum += lum;
      rSum += r;
      bSum += b;
      satSum += sat;
      if (r >= 246 && g >= 246 && b >= 246) {
        glareCount += 1;
      }
      count += 1;
    }
  }

  if (count === 0) {
    return {
      ok: false,
      meanLuminance: 0,
      glareRatio: 0,
      warmBias: 0,
      meanSaturation: 0,
      warnings: ["No camera pixels sampled."],
    };
  }

  const meanLuminance = lumSum / count;
  const glareRatio = glareCount / count;
  const warmBias = (rSum - bSum) / count;
  const meanSaturation = satSum / count;
  const warnings: string[] = [];

  if (meanLuminance < 55) {
    warnings.push("Lighting is too dark. Turn on a front light or face a window.");
  } else if (meanLuminance > 235) {
    warnings.push("Image is overexposed. Reduce direct light on the cube.");
  }
  if (glareRatio > 0.14) {
    warnings.push("Strong specular glare detected. Tilt the cube slightly away from direct lamps.");
  }
  if (warmBias > 48 && meanSaturation > 0.22) {
    warnings.push("Strong warm light cast detected. Red and orange stickers may look similar.");
  }

  return {
    ok: warnings.length === 0,
    meanLuminance,
    glareRatio,
    warmBias,
    meanSaturation,
    warnings,
  };
}
