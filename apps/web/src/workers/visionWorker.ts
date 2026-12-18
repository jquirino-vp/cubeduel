import {
  GridContourCubeDetector,
  type ColorCalibrationProfile,
  type DetectorOptions,
  type FaceDetectionResult,
} from "@cubeduel/vision";

interface DetectMessage {
  id: number;
  type: "detect_bitmap" | "detect_rgba";
  bitmap?: ImageBitmap;
  rgba?: Uint8ClampedArray;
  width: number;
  height: number;
  calibration: ColorCalibrationProfile;
  options?: DetectorOptions;
}

const detector = new GridContourCubeDetector();
let offscreen: OffscreenCanvas | null = null;
let offscreenCtx: OffscreenCanvasRenderingContext2D | null = null;

function ensureOffscreen(width: number, height: number): OffscreenCanvasRenderingContext2D | null {
  if (typeof OffscreenCanvas === "undefined") return null;
  if (!offscreen || offscreen.width !== width || offscreen.height !== height) {
    offscreen = new OffscreenCanvas(width, height);
    offscreenCtx = offscreen.getContext("2d", { willReadFrequently: true });
  }
  return offscreenCtx;
}

self.onmessage = (event: MessageEvent<DetectMessage>) => {
  const msg = event.data;
  try {
    let data: Uint8ClampedArray;
    if (msg.type === "detect_bitmap" && msg.bitmap) {
      const ctx = ensureOffscreen(msg.width, msg.height);
      if (!ctx) {
        msg.bitmap.close();
        throw new Error("OffscreenCanvas unsupported in this worker");
      }
      ctx.drawImage(msg.bitmap, 0, 0, msg.width, msg.height);
      msg.bitmap.close();
      data = ctx.getImageData(0, 0, msg.width, msg.height).data;
    } else if (msg.rgba) {
      data = msg.rgba;
    } else {
      throw new Error("Missing image payload");
    }

    const result: FaceDetectionResult = detector.detectFace(
      { width: msg.width, height: msg.height, data },
      msg.calibration,
      msg.options
    );
    self.postMessage({ id: msg.id, ok: true, result });
  } catch (err) {
    self.postMessage({
      id: msg.id,
      ok: false,
      error: err instanceof Error ? err.message : "Worker detection failed",
    });
  }
};
