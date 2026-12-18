import { useEffect, useRef, useState } from "react";
import { Room, RoomEvent, Track, type RemoteTrack } from "livekit-client";
import { apiRequest } from "../api/client";

interface LiveVideoPanelProps {
  matchId: string;
  myUsername: string;
  opponentUsername: string;
  opponentLiveStatus: string;
  recordingActive: boolean;
  onLocalStreamReady?: (ready: boolean) => void;
  onStreamChange?: (stream: MediaStream | null) => void;
  onCameraActiveChange: (active: boolean) => void;
}

export function LiveVideoPanel({
  matchId,
  myUsername,
  opponentUsername,
  opponentLiveStatus,
  recordingActive,
  onLocalStreamReady,
  onStreamChange,
  onCameraActiveChange,
}: LiveVideoPanelProps) {
  const localVideoRef = useRef<HTMLVideoElement>(null);
  const remoteVideoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const roomRef = useRef<Room | null>(null);
  const publishedTrackIdRef = useRef<string | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const uploadChainRef = useRef<Promise<void>>(Promise.resolve());
  const uploadedAnyChunkRef = useRef(false);

  const [cameraError, setCameraError] = useState<string | null>(null);
  const [cameraActive, setCameraActive] = useState(false);
  const [liveKitStatus, setLiveKitStatus] = useState<"connecting" | "connected" | "unavailable">(
    "connecting"
  );
  const [liveKitError, setLiveKitError] = useState<string | null>(null);
  const [remoteVideoAttached, setRemoteVideoAttached] = useState(false);
  const [clipStatus, setClipStatus] = useState<string | null>(null);

  async function publishLocalTrackIfReady() {
    const room = roomRef.current;
    const localTrack = streamRef.current?.getVideoTracks()[0];
    if (!room || room.state !== "connected" || !localTrack) return;
    if (publishedTrackIdRef.current === localTrack.id) return;

    try {
      publishedTrackIdRef.current = localTrack.id;
      await room.localParticipant.publishTrack(localTrack, {
        name: "camera",
        source: Track.Source.Camera,
      });
    } catch (err) {
      publishedTrackIdRef.current = null;
      console.error("Failed to publish local video track:", err);
    }
  }

  // Acquire local webcam & monitor track health for 15s camera-off enforcement.
  useEffect(() => {
    let cancelled = false;

    async function startCamera() {
      if (!navigator.mediaDevices?.getUserMedia) {
        setCameraError("Browser camera access is unavailable in this context.");
        onLocalStreamReady?.(false);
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
        streamRef.current = stream;
        if (localVideoRef.current) {
          localVideoRef.current.srcObject = stream;
        }

        const videoTrack = stream.getVideoTracks()[0];
        if (videoTrack) {
          videoTrack.onended = () => {
            setCameraActive(false);
            onCameraActiveChange(false);
          };
          videoTrack.onmute = () => {
            setCameraActive(false);
            onCameraActiveChange(false);
          };
          videoTrack.onunmute = () => {
            setCameraActive(true);
            onCameraActiveChange(true);
          };
        }

        setCameraError(null);
        setCameraActive(true);
        onLocalStreamReady?.(true);
        onStreamChange?.(stream);
        onCameraActiveChange(true);
        await publishLocalTrackIfReady();
      } catch (err) {
        if (cancelled) return;
        setCameraError(
          err instanceof Error
            ? `Camera permission required: ${err.message}`
            : "Camera permission denied"
        );
        setCameraActive(false);
        onLocalStreamReady?.(false);
        onStreamChange?.(null);
      }
    }

    void startCamera();

    return () => {
      cancelled = true;
      publishedTrackIdRef.current = null;
      streamRef.current?.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
      onStreamChange?.(null);
    };
  }, [onCameraActiveChange, onLocalStreamReady, onStreamChange]);

  // Connect to LiveKit SFU room and publish local camera + subscribe to opponent video.
  useEffect(() => {
    let cancelled = false;

    async function connectLiveKit() {
      setLiveKitStatus("connecting");
      setLiveKitError(null);

      try {
        const tokenRes = await apiRequest<{ url: string; token: string }>(
          `/api/matches/${matchId}/livekit-token`,
          { method: "POST" }
        );
        if (cancelled) return;

        const room = new Room({ adaptiveStream: true, dynacast: true });
        roomRef.current = room;

        const attachRemoteVideo = (track: RemoteTrack) => {
          if (track.kind === Track.Kind.Video && remoteVideoRef.current) {
            track.attach(remoteVideoRef.current);
            setRemoteVideoAttached(true);
          }
        };

        room.on(RoomEvent.TrackSubscribed, attachRemoteVideo);

        room.on(RoomEvent.TrackUnsubscribed, (track: RemoteTrack) => {
          if (track.kind === Track.Kind.Video) {
            track.detach();
            setRemoteVideoAttached(false);
          }
        });

        await room.connect(tokenRes.url, tokenRes.token);
        if (cancelled) {
          await room.disconnect();
          return;
        }

        setLiveKitStatus("connected");

        // Attach any opponent video tracks already subscribed on join.
        for (const participant of room.remoteParticipants.values()) {
          for (const pub of participant.videoTrackPublications.values()) {
            if (pub.track) {
              attachRemoteVideo(pub.track);
            }
          }
        }

        await publishLocalTrackIfReady();
      } catch (err) {
        if (!cancelled) {
          const message = err instanceof Error ? err.message : "Could not connect to LiveKit";
          console.error("LiveKit connection error:", err);
          setLiveKitError(message);
          setLiveKitStatus("unavailable");
        }
      }
    }

    void connectLiveKit();

    return () => {
      cancelled = true;
      publishedTrackIdRef.current = null;
      void roomRef.current?.disconnect();
      roomRef.current = null;
    };
  }, [matchId]);

  // Record solve clip via MediaRecorder and stream chunks to server storage.
  useEffect(() => {
    const stream = streamRef.current;
    if (!recordingActive) {
      if (recorderRef.current && recorderRef.current.state !== "inactive") {
        recorderRef.current.stop();
      }
      return;
    }

    if (!stream || typeof MediaRecorder === "undefined") {
      return;
    }

    const mimeType = MediaRecorder.isTypeSupported("video/webm;codecs=vp8")
      ? "video/webm;codecs=vp8"
      : "video/webm";

    try {
      const recorder = new MediaRecorder(stream, { mimeType, videoBitsPerSecond: 600_000 });
      recorderRef.current = recorder;
      uploadedAnyChunkRef.current = false;
      setClipStatus("Recording solve evidence clip");

      recorder.ondataavailable = (ev) => {
        if (ev.data.size === 0) return;
        uploadedAnyChunkRef.current = true;
        const form = new FormData();
        form.append("chunk", ev.data, "chunk.webm");
        uploadChainRef.current = uploadChainRef.current.then(async () => {
          try {
            await apiRequest(`/api/clips/${matchId}/chunk`, {
              method: "POST",
              body: form,
            });
          } catch {
            // Non-blocking upload failure surfaced on completion.
          }
        });
      };

      recorder.onstop = () => {
        if (!uploadedAnyChunkRef.current) return;
        uploadChainRef.current = uploadChainRef.current.then(async () => {
          try {
            await apiRequest(`/api/clips/${matchId}/complete`, {
              method: "POST",
              body: JSON.stringify({ mimeType: "video/webm" }),
            });
            setClipStatus("Solve evidence clip saved (7-day retention)");
          } catch {
            setClipStatus("Could not save solve evidence clip");
          }
        });
      };

      recorder.start(2000);
    } catch {
      setClipStatus("Clip recording unsupported in this browser");
    }

    return () => {
      if (recorderRef.current && recorderRef.current.state !== "inactive") {
        recorderRef.current.stop();
      }
    };
  }, [matchId, recordingActive]);

  return (
    <section aria-label="Live player cameras" className="grid grid-cols-1 md:grid-cols-2 gap-4">
      <div className="surface-card rounded-lg overflow-hidden">
        <div
          className="flex items-center justify-between px-3 py-2 border-b text-sm"
          style={{ borderColor: "var(--border-subtle)" }}
        >
          <span className="font-semibold">{myUsername} (You)</span>
          <span
            className="text-xs font-semibold"
            style={{ color: cameraActive ? "var(--ready)" : "var(--danger)" }}
          >
            {cameraActive ? "Camera active" : "Camera off"}
          </span>
        </div>

        <div className="relative aspect-video w-full bg-black">
          <video
            ref={localVideoRef}
            autoPlay
            muted
            playsInline
            width={640}
            height={360}
            className="h-full w-full object-cover"
            style={{ transform: "scaleX(-1)" }}
          />
          {cameraError && (
            <div className="absolute inset-0 flex items-center justify-center p-4 text-center text-sm text-white bg-black/80">
              {cameraError}
            </div>
          )}
        </div>

        {clipStatus && (
          <p
            className="px-3 py-1.5 text-xs border-t"
            style={{ color: "var(--ink-secondary)", borderColor: "var(--border-subtle)" }}
          >
            {clipStatus}
          </p>
        )}
      </div>

      <div className="surface-card rounded-lg overflow-hidden">
        <div
          className="flex items-center justify-between px-3 py-2 border-b text-sm"
          style={{ borderColor: "var(--border-subtle)" }}
        >
          <span className="font-semibold">{opponentUsername}</span>
          <span className="font-timer text-xs font-semibold" style={{ color: "var(--accent-text)" }}>
            Status: {opponentLiveStatus.replace("_", " ")}
          </span>
        </div>

        <div className="relative aspect-video w-full bg-black">
          <video
            ref={remoteVideoRef}
            autoPlay
            playsInline
            width={640}
            height={360}
            className="h-full w-full object-cover"
          />
          {!remoteVideoAttached && (
            <div className="absolute inset-0 flex items-center justify-center p-4 text-center text-sm text-white/90 bg-black/75">
              {liveKitStatus === "unavailable"
                ? `LiveKit video unavailable: ${liveKitError ?? "check that docker compose livekit is running"}`
                : "Waiting for opponent video stream..."}
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
