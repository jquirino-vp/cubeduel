import type { CubeColor } from "@cubeduel/shared";
import {
  analyzeLighting,
  sampleMedianRgb,
  type LightingDiagnostics,
  type Rect,
  type RgbaFrame,
} from "./color.js";
import {
  classifyStickerRgb,
  type ColorCalibrationProfile,
  type StickerClassification,
} from "./calibration.js";

export interface DetectorOptions {
  // Normalized guide box inside the frame (defaults to centered square).
  guideBox?: Rect;
  // Fraction of min(width, height) used for the square 3x3 guide (0.35..0.85, default 0.58).
  guideScale?: number;
  minConfidence?: number;
}

export interface FaceDetectionResult {
  detectorName: string;
  accepted: boolean;
  rejectReason: string | null;
  cubeBox: Rect;
  stickerBoxes: Rect[];
  stickers: StickerClassification[];
  colors: CubeColor[];
  minConfidence: number;
  meanConfidence: number;
  lighting: LightingDiagnostics;
  frameTimeMs: number;
}

// Pluggable interface so a trained ONNX Runtime Web model can replace OpenCV/grid detection cleanly.
export interface CubeDetector {
  readonly name: string;
  detectFace(
    frame: RgbaFrame,
    calibration: ColorCalibrationProfile,
    options?: DetectorOptions
  ): FaceDetectionResult;
}

// Minimal duck-typed subset of OpenCV.js used when OpenCV WASM is loaded in the browser.
export interface OpenCvLike {
  Mat: new () => OpenCvMat;
  MatVector: new () => OpenCvMatVector;
  Size: new (w: number, h: number) => unknown;
  CV_8UC4: number;
  COLOR_RGBA2GRAY: number;
  ADAPTIVE_THRESH_GAUSSIAN_C: number;
  THRESH_BINARY_INV: number;
  RETR_EXTERNAL: number;
  CHAIN_APPROX_SIMPLE: number;
  matFromImageData(img: { width: number; height: number; data: Uint8ClampedArray }): OpenCvMat;
  cvtColor(src: OpenCvMat, dst: OpenCvMat, code: number): void;
  GaussianBlur(src: OpenCvMat, dst: OpenCvMat, ksize: unknown, sigmaX: number): void;
  adaptiveThreshold(
    src: OpenCvMat,
    dst: OpenCvMat,
    maxValue: number,
    adaptiveMethod: number,
    thresholdType: number,
    blockSize: number,
    C: number
  ): void;
  findContours(
    src: OpenCvMat,
    contours: OpenCvMatVector,
    hierarchy: OpenCvMat,
    mode: number,
    method: number
  ): void;
  contourArea(contour: OpenCvMat): number;
  arcLength(contour: OpenCvMat, closed: boolean): number;
  approxPolyDP(curve: OpenCvMat, approxCurve: OpenCvMat, epsilon: number, closed: boolean): void;
  boundingRect(contour: OpenCvMat): { x: number; y: number; width: number; height: number };
}

interface OpenCvMat {
  rows: number;
  delete(): void;
}

interface OpenCvMatVector {
  size(): number;
  get(i: number): OpenCvMat;
  delete(): void;
}

export function getDefaultGuideBox(width: number, height: number, scale = 0.58): Rect {
  const clamped = Math.max(0.32, Math.min(0.86, scale));
  const side = Math.round(Math.min(width, height) * clamped);
  return {
    x: Math.round((width - side) / 2),
    y: Math.round((height - side) / 2),
    width: side,
    height: side,
  };
}

