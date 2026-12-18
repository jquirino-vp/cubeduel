import { useEffect, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { Room, Track } from "livekit-client";
import { apiRequest } from "../../api/client";

export function DualCamPage() {
  const [params] = useSearchParams();
  const token = params.get("token");

  const videoRef = useRef<HTMLVideoElement>(null);
  const [status, setStatus] = useState<"idle" | "connecting" | "streaming" | "error">(
    token ? "idle" : "error"
  );
  const [message, setMessage] = useState<string>(
    token
      ? "Tap Connect side camera to stream a side angle into your match."
      : "Missing pairing token. Scan the Dual-Cam QR code from your desktop match room to connect this phone."
  );
  const roomRef = useRef<Room | null>(null);
  const streamRef = useRef<MediaStream | null>(null);

  useEffect(() => {
    return () => {
      streamRef.current?.getTracks().forEach((t) => t.stop());
      void roomRef.current?.disconnect();
    };
  }, []);

  async function handleStartSideCam() {
    if (!token) {
      setStatus("error");
      setMessage("Missing pairing token. Re-scan the QR code from your desktop match room.");
      return;
    }

    setStatus("connecting");
    setMessage("Requesting camera and connecting to LiveKit...");

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: { ideal: "environment" },
          width: { ideal: 640 },
          height: { ideal: 360 },
          frameRate: { ideal: 20 },
        },
        audio: false,
      });
      streamRef.current = stream;
      if (videoRef.current) videoRef.current.srcObject = stream;

      const joinRes = await apiRequest<{ url: string; token: string; username: string }>(
        "/api/dualcam/join",
        {
          method: "POST",
          body: JSON.stringify({ token }),
        }
      );

      const room = new Room({ adaptiveStream: true });
      roomRef.current = room;
      await room.connect(joinRes.url, joinRes.token);

      const track = stream.getVideoTracks()[0];
      if (track) {
        await room.localParticipant.publishTrack(track, {
          name: "sidecam",
          source: Track.Source.Camera,
        });
      }

      setStatus("streaming");
      setMessage(
        `Side camera active for ${joinRes.username}. Keep this phone aimed at your hands and cube.`
      );
    } catch (err) {
      setStatus("error");
      setMessage(err instanceof Error ? err.message : "Could not connect side camera.");
    }
  }

  return (
    <div className="mx-auto max-w-xl px-4 py-8 space-y-5">
      <div>
        <h1 className="font-display text-2xl font-bold uppercase tracking-tight">
          CubeDuel Phone Side Camera
        </h1>
        <p className="mt-1 text-sm" style={{ color: "var(--ink-secondary)" }}>
          Streams a secondary angle directly into your match room for Dual-Cam Verified status.
        </p>
      </div>

      <div className="relative aspect-video w-full overflow-hidden rounded-lg bg-black">
        <video
          ref={videoRef}
          autoPlay
          muted
          playsInline
          width={640}
          height={360}
          className="h-full w-full object-cover"
        />
      </div>

      <div
        role="status"
        className="rounded-md p-4 text-sm font-medium border"
        style={{
          backgroundColor:
            status === "streaming"
              ? "var(--ready-surface)"
              : status === "error"
                ? "var(--danger-surface)"
                : "var(--bg-subtle)",
          borderColor:
            status === "streaming"
              ? "var(--ready)"
              : status === "error"
                ? "var(--danger)"
                : "var(--border-subtle)",
          color:
            status === "streaming"
              ? "var(--ready)"
              : status === "error"
                ? "var(--danger)"
                : "var(--ink-primary)",
        }}
      >
        {message}
      </div>

      {status !== "streaming" && (
        <button
          type="button"
          disabled={status === "connecting" || !token}
          onClick={handleStartSideCam}
          className="btn-primary w-full"
        >
          {status === "connecting" ? "Connecting..." : "Connect side camera"}
        </button>
      )}
    </div>
  );
}
