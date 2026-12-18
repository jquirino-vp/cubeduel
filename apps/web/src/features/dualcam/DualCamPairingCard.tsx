import { useEffect, useState } from "react";
import QRCode from "qrcode";
import { apiRequest } from "../../api/client";

interface DualCamPairingCardProps {
  matchId: string;
  dualCamVerified: boolean;
}

export function DualCamPairingCard({ matchId, dualCamVerified }: DualCamPairingCardProps) {
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pairUrl, setPairUrl] = useState<string | null>(null);
  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null);

  async function handleGenerateQr() {
    setOpen(true);
    setLoading(true);
    setError(null);
    try {
      const res = await apiRequest<{ pairPath: string }>(
        `/api/matches/${matchId}/dualcam-token`,
        { method: "POST" }
      );
      const fullUrl = `${window.location.origin}${res.pairPath}`;
      setPairUrl(fullUrl);
      const dataUrl = await QRCode.toDataURL(fullUrl, {
        width: 192,
        margin: 1,
        color: { dark: "#161513", light: "#FFFFFF" },
      });
      setQrDataUrl(dataUrl);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not generate pairing QR");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    if (dualCamVerified) {
      setOpen(false);
    }
  }, [dualCamVerified]);

  return (
    <div className="surface-card rounded-lg p-4 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-bold">Optional second-camera mode (Phone QR)</h3>
          <p className="text-xs" style={{ color: "var(--ink-secondary)" }}>
            Pair a phone as a side camera via LiveKit for stricter ranked play and a Dual-Cam
            Verified profile badge.
          </p>
        </div>

        {dualCamVerified ? (
          <span
            className="font-timer text-xs font-bold px-2.5 py-1 rounded"
            style={{ backgroundColor: "var(--ready-surface)", color: "var(--ready)" }}
          >
            Dual-Cam Active
          </span>
        ) : (
          <button
            type="button"
            disabled={loading}
            onClick={open ? () => setOpen(false) : handleGenerateQr}
            className="btn-secondary text-xs"
          >
            {open ? "Hide QR code" : loading ? "Generating QR..." : "Pair phone side-camera"}
          </button>
        )}
      </div>

      {open && !dualCamVerified && (
        <div
          className="rounded-md p-4 border flex flex-col sm:flex-row items-center gap-4"
          style={{ backgroundColor: "var(--bg-subtle)", borderColor: "var(--border-subtle)" }}
        >
          {error ? (
            <p className="text-xs font-semibold" style={{ color: "var(--danger)" }}>
              {error}
            </p>
          ) : qrDataUrl ? (
            <>
              <img
                src={qrDataUrl}
                alt="QR code to connect a phone as a second LiveKit side camera"
                width={160}
                height={160}
                className="rounded bg-white p-1 shrink-0"
              />
              <div className="space-y-2 text-xs min-w-0">
                <p className="font-semibold">
                  Scan this QR code on your phone (on the same network or HTTPS host) to publish a
                  side-angle camera stream into this match room.
                </p>
                {pairUrl && (
                  <p className="font-timer break-all" style={{ color: "var(--ink-secondary)" }}>
                    {pairUrl}
                  </p>
                )}
              </div>
            </>
          ) : (
            <p className="text-xs">Preparing pairing QR code...</p>
          )}
        </div>
      )}
    </div>
  );
}
