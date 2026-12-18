import type { DataStore } from "../../db/types.js";
import type { ClipStorage } from "./storage.js";

export async function purgeExpiredClipsOnce(
  store: DataStore,
  storage: ClipStorage,
  now = new Date()
): Promise<number> {
  const expired = await store.listExpiredClips(now);
  let purged = 0;

  for (const clip of expired) {
    try {
      await storage.deleteClip(clip.storageKey);
    } catch {
      // File may already be missing on disk; still mark DB row deleted.
    }
    await store.markClipDeleted(clip.id);
    purged += 1;
  }

  return purged;
}

export function startClipRetentionJob(
  store: DataStore,
  storage: ClipStorage,
  intervalMinutes: number
): { stop(): void } {
  const intervalMs = Math.max(60_000, intervalMinutes * 60_000);
  const timer = setInterval(() => {
    void purgeExpiredClipsOnce(store, storage);
  }, intervalMs);
  timer.unref?.();

  return {
    stop() {
      clearInterval(timer);
    },
  };
}
