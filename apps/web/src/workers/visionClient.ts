import {
  GridContourCubeDetector,
  type ColorCalibrationProfile,
  type DetectorOptions,
  type FaceDetectionResult,
} from "@cubeduel/vision";

interface WorkerResponse {
  id: number;
  ok: boolean;
  result?: FaceDetectionResult;
  error?: string;
}

export interface VideoDetectionOutput {
  detection: FaceDetectionResult;
  frameWidth: number;
  frameHeight: number;
}

// Runs sticker detection in a dedicated Web Worker + OffscreenCanvas where supported,
// preserving native camera aspect ratio so the 3x3 guide aligns 1:1 with the video.
export class VisionWorkerClient {
  private worker: Worker | null = null;
  private readonly fallbackDetector = new GridContourCubeDetector();
  private readonly pending = new Map<
    number,
    { resolve: (r: FaceDetectionResult) => void; reject: (e: Error) => void }
  >();
  private nextId = 1;
  private fallbackCanvas: HTMLCanvasElement | null = null;
  private readonly usingWorker: boolean;

  constructor() {
    const canUseWorker =
      typeof Worker !== "undefined" &&
      typeof OffscreenCanvas !== "undefined" &&
      typeof createImageBitmap !== "undefined";

    if (canUseWorker) {
      try {
        this.worker = new Worker(new URL("./visionWorker.ts", import.meta.url), {
          type: "module",
        });
        this.worker.onmessage = (event: MessageEvent<WorkerResponse>) => {
          const msg = event.data;
          const entry = this.pending.get(msg.id);
          if (!entry) return;
          this.pending.delete(msg.id);
          if (msg.ok && msg.result) {
            entry.resolve(msg.result);
          } else {
            entry.reject(new Error(msg.error ?? "Vision worker failed"));
          }
        };
        this.worker.onerror = () => {
          this.worker?.terminate();
          this.worker = null;
        };
      } catch {
        this.worker = null;
      }
    }

    this.usingWorker = this.worker !== null;
  }

  get mode(): "worker-offscreen" | "main-thread" {
    return this.worker ? "worker-offscreen" : "main-thread";
  }

  async detectFromVideo(
    video: HTMLVideoElement,
    calibration: ColorCalibrationProfile,
    options?: DetectorOptions,
    targetWidth = 320
  ): Promise<VideoDetectionOutput> {
    const srcW = video.videoWidth || 640;
    const srcH = video.videoHeight || 360;
    const frameWidth = targetWidth;
    const frameHeight = Math.max(120, Math.round((targetWidth * srcH) / srcW));

    if (this.worker && this.usingWorker) {
      const bitmap = await createImageBitmap(video, {
        resizeWidth: frameWidth,
        resizeHeight: frameHeight,
      });
      const id = this.nextId++;
      const detection = await new Promise<FaceDetectionResult>((resolve, reject) => {
        this.pending.set(id, { resolve, reject });
        this.worker!.postMessage(
          {
            id,
            type: "detect_bitmap",
            bitmap,
            width: frameWidth,
            height: frameHeight,
            calibration,
            options,
          },
          [bitmap]
        );
      });
      return { detection, frameWidth, frameHeight };
    }

    if (!this.fallbackCanvas) {
      this.fallbackCanvas = document.createElement("canvas");
    }
    this.fallbackCanvas.width = frameWidth;
    this.fallbackCanvas.height = frameHeight;
    const ctx = this.fallbackCanvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) {
      throw new Error("Could not acquire 2D canvas context");
    }
    ctx.drawImage(video, 0, 0, frameWidth, frameHeight);
    const img = ctx.getImageData(0, 0, frameWidth, frameHeight);
    const detection = this.fallbackDetector.detectFace(
      { width: frameWidth, height: frameHeight, data: img.data },
      calibration,
      options
    );
    return { detection, frameWidth, frameHeight };
  }

  dispose(): void {
    this.worker?.terminate();
    this.worker = null;
    this.pending.clear();
  }
}
