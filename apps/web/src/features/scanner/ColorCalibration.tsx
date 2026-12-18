import { useEffect, useRef, useState } from "react";
import type { CubeColor } from "@cubeduel/shared";
import {
  DEFAULT_CALIBRATION_PROFILE,
  analyzeLighting,
  createCalibrationProfile,
  sampleMedianRgb,
  validateCalibrationProfile,
  type ColorCalibrationProfile,
  type LightingDiagnostics,
  type RgbColor,
} from "@cubeduel/vision";
import { useVisionStore } from "../../stores/visionStore";

const CALIBRATION_ORDER: ReadonlyArray<{ color: CubeColor; name: string; hint: string }> = [
  { color: "W", name: "White center (Up)", hint: "Fill the center square with the white center sticker." },
  { color: "Y", name: "Yellow center (Down)", hint: "Opposite White. Fill the center square with the yellow center sticker." },
  { color: "G", name: "Green center (Front)", hint: "Fill the center square with the green center sticker." },
  { color: "B", name: "Blue center (Back)", hint: "Opposite Green. Fill the center square with the blue center sticker." },
  { color: "R", name: "Red center (Right)", hint: "Fill the center square with the red center sticker." },
  { color: "O", name: "Orange center (Left)", hint: "Opposite Red. Fill the center square with the orange center sticker." },
];

interface ColorCalibrationProps {
  externalStream?: MediaStream | null;
  onComplete?: (profile: ColorCalibrationProfile) => void;
}

