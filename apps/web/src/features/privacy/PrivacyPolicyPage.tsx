import { Link } from "react-router-dom";

export function PrivacyPolicyPage() {
  return (
    <div className="mx-auto max-w-3xl px-4 py-8 sm:px-6 space-y-6">
      <div>
        <h1 className="font-display text-2xl sm:text-3xl font-bold uppercase tracking-tight">
          Privacy Policy & Video Retention Notice
        </h1>
        <p className="mt-1 text-sm" style={{ color: "var(--ink-secondary)" }}>
          Template privacy policy describing how CubeDuel handles account data, webcam video, and
          verification keyframes.
        </p>
      </div>

      <section className="surface-card rounded-lg p-6 space-y-4 text-sm">
        <div>
          <h2 className="text-base font-bold">1. Account & Match Data</h2>
          <p className="mt-1" style={{ color: "var(--ink-secondary)" }}>
            CubeDuel stores your email address, competitor handle, Argon2id password hash, Elo /
            Glicko-2 rating history, match scrambles, solve times, and verification metadata.
          </p>
        </div>

        <div>
          <h2 className="text-base font-bold">2. Live Video & 7-Day Clip Retention</h2>
          <p className="mt-1" style={{ color: "var(--ink-secondary)" }}>
            Before entering your first match, you must grant explicit camera consent. Live video is
            relayed between match participants via LiveKit WebRTC. Short solve evidence clips and
            downscaled verification keyframes are stored solely for anti-cheat review and dispute
            moderation, and are automatically purged by our scheduled retention job after the
            configured retention window (default: 7 days).
          </p>
        </div>

        <div>
          <h2 className="text-base font-bold">3. In-Browser Computer Vision</h2>
          <p className="mt-1" style={{ color: "var(--ink-secondary)" }}>
            Color calibration, 6-face sticker classification, cube presence tracking, hand occlusion
            detection, and auto-stop run locally inside your browser. Only downscaled keyframes and
            structured facelet verification summaries are transmitted to the server.
          </p>
        </div>

        <div>
          <h2 className="text-base font-bold">4. Data Export & Account Deletion</h2>
          <p className="mt-1" style={{ color: "var(--ink-secondary)" }}>
            You can download a complete JSON copy of your account, match history, and metadata or
            permanently delete and anonymize your account at any time from your{" "}
            <Link to="/profile" className="underline font-semibold" style={{ color: "var(--accent-text)" }}>
              Profile
            </Link>{" "}
            page. Account deletion immediately purges your saved video clips and keyframes.
          </p>
        </div>
      </section>
    </div>
  );
}
