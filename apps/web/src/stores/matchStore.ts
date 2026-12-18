import { create } from "zustand";
import type { MatchSnapshot, QueueStatusPayload } from "@cubeduel/shared";

export interface MatchWarning {
  userId: string;
  kind: string;
  message: string;
  deadlineMs: number;
}

interface MatchState {
  queueStatus: QueueStatusPayload;
  activeMatch: MatchSnapshot | null;
  warning: MatchWarning | null;
  setQueueStatus: (status: QueueStatusPayload) => void;
  setActiveMatch: (snapshot: MatchSnapshot | null) => void;
  setWarning: (warning: MatchWarning | null) => void;
  resetMatch: () => void;
}

export const useMatchStore = create<MatchState>((set) => ({
  queueStatus: {
    inQueue: false,
    ranked: false,
    waitSeconds: 0,
    currentWindow: 0,
    currentTimeWindowMs: null,
    matchingMode: "elo_and_time",
    queueSize: 0,
  },
  activeMatch: null,
  warning: null,

  setQueueStatus: (queueStatus) => set({ queueStatus }),
  setActiveMatch: (activeMatch) => set({ activeMatch }),
  setWarning: (warning) => set({ warning }),
  resetMatch: () => set({ activeMatch: null, warning: null }),
}));