export function ColorCalibration({ externalStream, onComplete }: ColorCalibrationProps) {
  const savedCalibration = useVisionStore((s) => s.calibration);
  const saveCalibration = useVisionStore((s) => s.saveCalibration);
  const resetCalibration = useVisionStore((s) => s.resetCalibration);

  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const overlayRef = useRef<HTMLCanvasElement>(null);
  const ownStreamRef = useRef<MediaStream | null>(null);
  const recentRgbRef = useRef<RgbColor[]>([]);

  const [cameraError, setCameraError] = useState<string | null>(null);
  const [videoDims, setVideoDims] = useState<{ w: number; h: number }>({ w: 16, h: 9 });
  const [stepIdx, setStepIdx] = useState(0);
  const [samples, setSamples] = useState<Partial<Record<CubeColor, RgbColor>>>(() => {
    const initial: Partial<Record<CubeColor, RgbColor>> = {};
    for (const item of CALIBRATION_ORDER) {
      initial[item.color] = savedCalibration.samples[item.color].rgb;
    }
    return initial;
  });
  const [capturedSet, setCapturedSet] = useState<Set<CubeColor>>(() => new Set());
  const [lighting, setLighting] = useState<LightingDiagnostics | null>(null);
  const [liveRgb, setLiveRgb] = useState<RgbColor | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;

    async function setupStream() {
      if (externalStream) {
        if (videoRef.current) videoRef.current.srcObject = externalStream;
        setCameraError(null);
        return;
      }

      if (!navigator.mediaDevices?.getUserMedia) {
        setCameraError("Browser webcam access is unavailable.");
        return;
      }

      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: { width: { ideal: 640 }, height: { ideal: 360 }, frameRate: { ideal: 24 } },
          audio: false,
        });
        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        ownStreamRef.current = stream;
        if (videoRef.current) videoRef.current.srcObject = stream;
        setCameraError(null);
      } catch (err) {
        if (!cancelled) {
          setCameraError(err instanceof Error ? err.message : "Camera permission denied");
        }
      }
    }

    void setupStream();

    return () => {
      cancelled = true;
      ownStreamRef.current?.getTracks().forEach((t) => t.stop());
      ownStreamRef.current = null;
    };
  }, [externalStream]);

  useEffect(() => {
    const timer = setInterval(() => {
      const video = videoRef.current;
      const canvas = canvasRef.current;
      const overlay = overlayRef.current;
      if (!video || !canvas || video.readyState < 2 || !video.videoWidth || !video.videoHeight) {
        return;
      }

      const w = 320;
      const h = Math.max(120, Math.round((w * video.videoHeight) / video.videoWidth));
      setVideoDims((prev) => (prev.w === w && prev.h === h ? prev : { w, h }));

      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext("2d", { willReadFrequently: true });
      if (!ctx) return;

      ctx.drawImage(video, 0, 0, w, h);
      const img = ctx.getImageData(0, 0, w, h);

      const boxSide = Math.round(Math.min(w, h) * 0.16);
      const centerBox = {
        x: Math.round((w - boxSide) / 2),
        y: Math.round((h - boxSide) / 2),
        width: boxSide,
        height: boxSide,
      };

      const rgb = sampleMedianRgb({ width: w, height: h, data: img.data }, centerBox);
      recentRgbRef.current.push(rgb);
      if (recentRgbRef.current.length > 5) recentRgbRef.current.shift();

      const avgRgb: RgbColor = {
        r: Math.round(
          recentRgbRef.current.reduce((s, c) => s + c.r, 0) / recentRgbRef.current.length
        ),
        g: Math.round(
          recentRgbRef.current.reduce((s, c) => s + c.g, 0) / recentRgbRef.current.length
        ),
        b: Math.round(
          recentRgbRef.current.reduce((s, c) => s + c.b, 0) / recentRgbRef.current.length
        ),
      };

      setLiveRgb(avgRgb);
      setLighting(analyzeLighting({ width: w, height: h, data: img.data }));

      // Draw exact 1:1 square reticle on overlay matching sampled coordinates.
      if (overlay) {
        overlay.width = w;
        overlay.height = h;
        const octx = overlay.getContext("2d");
        if (octx) {
          octx.clearRect(0, 0, w, h);
          octx.strokeStyle = "#FFFFFF";
          octx.lineWidth = 2;
          octx.strokeRect(centerBox.x, centerBox.y, centerBox.width, centerBox.height);
          octx.strokeStyle = "#161513";
          octx.lineWidth = 1;
          octx.strokeRect(
            centerBox.x - 1,
            centerBox.y - 1,
            centerBox.width + 2,
            centerBox.height + 2
          );
        }
      }
    }, 150);

    return () => clearInterval(timer);
  }, []);

  const currentStep = CALIBRATION_ORDER[stepIdx]!;

  function handleCaptureCurrent() {
    if (!liveRgb) {
      setStatusMessage("Waiting for webcam frame before sampling.");
      return;
    }
    const nextSamples = { ...samples, [currentStep.color]: liveRgb };
    const nextCaptured = new Set(capturedSet);
    nextCaptured.add(currentStep.color);
    setSamples(nextSamples);
    setCapturedSet(nextCaptured);
    setStatusMessage(`Captured ${currentStep.name} (5-frame average).`);

    if (stepIdx < CALIBRATION_ORDER.length - 1) {
      setStepIdx(stepIdx + 1);
    }
  }

  const candidateProfile = createCalibrationProfile({
    W: samples.W ?? DEFAULT_CALIBRATION_PROFILE.samples.W.rgb,
    Y: samples.Y ?? DEFAULT_CALIBRATION_PROFILE.samples.Y.rgb,
    R: samples.R ?? DEFAULT_CALIBRATION_PROFILE.samples.R.rgb,
    O: samples.O ?? DEFAULT_CALIBRATION_PROFILE.samples.O.rgb,
    G: samples.G ?? DEFAULT_CALIBRATION_PROFILE.samples.G.rgb,
    B: samples.B ?? DEFAULT_CALIBRATION_PROFILE.samples.B.rgb,
  });
  const validation = validateCalibrationProfile(candidateProfile);

  function handleSave() {
    saveCalibration(candidateProfile);
    setStatusMessage("Color calibration saved for this lighting.");
    onComplete?.(candidateProfile);
  }

  function handleUseDefaults() {
    resetCalibration();
    setStatusMessage("Reset to standard daylight defaults.");
    onComplete?.(DEFAULT_CALIBRATION_PROFILE);
  }

  return (
    <section
      aria-label="Cube color calibration"
      className="surface-card rounded-lg p-5 space-y-5"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <div>
          <h2 className="text-lg font-bold">Color calibration (CIE Lab)</h2>
          <p className="text-sm" style={{ color: "var(--ink-secondary)" }}>
            Hold each center sticker steady inside the square reticle and sample all 6 centers under
            your current lighting. Each sample averages 5 frames.
          </p>
        </div>
        <span className="font-timer text-xs font-semibold" style={{ color: "var(--ink-secondary)" }}>
          {capturedSet.size} / 6 sampled
        </span>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        <div className="lg:col-span-6 space-y-3">
          <div
            className="relative w-full overflow-hidden rounded-md bg-black"
            style={{ aspectRatio: `${videoDims.w} / ${videoDims.h}` }}
          >
            <video
              ref={videoRef}
              autoPlay
              muted
              playsInline
              width={640}
              height={360}
              className="h-full w-full object-fill"
              style={{ transform: "scaleX(-1)" }}
            />
            <canvas ref={canvasRef} className="hidden" />
            <canvas
              ref={overlayRef}
              width={videoDims.w}
              height={videoDims.h}
              className="pointer-events-none absolute inset-0 h-full w-full"
            />
            {cameraError && (
              <div className="absolute inset-0 flex items-center justify-center p-4 text-center text-sm text-white bg-black/80">
                {cameraError}
              </div>
            )}
          </div>

          {lighting && (
            <div
              className="rounded-md p-3 text-xs space-y-1 border"
              style={{
                backgroundColor: lighting.ok ? "var(--ready-surface)" : "var(--danger-surface)",
                borderColor: lighting.ok ? "var(--ready)" : "var(--danger)",
                color: lighting.ok ? "var(--ready)" : "var(--danger)",
              }}
            >
              <div className="font-semibold">
                {lighting.ok
                  ? `Lighting OK (luminance ${Math.round(lighting.meanLuminance)}, glare ${Math.round(lighting.glareRatio * 100)}%)`
                  : "Lighting warning"}
              </div>
              {lighting.warnings.map((w, idx) => (
                <p key={idx}>{w}</p>
              ))}
            </div>
          )}
        </div>

        <div className="lg:col-span-6 space-y-4">
          <div
            className="rounded-md p-4 border space-y-3"
            style={{
              backgroundColor: "var(--bg-subtle)",
              borderColor: "var(--border-subtle)",
            }}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="font-semibold text-base">{currentStep.name}</span>
              {liveRgb && (
                <span className="inline-flex items-center gap-2 text-xs font-timer">
                  <span
                    aria-hidden="true"
                    className="inline-block h-5 w-5 rounded border border-black/30"
                    style={{
                      backgroundColor: `rgb(${liveRgb.r}, ${liveRgb.g}, ${liveRgb.b})`,
                    }}
                  />
                  rgb({liveRgb.r},{liveRgb.g},{liveRgb.b})
                </span>
              )}
            </div>
            <p className="text-sm" style={{ color: "var(--ink-secondary)" }}>
              {currentStep.hint}
            </p>
            <button
              type="button"
              onClick={handleCaptureCurrent}
              disabled={!liveRgb}
              className="btn-primary text-sm"
            >
              Sample {currentStep.color} center
            </button>
          </div>

          <div className="grid grid-cols-3 gap-2">
            {CALIBRATION_ORDER.map((item, idx) => {
              const rgb = samples[item.color];
              const isCaptured = capturedSet.has(item.color);
              const isCurrent = idx === stepIdx;
              return (
                <button
                  key={item.color}
                  type="button"
                  onClick={() => setStepIdx(idx)}
                  className="min-h-11 rounded-md px-2 py-2 text-left text-xs border flex items-center gap-2"
                  style={{
                    backgroundColor: isCurrent ? "var(--bg-subtle)" : "var(--bg-surface)",
                    borderColor: isCurrent ? "var(--accent)" : "var(--border-strong)",
                  }}
                >
                  <span
                    aria-hidden="true"
                    className="inline-block h-5 w-5 shrink-0 rounded border border-black/30"
                    style={{
                      backgroundColor: rgb ? `rgb(${rgb.r}, ${rgb.g}, ${rgb.b})` : "#888",
                    }}
                  />
                  <span className="font-semibold">
                    {item.color} {isCaptured ? "(set)" : ""}
                  </span>
                </button>
              );
            })}
          </div>

          <p className="font-timer text-xs" style={{ color: "var(--ink-secondary)" }}>
            Min pairwise Lab separation: {validation.minPairDeltaE.toFixed(1)}
            {validation.closestPair
              ? ` (closest pair: ${validation.closestPair[0]} vs ${validation.closestPair[1]})`
              : ""}
          </p>

          {!validation.valid && (
            <div
              role="alert"
              className="rounded-md p-3 text-xs space-y-1"
              style={{ backgroundColor: "var(--danger-surface)", color: "var(--danger)" }}
            >
              {validation.warnings.map((w, idx) => (
                <p key={idx}>{w}</p>
              ))}
            </div>
          )}

          {statusMessage && (
            <p className="text-xs font-semibold" role="status">
              {statusMessage}
            </p>
          )}

          <div className="flex flex-wrap gap-2">
            <button type="button" onClick={handleSave} className="btn-primary text-sm">
              Save color calibration
            </button>
            <button type="button" onClick={handleUseDefaults} className="btn-secondary text-sm">
              Use daylight defaults
            </button>
          </div>
        </div>
      </div>
    </section>
  );
}
