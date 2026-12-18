import { create } from "zustand";
import type { PublicUser } from "@cubeduel/shared";
import { ApiError, apiRequest } from "../api/client";
import { disconnectSocket } from "../api/socket";

interface AuthState {
  user: PublicUser | null;
  loading: boolean;
  initialized: boolean;
  error: string | null;
  fetchMe: () => Promise<void>;
  login: (email: string, password: string) => Promise<void>;
  register: (email: string, username: string, password: string) => Promise<void>;
  logout: () => Promise<void>;
  clearError: () => void;
}

export const useAuthStore = create<AuthState>((set) => ({
  user: null,
  loading: false,
  initialized: false,
  error: null,

  async fetchMe() {
    set({ loading: true });
    try {
      const data = await apiRequest<{ user: PublicUser | null }>("/api/auth/me");
      set({ user: data.user, loading: false, initialized: true, error: null });
    } catch (err) {
      if (err instanceof ApiError && (err.status === 401 || err.status === 403)) {
        set({ user: null, loading: false, initialized: true });
      } else {
        // Keep existing session on transient errors (e.g. network hiccup or 429).
        set({ loading: false, initialized: true });
      }
    }
  },

  async login(email, password) {
    set({ loading: true, error: null });
    try {
      const data = await apiRequest<{ user: PublicUser }>("/api/auth/login", {
        method: "POST",
        body: JSON.stringify({ email, password }),
      });
      set({ user: data.user, loading: false, initialized: true, error: null });
    } catch (err) {
      set({
        loading: false,
        error: err instanceof Error ? err.message : "Could not sign in",
      });
      throw err;
    }
  },

  async register(email, username, password) {
    set({ loading: true, error: null });
    try {
      const data = await apiRequest<{ user: PublicUser }>("/api/auth/register", {
        method: "POST",
        body: JSON.stringify({ email, username, password }),
      });
      set({ user: data.user, loading: false, initialized: true, error: null });
    } catch (err) {
      set({
        loading: false,
        error: err instanceof Error ? err.message : "Could not create account",
      });
      throw err;
    }
  },

  async logout() {
    try {
      await apiRequest("/api/auth/logout", { method: "POST" });
    } finally {
      disconnectSocket();
      set({ user: null, error: null });
    }
  },

  clearError() {
    set({ error: null });
  },
}));
