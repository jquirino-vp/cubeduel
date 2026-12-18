import { useEffect } from "react";
import { BrowserRouter, Link, Navigate, Route, Routes } from "react-router-dom";
import { Navbar } from "./components/Navbar";
import { AuthPage } from "./features/auth/AuthPage";
import { LobbyPage } from "./features/lobby/LobbyPage";
import { MatchRoomPage } from "./features/match/MatchRoomPage";
import { ProfilePage } from "./features/profile/ProfilePage";
import { AdminPage } from "./features/admin/AdminPage";
import { PracticePage } from "./features/practice/PracticePage";
import { DevScannerPage } from "./features/scanner/DevScannerPage";
import { DualCamPage } from "./features/dualcam/DualCamPage";
import { PrivacyPolicyPage } from "./features/privacy/PrivacyPolicyPage";
import { useAuthStore } from "./stores/authStore";
import { useThemeStore } from "./stores/themeStore";

export function App() {
  const user = useAuthStore((s) => s.user);
  const initialized = useAuthStore((s) => s.initialized);
  const fetchMe = useAuthStore((s) => s.fetchMe);
  const initTheme = useThemeStore((s) => s.initTheme);

  useEffect(() => {
    initTheme();
    void fetchMe();
  }, [fetchMe, initTheme]);

  return (
    <BrowserRouter>
      <div className="min-h-screen flex flex-col">
        <Navbar />
        <main id="main-content" className="flex-1">
          {!initialized ? (
            <div className="mx-auto max-w-5xl px-4 py-12" role="status" aria-live="polite">
              <p className="text-base font-medium">Checking session...</p>
            </div>
          ) : !user ? (
            <Routes>
              <Route path="/practice" element={<PracticePage />} />
              <Route path="/dev/scanner" element={<DevScannerPage />} />
              <Route path="/dualcam" element={<DualCamPage />} />
              <Route path="/privacy" element={<PrivacyPolicyPage />} />
              <Route path="*" element={<AuthPage />} />
            </Routes>
          ) : (
            <Routes>
              <Route path="/" element={<LobbyPage />} />
              <Route path="/practice" element={<PracticePage />} />
              <Route path="/dev/scanner" element={<DevScannerPage />} />
              <Route path="/dualcam" element={<DualCamPage />} />
              <Route path="/privacy" element={<PrivacyPolicyPage />} />
              <Route path="/profile" element={<ProfilePage />} />
              <Route path="/match/:matchId" element={<MatchRoomPage />} />
              <Route
                path="/admin"
                element={user.role === "ADMIN" ? <AdminPage /> : <Navigate to="/" replace />}
              />
              <Route path="*" element={<Navigate to="/" replace />} />
            </Routes>
          )}
        </main>
        <footer
          className="border-t py-4 px-4 sm:px-6 text-xs"
          style={{ borderColor: "var(--border-subtle)", color: "var(--ink-secondary)" }}
        >
          <div className="mx-auto max-w-6xl flex flex-wrap items-center justify-between gap-2">
            <span>
              CubeDuel 3x3 Arena: hybrid Elo + average-time matchmaking, 6-face webcam verification,
              and speedcubing Elo titles.
            </span>
            <div className="flex items-center gap-4">
              <span>Single-camera 3-face limit: guided 6-face rotation scan used.</span>
              <Link to="/privacy" className="underline font-semibold" style={{ color: "var(--accent-text)" }}>
                Privacy Policy
              </Link>
            </div>
          </div>
        </footer>
      </div>
    </BrowserRouter>
  );
}
