import { create } from "zustand";
import {
  DEFAULT_CALIBRATION_PROFILE,
  type ColorCalibrationProfile,
} from "@cubeduel/vision";

const STORAGE_KEY = "cubeduel_color_calibration_v1";

function loadSavedCalibration(): { profile: ColorCalibrationProfile; isCustom: boolean } {
  if (typeof window === "undefined") {
    return { profile: DEFAULT_CALIBRATION_PROFILE, isCustom: false };
  }
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return { profile: DEFAULT_CALIBRATION_PROFILE, isCustom: false };
    const parsed = JSON.parse(raw) as ColorCalibrationProfile;
    if (parsed?.version === 1 && parsed.samples?.W && parsed.samples?.Y) {
      return { profile: parsed, isCustom: true };
    }
  } catch {
    // Ignore corrupted storage.
  }
  return { profile: DEFAULT_CALIBRATION_PROFILE, isCustom: false };
}

interface VisionStoreState {
  calibration: ColorCalibrationProfile;
  isCustomCalibrated: boolean;
  saveCalibration: (profile: ColorCalibrationProfile) => void;
  resetCalibration: () => void;
}

const initial = loadSavedCalibration();

export const useVisionStore = create<VisionStoreState>((set) => ({
  calibration: initial.profile,
  isCustomCalibrated: initial.isCustom,

  saveCalibration(profile) {
    if (typeof window !== "undefined") {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(profile));
    }
    set({ calibration: profile, isCustomCalibrated: true });
  },

  resetCalibration() {
    if (typeof window !== "undefined") {
      window.localStorage.removeItem(STORAGE_KEY);
    }
    set({ calibration: DEFAULT_CALIBRATION_PROFILE, isCustomCalibrated: false });
  },
}));