function tryOpenCvQuadDetection(
  cv: OpenCvLike,
  frame: RgbaFrame,
  fallbackBox: Rect
): Rect {
  const src = cv.matFromImageData(frame);
  const gray = new cv.Mat();
  const blur = new cv.Mat();
  const thresh = new cv.Mat();
  const contours = new cv.MatVector();
  const hierarchy = new cv.Mat();

  try {
    cv.cvtColor(src, gray, cv.COLOR_RGBA2GRAY);
    cv.GaussianBlur(gray, blur, new cv.Size(5, 5), 0);
    cv.adaptiveThreshold(
      blur,
      thresh,
      255,
      cv.ADAPTIVE_THRESH_GAUSSIAN_C,
      cv.THRESH_BINARY_INV,
      11,
      4
    );
    cv.findContours(thresh, contours, hierarchy, cv.RETR_EXTERNAL, cv.CHAIN_APPROX_SIMPLE);

    const frameArea = frame.width * frame.height;
    let bestRect: Rect | null = null;
    let bestScore = 0;

    for (let i = 0; i < contours.size(); i += 1) {
      const cnt = contours.get(i);
      const approx = new cv.Mat();
      try {
        const area = cv.contourArea(cnt);
        if (area < frameArea * 0.08 || area > frameArea * 0.75) continue;
        const peri = cv.arcLength(cnt, true);
        cv.approxPolyDP(cnt, approx, 0.04 * peri, true);
        if (approx.rows !== 4) continue;
        const rect = cv.boundingRect(approx);
        const aspect = rect.width / Math.max(1, rect.height);
        if (aspect < 0.78 || aspect > 1.28) continue;

        const cx = rect.x + rect.width / 2;
        const cy = rect.y + rect.height / 2;
        const dx = Math.abs(cx - frame.width / 2) / frame.width;
        const dy = Math.abs(cy - frame.height / 2) / frame.height;
        const score = area * (1 - dx - dy);
        if (score > bestScore) {
          bestScore = score;
          bestRect = rect;
        }
      } finally {
        approx.delete();
        cnt.delete();
      }
    }

    return bestRect ?? fallbackBox;
  } catch {
    return fallbackBox;
  } finally {
    src.delete();
    gray.delete();
    blur.delete();
    thresh.delete();
    contours.delete();
    hierarchy.delete();
  }
}

export class GridContourCubeDetector implements CubeDetector {
  readonly name: string;
  private cv: OpenCvLike | null = null;

  constructor(cv?: OpenCvLike | null) {
    this.cv = cv ?? null;
    this.name = cv ? "opencv-contour-grid" : "fast-lab-grid";
  }

  setOpenCv(cv: OpenCvLike | null): void {
    this.cv = cv;
  }

  detectFace(
    frame: RgbaFrame,
    calibration: ColorCalibrationProfile,
    options?: DetectorOptions
  ): FaceDetectionResult {
    const t0 = performance.now();
    const minConfidence = options?.minConfidence ?? 0.4;
    const guideBox =
      options?.guideBox ?? getDefaultGuideBox(frame.width, frame.height, options?.guideScale ?? 0.58);

    const cubeBox = this.cv
      ? tryOpenCvQuadDetection(this.cv, frame, guideBox)
      : guideBox;

    const lighting = analyzeLighting(frame, cubeBox);

    const cellW = cubeBox.width / 3;
    const cellH = cubeBox.height / 3;
    // Sample central 34% of each cell so bevels and black plastic gaps between stickers are avoided.
    const marginX = cellW * 0.33;
    const marginY = cellH * 0.33;

    const stickerBoxes: Rect[] = [];
    const stickers: StickerClassification[] = [];
    const colors: CubeColor[] = [];

    let minConf = 1;
    let sumConf = 0;

    for (let row = 0; row < 3; row += 1) {
      for (let col = 0; col < 3; col += 1) {
        const box: Rect = {
          x: cubeBox.x + col * cellW + marginX,
          y: cubeBox.y + row * cellH + marginY,
          width: Math.max(2, cellW - marginX * 2),
          height: Math.max(2, cellH - marginY * 2),
        };
        const rgb = sampleMedianRgb(frame, box);
        const classified = classifyStickerRgb(rgb, calibration);
        stickerBoxes.push(box);
        stickers.push(classified);
        colors.push(classified.color);
        minConf = Math.min(minConf, classified.confidence);
        sumConf += classified.confidence;
      }
    }

    const meanConfidence = sumConf / 9;
    const accepted = minConf >= minConfidence;
    const rejectReason = accepted
      ? null
      : `Low sticker confidence (${Math.round(minConf * 100)}% < ${Math.round(minConfidence * 100)}%). Hold cube steady inside the 3x3 guide.`;

    return {
      detectorName: this.cv ? "opencv-contour-grid" : this.name,
      accepted,
      rejectReason,
      cubeBox,
      stickerBoxes,
      stickers,
      colors,
      minConfidence: minConf,
      meanConfidence,
      lighting,
      frameTimeMs: performance.now() - t0,
    };
  }
}
