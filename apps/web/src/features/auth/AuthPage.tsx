import { useState, type FormEvent } from "react";
import { ELO_TITLE_TIERS, HIGH_RANK_ELO_THRESHOLD, RANKED_UNLOCK_UNRANKED_GAMES } from "@cubeduel/shared";
import { useAuthStore } from "../../stores/authStore";

const FACE_HEX: Record<"W" | "G" | "B" | "R" | "O" | "Y", string> = {
  W: "var(--cube-w)",
  G: "var(--cube-g)",
  B: "var(--cube-b)",
  R: "var(--cube-r)",
  O: "var(--cube-o)",
  Y: "var(--cube-y)",
};

export function AuthPage() {
  const [mode, setMode] = useState<"login" | "register">("login");
  const [email, setEmail] = useState("");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [localError, setLocalError] = useState<string | null>(null);

  const login = useAuthStore((s) => s.login);
  const register = useAuthStore((s) => s.register);
  const loading = useAuthStore((s) => s.loading);
  const serverError = useAuthStore((s) => s.error);
  const clearError = useAuthStore((s) => s.clearError);

  function switchMode(next: "login" | "register") {
    setMode(next);
    setLocalError(null);
    clearError();
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setLocalError(null);
    clearError();

    if (!email.trim()) {
      setLocalError("Enter your email address.");
      return;
    }
    if (mode === "register" && username.trim().length < 3) {
      setLocalError("Choose a competitor handle with at least 3 characters.");
      return;
    }
    if (password.length < (mode === "register" ? 8 : 1)) {
      setLocalError(
        mode === "register"
          ? "Password must be at least 8 characters."
          : "Enter your password."
      );
      return;
    }

    try {
      if (mode === "login") {
        await login(email.trim(), password);
      } else {
        await register(email.trim(), username.trim(), password);
      }
    } catch {
      // Handled in store error state.
    }
  }

  const displayError = localError ?? serverError;

  return (
    <div className="mx-auto max-w-6xl px-4 py-8 sm:px-6 sm:py-12">
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-10 items-start">
        <section className="lg:col-span-7 space-y-7">
          <div className="space-y-4">
            <h1
              className="font-display font-bold uppercase tracking-tight"
              style={{ fontSize: "clamp(2.1rem, 4.6vw, 3.25rem)", lineHeight: 1.06 }}
            >
              Head-to-head 3x3 speedcubing on live webcam.
            </h1>
            <p className="text-base sm:text-lg max-w-2xl" style={{ color: "var(--ink-secondary)" }}>
              Race on identical WCA 3x3 scrambles with any stickered cube. Local millisecond timing
              eliminates network lag while 6-face camera checks keep every duel fair.
            </p>
          </div>

          <div
            className="grid grid-cols-1 sm:grid-cols-2 gap-3 border-t pt-6"
            style={{ borderColor: "var(--border-subtle)" }}
          >
            <div className="surface-card p-4 space-y-1">
              <div className="font-display text-sm font-bold uppercase" style={{ color: "var(--accent-text)" }}>
                01 / {RANKED_UNLOCK_UNRANKED_GAMES}-Match Unranked Qualifier
              </div>
              <p className="text-sm" style={{ color: "var(--ink-secondary)" }}>
                Play {RANKED_UNLOCK_UNRANKED_GAMES} unranked duels to calibrate your rolling solve
                average and unlock the Ranked 1v1 ladder.
              </p>
            </div>

            <div className="surface-card p-4 space-y-1">
              <div className="font-display text-sm font-bold uppercase" style={{ color: "var(--accent-text)" }}>
                02 / Hybrid Speed + Elo Pairing
              </div>
              <p className="text-sm" style={{ color: "var(--ink-secondary)" }}>
                Matches pair by Elo and average solve time below {HIGH_RANK_ELO_THRESHOLD} Elo, then
                switch to pure Elo priority at high rank.
              </p>
            </div>
          </div>

          <div className="space-y-3">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h2 className="font-display text-sm font-bold uppercase tracking-wide">
                CubeDuel Elo Title Ladder
              </h2>
              <span className="font-timer text-xs" style={{ color: "var(--ink-secondary)" }}>
                Layer One to God's Number (2200+)
              </span>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              {ELO_TITLE_TIERS.map((tier) => (
                <div
                  key={tier.code}
                  className="rounded-sm border px-2.5 py-2 flex items-center gap-2"
                  style={{
                    backgroundColor: "var(--bg-surface)",
                    borderColor: tier.highRank ? "var(--border-strong)" : "var(--border-subtle)",
                  }}
                >
                  <span
                    aria-hidden="true"
                    className="h-3 w-3 rounded-[1px] shrink-0"
                    style={{ backgroundColor: FACE_HEX[tier.cubeFace] }}
                  />
                  <div className="min-w-0">
                    <div className="font-timer text-xs font-bold leading-tight">
                      {tier.code} <span style={{ color: "var(--ink-secondary)" }}>{tier.minElo}+</span>
                    </div>
                    <div
                      className="text-xs truncate"
                      style={{ color: "var(--ink-secondary)" }}
                    >
                      {tier.label}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </section>

        <section
          aria-label="Account access"
          className="lg:col-span-5 arena-panel p-6"
          style={{ boxShadow: "var(--shadow-elevated)" }}
        >
          <div className="mb-4">
            <h2 className="font-display text-lg font-bold uppercase">Competitor Check-In</h2>
            <p className="text-xs mt-0.5" style={{ color: "var(--ink-secondary)" }}>
              Sign in or create a handle to enter the 3x3 queue.
            </p>
          </div>

          <div
            role="tablist"
            aria-label="Authentication mode"
            className="grid grid-cols-2 gap-1.5 p-1 rounded-sm border"
            style={{
              backgroundColor: "var(--bg-subtle)",
              borderColor: "var(--border-subtle)",
            }}
          >
            <button
              type="button"
              role="tab"
              aria-selected={mode === "login"}
              onClick={() => switchMode("login")}
              className="font-display min-h-11 rounded-sm text-sm font-bold uppercase"
              style={{
                backgroundColor: mode === "login" ? "var(--bg-surface)" : "transparent",
                color: mode === "login" ? "var(--ink-primary)" : "var(--ink-secondary)",
              }}
            >
              Sign in
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mode === "register"}
              onClick={() => switchMode("register")}
              className="font-display min-h-11 rounded-sm text-sm font-bold uppercase"
              style={{
                backgroundColor: mode === "register" ? "var(--bg-surface)" : "transparent",
                color: mode === "register" ? "var(--ink-primary)" : "var(--ink-secondary)",
              }}
            >
              Create account
            </button>
          </div>

          <form onSubmit={handleSubmit} className="mt-5 space-y-4" noValidate>
            <div>
              <label htmlFor="auth-email" className="block text-sm font-semibold mb-1.5">
                Email address
              </label>
              <input
                id="auth-email"
                type="email"
                autoComplete="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="email@example.com"
                className="input-field"
              />
            </div>

            {mode === "register" && (
              <div>
                <label htmlFor="auth-username" className="block text-sm font-semibold mb-1.5">
                  Competitor handle
                </label>
                <input
                  id="auth-username"
                  type="text"
                  autoComplete="username"
                  required
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  placeholder="Letters, numbers, _ or -"
                  className="input-field"
                />
              </div>
            )}

            <div>
              <label htmlFor="auth-password" className="block text-sm font-semibold mb-1.5">
                Password
              </label>
              <input
                id="auth-password"
                type="password"
                autoComplete={mode === "login" ? "current-password" : "new-password"}
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder={mode === "register" ? "At least 8 characters" : "Enter your password"}
                className="input-field"
              />
            </div>

            {displayError && (
              <div
                role="alert"
                className="rounded-sm px-3 py-2.5 text-sm font-medium border"
                style={{
                  backgroundColor: "var(--danger-surface)",
                  borderColor: "var(--danger)",
                  color: "var(--danger)",
                }}
              >
                {displayError}
              </div>
            )}

            <button type="submit" disabled={loading} className="btn-primary w-full uppercase">
              {loading
                ? mode === "login"
                  ? "Signing in..."
                  : "Creating account..."
                : mode === "login"
                  ? "Enter Arena"
                  : "Create Competitor Account"}
            </button>
          </form>
        </section>
      </div>
    </div>
  );
}
