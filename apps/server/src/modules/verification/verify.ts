import crypto from "node:crypto";
import {
  isSolvedFacelets,
  matchesScrambleInAnyOrientation,
  validateCubeFacelets,
  type FaceName,
  type ScanVerificationPayload,
  type VerificationState,
} from "@cubeduel/shared";
import type { DataStore } from "../../db/types.js";
import type { ClipStorage } from "../clips/storage.js";

export const CONFIDENCE_VERIFIED_MIN = 0.55;
export const CONFIDENCE_DISPUTE_MIN = 0.35;

export interface ServerScanCheckResult {
  accepted: boolean;
  verifiedState: VerificationState;
  reason: string | null;
  suspectFaces: FaceName[];
  minFaceConfidence: number;
  meanFaceConfidence: number;
  keyframeClipIds: string[];
}

export function computeExpectedSignature(input: {
  nonce: string;
  matchId: string;
  kind: "scramble" | "solved";
  facelets: string;
  timestampMs: number;
}): string {
  const msg = `${input.nonce}|${input.matchId}|${input.kind}|${input.facelets}|${input.timestampMs}`;
  return crypto.createHash("sha256").update(msg).digest("hex");
}

function parseDataUrlToBuffer(dataUrl: string): { buffer: Buffer; mimeType: string } | null {
  const match = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl);
  if (!match) return null;
  const mimeType = match[1]!;
  const buffer = Buffer.from(match[2]!, "base64");
  if (buffer.length === 0 || buffer.length > 100_000) return null;
  return { buffer, mimeType };
}

export async function persistScanKeyframes(deps: {
  store: DataStore;
  storage: ClipStorage;
  matchId: string;
  userId: string;
  kind: "scramble" | "solved";
  retentionDays: number;
  keyframes: ScanVerificationPayload["keyframes"];
}): Promise<string[]> {
  const clipIds: string[] = [];
  const expiresAt = new Date(Date.now() + deps.retentionDays * 24 * 60 * 60 * 1000);

  for (const kf of deps.keyframes.slice(0, 6)) {
    const parsed = parseDataUrlToBuffer(kf.dataUrl);
    if (!parsed) continue;
    const uploadKey = `kf_${deps.matchId}_${deps.userId}_${deps.kind}_${kf.face}_${crypto.randomBytes(3).toString("hex")}`;
    const ext = parsed.mimeType.includes("png")
      ? "png"
      : parsed.mimeType.includes("webp")
        ? "webp"
        : "jpg";
    const finalKey = `keyframes/${deps.matchId}/${deps.userId}_${deps.kind}_${kf.face}_${crypto.randomBytes(3).toString("hex")}.${ext}`;

    try {
      await deps.storage.appendChunk(uploadKey, parsed.buffer);
      const { sizeBytes } = await deps.storage.finalizeUpload(uploadKey, finalKey, parsed.mimeType);
      const clip = await deps.store.createEvidenceClip({
        matchId: deps.matchId,
        userId: deps.userId,
        storageKey: finalKey,
        mimeType: parsed.mimeType,
        sizeBytes,
        expiresAt,
      });
      clipIds.push(clip.id);
    } catch {
      // Do not crash verification if an optional keyframe write fails.
    }
  }

  return clipIds;
}

export async function verifyScanPayloadServerSide(deps: {
  payload: ScanVerificationPayload;
  expectedNonce: string;
  expectedScramble: string;
  userId: string;
  store: DataStore;
  storage?: ClipStorage;
  retentionDays?: number;
}): Promise<ServerScanCheckResult> {
  const { payload, expectedNonce, expectedScramble } = deps;

  const expectedSig = computeExpectedSignature({
    nonce: expectedNonce,
    matchId: payload.matchId,
    kind: payload.kind,
    facelets: payload.facelets,
    timestampMs: payload.timestampMs,
  });

  const confValues = Object.values(payload.perFaceConfidence);
  const minFaceConfidence = Math.min(...confValues);
  const meanFaceConfidence = confValues.reduce((a, b) => a + b, 0) / confValues.length;

  let keyframeClipIds: string[] = [];
  if (deps.storage && payload.keyframes.length > 0) {
    keyframeClipIds = await persistScanKeyframes({
      store: deps.store,
      storage: deps.storage,
      matchId: payload.matchId,
      userId: deps.userId,
      kind: payload.kind,
      retentionDays: deps.retentionDays ?? 7,
      keyframes: payload.keyframes,
    });
  }

  if (payload.nonce !== expectedNonce || payload.signature !== expectedSig) {
    return {
      accepted: false,
      verifiedState: "REJECTED",
      reason: "Verification payload signature mismatch.",
      suspectFaces: [],
      minFaceConfidence,
      meanFaceConfidence,
      keyframeClipIds,
    };
  }

  const validation = validateCubeFacelets(payload.facelets);
  if (!validation.valid) {
    return {
      accepted: false,
      verifiedState: "REJECTED",
      reason: validation.errors[0] ?? "Impossible 3x3 cube state detected.",
      suspectFaces: validation.suspectFaces,
      minFaceConfidence,
      meanFaceConfidence,
      keyframeClipIds,
    };
  }

  if (payload.kind === "scramble") {
    const matches = matchesScrambleInAnyOrientation(payload.facelets, expectedScramble);
    if (!matches) {
      return {
        accepted: false,
        verifiedState: "REJECTED",
        reason: "Scanned cube state does not match the issued scramble. Re-check moves and rescan.",
        suspectFaces: [],
        minFaceConfidence,
        meanFaceConfidence,
        keyframeClipIds,
      };
    }

    if (minFaceConfidence < CONFIDENCE_DISPUTE_MIN) {
      return {
        accepted: false,
        verifiedState: "REJECTED",
        reason: "Scan confidence too low. Improve lighting and rescan.",
        suspectFaces: [],
        minFaceConfidence,
        meanFaceConfidence,
        keyframeClipIds,
      };
    }

    return {
      accepted: true,
      verifiedState: "VERIFIED",
      reason: null,
      suspectFaces: [],
      minFaceConfidence,
      meanFaceConfidence,
      keyframeClipIds,
    };
  }

  // kind === "solved"
  const solved = isSolvedFacelets(payload.facelets);
  if (!solved) {
    return {
      accepted: false,
      verifiedState: "DISPUTED",
      reason: "Post-solve scan shows an unsolved cube. Held in dispute for moderation review.",
      suspectFaces: [],
      minFaceConfidence,
      meanFaceConfidence,
      keyframeClipIds,
    };
  }

  if (minFaceConfidence < CONFIDENCE_VERIFIED_MIN) {
    return {
      accepted: false,
      verifiedState: "DISPUTED",
      reason: `Post-solve scan confidence (${Math.round(minFaceConfidence * 100)}%) is below auto-verify threshold. Held in dispute with keyframes.`,
      suspectFaces: [],
      minFaceConfidence,
      meanFaceConfidence,
      keyframeClipIds,
    };
  }

  return {
    accepted: true,
    verifiedState: "VERIFIED",
    reason: null,
    suspectFaces: [],
    minFaceConfidence,
    meanFaceConfidence,
    keyframeClipIds,
  };
}
