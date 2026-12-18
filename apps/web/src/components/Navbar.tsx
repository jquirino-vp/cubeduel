import { useEffect, useRef, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { useAuthStore } from "../stores/authStore";
import { useThemeStore } from "../stores/themeStore";
import { CubeMark, CubeSpectrumRail } from "./CubeMark";
import { formatTimeMs } from "./formatTime";
import { TitleBadge } from "./TitleBadge";

export function Navbar() {
  const user = useAuthStore((s) => s.user);
  const logout = useAuthStore((s) => s.logout);
  const theme = useThemeStore((s) => s.theme);
  const toggleTheme = useThemeStore((s) => s.toggleTheme);

  const location = useLocation();
  const navigate = useNavigate();
  const [menuOpen, setMenuOpen] = useState(false);
  const menuTriggerRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    setMenuOpen(false);
  }, [location.pathname]);

  useEffect(() => {
    if (!menuOpen) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") {
        setMenuOpen(false);
        menuTriggerRef.current?.focus();
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [menuOpen]);

  const navItems = user
    ? [
        { to: "/", label: "Arena" },
        { to: "/practice", label: "Practice" },
        { to: "/dev/scanner", label: "Scanner" },
        { to: "/profile", label: "Profile" },
        ...(user.role === "ADMIN" ? [{ to: "/admin", label: "Moderation" }] : []),
      ]
    : [
        { to: "/", label: "Compete" },
        { to: "/practice", label: "Practice" },
        { to: "/dev/scanner", label: "Scanner" },
      ];

  async function handleLogout() {
    await logout();
    navigate("/");
  }

  return (
    <header
      className="sticky top-0 z-30 border-b"
      style={{
        backgroundColor: "var(--bg-surface)",
        borderColor: "var(--border-subtle)",
      }}
    >
      <CubeSpectrumRail />
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-2 focus:z-50 btn-primary"
      >
        Skip to main content
      </a>

      <div className="mx-auto flex max-w-6xl items-center justify-between gap-4 px-4 py-2.5 sm:px-6">
        <div className="flex items-center gap-6">
          <Link
            to="/"
            className="flex items-center gap-2.5"
            style={{ color: "var(--ink-primary)" }}
          >
            <CubeMark size={26} />
            <span className="font-display text-lg font-bold tracking-tight uppercase">
              CubeDuel
            </span>
            <span
              className="font-timer text-xs font-bold px-1.5 py-0.5 rounded-sm border"
              style={{
                backgroundColor: "var(--bg-subtle)",
                borderColor: "var(--border-subtle)",
                color: "var(--ink-secondary)",
              }}
            >
              3x3
            </span>
          </Link>

          {navItems.length > 0 && (
            <nav aria-label="Primary navigation" className="hidden md:flex items-center gap-1">
              {navItems.map((item) => {
                const active = location.pathname === item.to;
                return (
                  <Link
                    key={item.to}
                    to={item.to}
                    aria-current={active ? "page" : undefined}
                    className="font-display min-h-11 inline-flex items-center px-3 rounded-sm text-sm font-bold tracking-wide uppercase transition-colors"
                    style={{
                      color: active ? "var(--accent-text)" : "var(--ink-primary)",
                      backgroundColor: active ? "var(--bg-subtle)" : "transparent",
                      borderBottom: active ? "2px solid var(--accent)" : "2px solid transparent",
                    }}
                  >
                    {item.label}
                  </Link>
                );
              })}
            </nav>
          )}
        </div>

        <div className="hidden md:flex items-center gap-2.5">
          <button
            type="button"
            onClick={toggleTheme}
            className="btn-secondary text-xs font-timer px-3"
            aria-label={theme === "light" ? "Switch to dark theme" : "Switch to light theme"}
          >
            {theme === "light" ? "Dark" : "Light"}
          </button>

          {user && (
            <>
              <Link
                to="/profile"
                className="flex items-center gap-2 px-3 py-1.5 rounded-sm border text-sm transition-colors"
                style={{
                  backgroundColor: "var(--bg-subtle)",
                  borderColor: "var(--border-subtle)",
                  color: "var(--ink-primary)",
                }}
              >
                <span
                  aria-hidden="true"
                  className="font-display inline-flex h-6 w-6 items-center justify-center rounded-sm text-xs font-bold"
                  style={{
                    backgroundColor: "var(--accent)",
                    color: "var(--accent-ink)",
                  }}
                >
                  {user.username.slice(0, 2).toUpperCase()}
                </span>
                <span className="font-semibold">{user.username}</span>
                <TitleBadge
                  elo={user.elo}
                  gamesPlayed={user.gamesPlayed}
                  unrankedGamesPlayed={user.unrankedGamesPlayed}
                />
                <span className="font-timer text-xs font-bold" style={{ color: "var(--ink-primary)" }}>
                  {user.elo}
                </span>
                {user.averageTimeMs !== null && (
                  <span
                    className="font-timer text-xs hidden lg:inline"
                    style={{ color: "var(--ink-secondary)" }}
                  >
                    avg {formatTimeMs(user.averageTimeMs)}
                  </span>
                )}
              </Link>

              <button type="button" onClick={handleLogout} className="btn-secondary text-xs px-3">
                Sign out
              </button>
            </>
          )}
        </div>

        <div className="flex items-center gap-2 md:hidden">
          <button
            type="button"
            onClick={toggleTheme}
            className="btn-secondary text-xs font-timer px-3"
            aria-label={theme === "light" ? "Switch to dark theme" : "Switch to light theme"}
          >
            {theme === "light" ? "Dark" : "Light"}
          </button>

          <button
            ref={menuTriggerRef}
            type="button"
            onClick={() => setMenuOpen((prev) => !prev)}
            aria-expanded={menuOpen}
            aria-controls="mobile-nav-drawer"
            className="btn-secondary text-xs font-display uppercase px-3"
          >
            {menuOpen ? "Close" : "Menu"}
          </button>
        </div>
      </div>

      {menuOpen && (
        <div
          id="mobile-nav-drawer"
          className="md:hidden border-t px-4 py-4 space-y-3"
          style={{
            backgroundColor: "var(--bg-surface)",
            borderColor: "var(--border-subtle)",
          }}
        >
          {user && (
            <div
              className="flex flex-wrap items-center justify-between gap-2 px-3 py-2.5 rounded-sm border text-sm"
              style={{
                backgroundColor: "var(--bg-subtle)",
                borderColor: "var(--border-subtle)",
              }}
            >
              <div className="flex items-center gap-2">
                <span className="font-bold">{user.username}</span>
                <TitleBadge
                  elo={user.elo}
                  gamesPlayed={user.gamesPlayed}
                  unrankedGamesPlayed={user.unrankedGamesPlayed}
                />
              </div>
              <span className="font-timer text-xs font-semibold" style={{ color: "var(--ink-secondary)" }}>
                {user.elo} Elo
                {user.averageTimeMs !== null ? ` | avg ${formatTimeMs(user.averageTimeMs)}` : ""}
              </span>
            </div>
          )}

          <nav aria-label="Mobile navigation" className="flex flex-col gap-1">
            {navItems.map((item) => {
              const active = location.pathname === item.to;
              return (
                <Link
                  key={item.to}
                  to={item.to}
                  aria-current={active ? "page" : undefined}
                  className="font-display min-h-11 flex items-center px-3 rounded-sm text-base font-bold uppercase tracking-wide"
                  style={{
                    color: active ? "var(--accent-text)" : "var(--ink-primary)",
                    backgroundColor: active ? "var(--bg-subtle)" : "transparent",
                  }}
                >
                  {item.label}
                </Link>
              );
            })}
          </nav>

          {user && (
            <div className="pt-1">
              <button type="button" onClick={handleLogout} className="btn-secondary w-full text-sm">
                Sign out
              </button>
            </div>
          )}
        </div>
      )}
    </header>
  );
}
