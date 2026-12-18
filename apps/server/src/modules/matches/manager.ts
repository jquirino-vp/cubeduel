import crypto from "node:crypto";
import {
  CAMERA_OFF_FORFEIT_MS,
  COUNTDOWN_DURATION_MS,
  DISCONNECT_FORFEIT_MS,
  INSPECTION_DURATION_MS,
  MIN_PLAUSIBLE_SOLVE_MS,
  SOLVE_VERIFY_TIMEOUT_MS,
  STANDARD_COLORS,
  calculateMatchElo,
  calculateMatchGlicko2,
  computeSolveRiskScore,
  createMatchMachine,
  evaluateCameraOffTimeout,
  evaluateDisconnectTimeout,
  evaluateInspectionPenalty,
  generateWca333Scramble,
  getEffectiveTimeMs,
  transitionMatchState,
  type CubeColor,
  type FaceName,
  type LivenessChallengeSpec,
  type MatchMachineContext,
  type MatchSnapshot,
  type OpponentLiveStatus,
  type PlayerMatchView,
  type ScanVerificationPayload,
  type SolvePenalty,
  type SolveSummary,
  type SubmitSolveInput,
  type VerificationState,
} from "@cubeduel/shared";
import type { DataStore, MatchRecord, SolveRecord, UserRecord } from "../../db/types.js";
import type { ClipStorage } from "../clips/storage.js";
import type { ObservabilityTracker } from "../observability/metrics.js";
import { verifyScanPayloadServerSide } from "../verification/verify.js";

export const MAX_SCRAMBLE_SCAN_ATTEMPTS = 5;

const COLOR_LABELS: Record<CubeColor, string> = {
  W: "White",
  R: "Red",
  G: "Green",
  Y: "Yellow",
  O: "Orange",
  B: "Blue",
};

function generateServerLivenessChallenge(): LivenessChallengeSpec {
  const color = STANDARD_COLORS[crypto.randomInt(0, STANDARD_COLORS.length)]!;
  const templates = [
    `Show the ${COLOR_LABELS[color]} center facing the camera`,
    `Tilt the cube so the ${COLOR_LABELS[color]} face points toward the camera`,
  ];
  const prompt = templates[crypto.randomInt(0, templates.length)]!;
  const delayMs = 600 + crypto.randomInt(0, 1400);
  return {
    id: `live_${crypto.randomBytes(6).toString("hex")}`,
    targetColor: color,
    prompt,
    delayMs,
    issuedAtMs: Date.now(),
  };
}

function medianOf(nums: number[]): number | null {
  if (nums.length === 0) return null;
  const sorted = [...nums].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0
    ? Math.round((sorted[mid - 1]! + sorted[mid]!) / 2)
    : sorted[mid]!;
}

export interface ActiveMatchRoom {
  machine: MatchMachineContext;
  record: MatchRecord;
  userA: UserRecord;
  userB: UserRecord;
  liveStatusA: OpponentLiveStatus;
  liveStatusB: OpponentLiveStatus;
  verificationNonce: string;
  livenessChallengeA: LivenessChallengeSpec;
  livenessChallengeB: LivenessChallengeSpec;
  livenessPassedA: boolean | null;
  livenessPassedB: boolean | null;
  scrambleScanAttemptsA: number;
  scrambleScanAttemptsB: number;
  awaitSolveScanA: boolean;
  awaitSolveScanB: boolean;
  solveScanDoneA: boolean;
  solveScanDoneB: boolean;
  countdownEndsAt: number | null;
  inspectionEndsAt: number | null;
  solveVerifyEndsAt: number | null;
  rematchReqA: boolean;
  rematchReqB: boolean;
  countdownTimer: ReturnType<typeof setTimeout> | null;
}

export interface MatchBroadcaster {
  emitMatchSnapshot(matchId: string, snapshot: MatchSnapshot): void;
  emitMatchWarning(matchId: string, payload: { userId: string; kind: string; message: string; deadlineMs: number }): void;
  emitRematchCreated(userAId: string, userBId: string, newMatchId: string): void;
}

export interface ScanAckResult {
  ok: boolean;
  verifiedState: VerificationState;
  reason?: string | null;
  suspectFaces?: FaceName[];
  attemptsRemaining?: number;
}

export class MatchManager {
  private readonly rooms = new Map<string, ActiveMatchRoom>();
  private readonly userToMatch = new Map<string, string>();
  private readonly sweepInterval: ReturnType<typeof setInterval>;
  private readonly clipStorage?: ClipStorage;
  private readonly retentionDays: number;
  private readonly ratingSystem: "elo" | "glicko2";
  private readonly observability?: ObservabilityTracker;

  constructor(
    private readonly store: DataStore,
    private readonly broadcaster: MatchBroadcaster,
    options?: {
      sweepIntervalMs?: number;
      clipStorage?: ClipStorage;
      retentionDays?: number;
      ratingSystem?: "elo" | "glicko2";
      observability?: ObservabilityTracker;
    }
  ) {
    this.clipStorage = options?.clipStorage;
    this.retentionDays = options?.retentionDays ?? 7;
    this.ratingSystem = options?.ratingSystem ?? "elo";
    this.observability = options?.observability;
    const intervalMs = options?.sweepIntervalMs ?? 1000;
    this.sweepInterval = setInterval(() => {
      void this.sweepTimeouts();
    }, intervalMs);
    this.sweepInterval.unref?.();
  }

  dispose(): void {
    clearInterval(this.sweepInterval);
    for (const room of this.rooms.values()) {
      if (room.countdownTimer) clearTimeout(room.countdownTimer);
    }
  }

  getActiveMatchCount(): number {
    return this.rooms.size;
  }

  getActiveMatchIdForUser(userId: string): string | null {
    return this.userToMatch.get(userId) ?? null;
  }

  async createMatch(
    playerAId: string,
    playerBId: string,
    rematchOfId: string | null = null,
    ranked = true
  ): Promise<MatchSnapshot> {
    const [userA, userB, scramble] = await Promise.all([
      this.store.findUserById(playerAId),
      this.store.findUserById(playerBId),
      generateWca333Scramble(),
    ]);
    if (!userA || !userB) {
      throw new Error("Both match players must exist");
    }

    const record = await this.store.createMatch({
      playerAId,
      playerBId,
      scramble,
      state: "CAMERA_CHECK",
      ranked,
      rematchOfId,
    });

    let machine = createMatchMachine(record.id, playerAId, playerBId, "LOBBY");
    machine = transitionMatchState(machine, "MATCHED");
    machine = transitionMatchState(machine, "CAMERA_CHECK");
    machine.scramble = scramble;

    const room: ActiveMatchRoom = {
      machine,
      record,
      userA,
      userB,
      liveStatusA: "camera_check",
      liveStatusB: "camera_check",
      verificationNonce: crypto.randomBytes(16).toString("hex"),
      livenessChallengeA: generateServerLivenessChallenge(),
      livenessChallengeB: generateServerLivenessChallenge(),
      livenessPassedA: null,
      livenessPassedB: null,
      scrambleScanAttemptsA: 0,
      scrambleScanAttemptsB: 0,
      awaitSolveScanA: false,
      awaitSolveScanB: false,
      solveScanDoneA: false,
      solveScanDoneB: false,
      countdownEndsAt: null,
      inspectionEndsAt: null,
      solveVerifyEndsAt: null,
      rematchReqA: false,
      rematchReqB: false,
      countdownTimer: null,
    };

    this.rooms.set(record.id, room);
    this.userToMatch.set(playerAId, record.id);
    this.userToMatch.set(playerBId, record.id);

    const snapshot = await this.buildSnapshot(room);
    this.broadcaster.emitMatchSnapshot(record.id, snapshot);
    return snapshot;
  }

  async getSnapshot(matchId: string, requesterId?: string): Promise<MatchSnapshot | null> {
    const room = this.rooms.get(matchId);
    if (room) {
      if (requesterId && room.userA.id !== requesterId && room.userB.id !== requesterId) {
        return null;
      }
      return this.buildSnapshot(room);
    }

    const record = await this.store.findMatchById(matchId);
    if (!record) return null;
    if (requesterId && record.playerAId !== requesterId && record.playerBId !== requesterId) {
      return null;
    }

    const [userA, userB, solves] = await Promise.all([
      this.store.findUserById(record.playerAId),
      this.store.findUserById(record.playerBId),
      this.store.listMatchSolves(record.id),
    ]);
    if (!userA || !userB) return null;

    return this.buildPersistedSnapshot(record, userA, userB, solves);
  }

  async markDualCamConnected(matchId: string, userId: string): Promise<MatchSnapshot | null> {
    await this.store.markUserDualCamVerified(userId);
    await this.store.updateMatch(matchId, { dualCamVerified: true });

    const room = this.rooms.get(matchId);
    if (!room) return this.getSnapshot(matchId);

    room.record.dualCamVerified = true;
    if (room.userA.id === userId) room.userA.dualCamVerified = true;
    if (room.userB.id === userId) room.userB.dualCamVerified = true;

    const snapshot = await this.buildSnapshot(room);
    this.broadcaster.emitMatchSnapshot(matchId, snapshot);
    return snapshot;
  }

  async recordLivenessResult(
    matchId: string,
    userId: string,
    input: { challengeId: string; passed: boolean }
  ): Promise<MatchSnapshot> {
    const room = this.requireParticipantRoom(matchId, userId);
    const isA = room.userA.id === userId;
    const expected = isA ? room.livenessChallengeA : room.livenessChallengeB;
    const matchedChallenge = expected.id === input.challengeId;

    if (isA) room.livenessPassedA = matchedChallenge && input.passed;
    else room.livenessPassedB = matchedChallenge && input.passed;

    const snapshot = await this.buildSnapshot(room);
    this.broadcaster.emitMatchSnapshot(matchId, snapshot);
    return snapshot;
  }

  async setCameraReady(matchId: string, userId: string): Promise<MatchSnapshot> {
    const room = this.requireParticipantRoom(matchId, userId);
    if (room.machine.state !== "CAMERA_CHECK") {
      return this.buildSnapshot(room);
    }

    if (room.userA.id === userId) {
      room.machine.playerA.cameraReady = true;
      room.machine.playerA.cameraOffAt = null;
      room.liveStatusA = "scrambling";
    } else {
      room.machine.playerB.cameraReady = true;
      room.machine.playerB.cameraOffAt = null;
      room.liveStatusB = "scrambling";
    }

    if (room.machine.playerA.cameraReady && room.machine.playerB.cameraReady) {
      room.machine = transitionMatchState(room.machine, "SCRAMBLE_ISSUED");
      room.machine = transitionMatchState(room.machine, "SCRAMBLE_VERIFY");
      room.record = await this.store.updateMatch(matchId, { state: "SCRAMBLE_VERIFY" });
    }

    const snapshot = await this.buildSnapshot(room);
    this.broadcaster.emitMatchSnapshot(matchId, snapshot);
    return snapshot;
  }

  async setScrambleReady(matchId: string, userId: string): Promise<MatchSnapshot> {
    const room = this.requireParticipantRoom(matchId, userId);
    if (room.machine.state !== "SCRAMBLE_VERIFY") {
      return this.buildSnapshot(room);
    }

    if (room.userA.id === userId) {
      room.machine.playerA.scrambleVerified = true;
      room.liveStatusA = "ready";
    } else {
      room.machine.playerB.scrambleVerified = true;
      room.liveStatusB = "ready";
    }

    await this.maybeStartInspection(room);
    const snapshot = await this.buildSnapshot(room);
    this.broadcaster.emitMatchSnapshot(matchId, snapshot);
    return snapshot;
  }

  async submitScrambleScan(
    userId: string,
    payload: ScanVerificationPayload
  ): Promise<ScanAckResult> {
    const room = this.requireParticipantRoom(payload.matchId, userId);
    if (room.machine.state !== "SCRAMBLE_VERIFY") {
      return {
        ok: false,
        verifiedState: "REJECTED",
        reason: `Match is in state ${room.machine.state}, not SCRAMBLE_VERIFY.`,
      };
    }

    const isA = room.userA.id === userId;
    const attempts = (isA ? room.scrambleScanAttemptsA : room.scrambleScanAttemptsB) + 1;
    if (isA) room.scrambleScanAttemptsA = attempts;
    else room.scrambleScanAttemptsB = attempts;

    const check = await verifyScanPayloadServerSide({
      payload: { ...payload, kind: "scramble" },
      expectedNonce: room.verificationNonce,
      expectedScramble: room.record.scramble,
      userId,
      store: this.store,
      storage: this.clipStorage,
      retentionDays: this.retentionDays,
    });

    this.observability?.recordVerification(check.accepted, payload.avgFrameMs);

    if (!check.accepted) {
      const remaining = Math.max(0, MAX_SCRAMBLE_SCAN_ATTEMPTS - attempts);
      if (remaining === 0) {
        room.machine = transitionMatchState(room.machine, "DISPUTE");
        room.machine.disputeReason = `${isA ? room.userA.username : room.userB.username} exceeded ${MAX_SCRAMBLE_SCAN_ATTEMPTS} scramble verification attempts.`;
        room.record = await this.store.updateMatch(room.record.id, {
          state: "DISPUTE",
          endedAt: new Date(),
          eloApplied: false,
        });
        this.observability?.recordMatchCompleted(true);
        this.releaseRoomUsers(room);
      }

      const snapshot = await this.buildSnapshot(room);
      this.broadcaster.emitMatchSnapshot(room.record.id, snapshot);
      return {
        ok: false,
        verifiedState: check.verifiedState,
        reason: check.reason,
        suspectFaces: check.suspectFaces,
        attemptsRemaining: remaining,
      };
    }

    if (isA) {
      room.machine.playerA.scrambleVerified = true;
      room.liveStatusA = "ready";
    } else {
      room.machine.playerB.scrambleVerified = true;
      room.liveStatusB = "ready";
    }

    await this.maybeStartInspection(room);
    const snapshot = await this.buildSnapshot(room);
    this.broadcaster.emitMatchSnapshot(room.record.id, snapshot);
    return {
      ok: true,
      verifiedState: "VERIFIED",
      attemptsRemaining: Math.max(0, MAX_SCRAMBLE_SCAN_ATTEMPTS - attempts),
    };
  }

  private async maybeStartInspection(room: ActiveMatchRoom): Promise<void> {
    if (!room.machine.playerA.scrambleVerified || !room.machine.playerB.scrambleVerified) {
      return;
    }
    const now = Date.now();
    room.countdownEndsAt = now + COUNTDOWN_DURATION_MS;
    room.inspectionEndsAt = room.countdownEndsAt + INSPECTION_DURATION_MS;
    room.machine = transitionMatchState(room.machine, "INSPECTION");
    room.machine.playerA.inspectionStartedAt = room.countdownEndsAt;
    room.machine.playerB.inspectionStartedAt = room.countdownEndsAt;
    room.liveStatusA = "inspecting";
    room.liveStatusB = "inspecting";
    room.record = await this.store.updateMatch(room.record.id, { state: "INSPECTION" });
  }

  async updateLiveStatus(
    matchId: string,
    userId: string,
    status: "inspecting" | "solving"
  ): Promise<MatchSnapshot> {
    const room = this.requireParticipantRoom(matchId, userId);
    if (room.machine.state !== "INSPECTION" && room.machine.state !== "SOLVING") {
      return this.buildSnapshot(room);
    }

    const isA = room.userA.id === userId;
    const player = isA ? room.machine.playerA : room.machine.playerB;

    if (status === "solving" && player.submittedPenalty === null) {
      player.solvingStartedAt = Date.now();
      if (isA) room.liveStatusA = "solving";
      else room.liveStatusB = "solving";

      if (room.machine.state === "INSPECTION") {
        room.machine = transitionMatchState(room.machine, "SOLVING");
        room.record = await this.store.updateMatch(matchId, { state: "SOLVING" });
      }
    } else if (status === "inspecting" && player.solvingStartedAt === null) {
      if (isA) room.liveStatusA = "inspecting";
      else room.liveStatusB = "inspecting";
    }

    const snapshot = await this.buildSnapshot(room);
    this.broadcaster.emitMatchSnapshot(matchId, snapshot);
    return snapshot;
  }

  async submitSolve(userId: string, input: SubmitSolveInput): Promise<MatchSnapshot> {
    const room = this.requireParticipantRoom(input.matchId, userId);
    if (
      room.machine.state !== "INSPECTION" &&
      room.machine.state !== "SOLVING" &&
      room.machine.state !== "SOLVE_VERIFY"
    ) {
      throw new Error(`Cannot submit solve while match is in state ${room.machine.state}`);
    }

    const isA = room.userA.id === userId;
    const player = isA ? room.machine.playerA : room.machine.playerB;
    if (player.submittedPenalty !== null) {
      return this.buildSnapshot(room);
    }

    let finalPenalty: SolvePenalty = input.penalty;
    if (input.inspectionElapsedMs !== undefined && finalPenalty !== "DNF") {
      const inspPenalty = evaluateInspectionPenalty(input.inspectionElapsedMs);
      if (inspPenalty === "DNF") {
        finalPenalty = "DNF";
      } else if (inspPenalty === "PLUS_TWO" && finalPenalty === "NONE") {
        finalPenalty = "PLUS_TWO";
      }
    }

    const sanityFlags: string[] = [];
    if (finalPenalty !== "DNF" && input.timeMs !== null && input.timeMs < MIN_PLAUSIBLE_SOLVE_MS) {
      sanityFlags.push("IMPLAUSIBLE_TIME_UNDER_3S");
    }
    if (player.cameraOffAt !== null) {
      sanityFlags.push("CAMERA_OFF_AT_SUBMISSION");
    }

    const historyTimes = await this.store.listUserVerifiedSolveTimes(userId, 20);
    const historicalMedianMs = medianOf(historyTimes);
    const autoManualDiffMs =
      input.autoStopMs !== undefined &&
      input.autoStopMs !== null &&
      input.manualStopMs !== undefined &&
      input.manualStopMs !== null
        ? Math.abs(input.autoStopMs - input.manualStopMs)
        : null;

    const risk = computeSolveRiskScore({
      timeMs: input.timeMs,
      penalty: finalPenalty,
      presenceEvents: input.presenceEvents,
      livenessPassed: isA ? room.livenessPassedA : room.livenessPassedB,
      scrambleScanAttempts: isA ? room.scrambleScanAttemptsA : room.scrambleScanAttemptsB,
      autoManualDiffMs,
      sanityFlags,
      historicalMedianMs,
      historicalCount: historyTimes.length,
      dualCamVerified: room.record.dualCamVerified,
    });

    const combinedFlags = [...new Set([...sanityFlags, ...risk.flags])];
    const needsScan = Boolean(input.awaitSolveScan) && finalPenalty !== "DNF";

    // HIGH risk always goes to DISPUTED immediately; LOW/MEDIUM proceeds or awaits solve scan.
    const verifiedState: VerificationState =
      risk.tier === "HIGH" || sanityFlags.length > 0
        ? "DISPUTED"
        : needsScan
          ? "PENDING"
          : "VERIFIED";

    player.stoppedAt = Date.now();
    player.submittedTimeMs = input.timeMs;
    player.submittedPenalty = finalPenalty;
    player.solveVerified = verifiedState === "VERIFIED";

    if (isA) {
      room.liveStatusA = "finished";
      room.awaitSolveScanA = needsScan;
      room.solveScanDoneA = !needsScan;
    } else {
      room.liveStatusB = "finished";
      room.awaitSolveScanB = needsScan;
      room.solveScanDoneB = !needsScan;
    }

    await this.store.upsertSolve({
      matchId: input.matchId,
      userId,
      timeMs: input.timeMs,
      penalty: finalPenalty,
      verifiedState,
      riskScore: risk.score,
      verificationMeta: {
        sanityFlags: combinedFlags,
        riskTier: risk.tier,
        riskReasons: risk.reasons,
        presenceEvents: input.presenceEvents ?? [],
        timingMode: input.timingMode ?? "manual",
        autoStopMs: input.autoStopMs ?? null,
        manualStopMs: input.manualStopMs ?? null,
        autoStopLatencyFrames: input.autoStopLatencyFrames ?? null,
        autoManualDiffMs,
        livenessPassed: isA ? room.livenessPassedA : room.livenessPassedB,
        inspectionElapsedMs: input.inspectionElapsedMs ?? null,
        clientMeta: input.clientMeta ?? {},
        submittedAtServerMs: player.stoppedAt,
        awaitSolveScan: needsScan,
      },
    });

    const bothSubmitted =
      room.machine.playerA.submittedPenalty !== null &&
      room.machine.playerB.submittedPenalty !== null;

    if (bothSubmitted) {
      const pendingAnyScan =
        (room.awaitSolveScanA && !room.solveScanDoneA) ||
        (room.awaitSolveScanB && !room.solveScanDoneB);

      if (pendingAnyScan) {
        if (room.machine.state === "INSPECTION" || room.machine.state === "SOLVING") {
          room.machine = transitionMatchState(room.machine, "STOPPED");
          room.machine = transitionMatchState(room.machine, "SOLVE_VERIFY");
          room.solveVerifyEndsAt = Date.now() + SOLVE_VERIFY_TIMEOUT_MS;
          room.record = await this.store.updateMatch(input.matchId, { state: "SOLVE_VERIFY" });
        }
      } else {
        await this.finalizeSubmittedMatch(room);
      }
    }

    const snapshot = await this.buildSnapshot(room);
    this.broadcaster.emitMatchSnapshot(input.matchId, snapshot);
    return snapshot;
  }

  async submitSolveScan(
    userId: string,
    payload: ScanVerificationPayload
  ): Promise<ScanAckResult> {
    const room = this.requireParticipantRoom(payload.matchId, userId);
    if (
      room.machine.state !== "INSPECTION" &&
      room.machine.state !== "SOLVING" &&
      room.machine.state !== "STOPPED" &&
      room.machine.state !== "SOLVE_VERIFY"
    ) {
      return {
        ok: false,
        verifiedState: "REJECTED",
        reason: `Cannot submit solved scan in state ${room.machine.state}.`,
      };
    }

    const isA = room.userA.id === userId;
    const solves = await this.store.listMatchSolves(room.record.id);
    const existing = solves.find((s) => s.userId === userId);
    if (!existing) {
      return {
        ok: false,
        verifiedState: "REJECTED",
        reason: "Submit your solve timer before uploading the solved-state scan.",
      };
    }

    const check = await verifyScanPayloadServerSide({
      payload: { ...payload, kind: "solved" },
      expectedNonce: room.verificationNonce,
      expectedScramble: room.record.scramble,
      userId,
      store: this.store,
      storage: this.clipStorage,
      retentionDays: this.retentionDays,
    });

    this.observability?.recordVerification(check.accepted, payload.avgFrameMs);

    const priorFlags = Array.isArray(existing.verificationMeta?.sanityFlags)
      ? (existing.verificationMeta.sanityFlags as string[])
      : [];
    const nextFlags = [...priorFlags];
    if (!check.accepted) {
      nextFlags.push(
        check.verifiedState === "REJECTED"
          ? "SOLVE_SCAN_IMPOSSIBLE_OR_INVALID"
          : "SOLVE_SCAN_UNSOLVED_OR_LOW_CONFIDENCE"
      );
    }

    const presenceEvents = Array.isArray(existing.verificationMeta?.presenceEvents)
      ? (existing.verificationMeta.presenceEvents as NonNullable<SubmitSolveInput["presenceEvents"]>)
      : [];

    const risk = computeSolveRiskScore({
      timeMs: existing.timeMs,
      penalty: existing.penalty,
      presenceEvents,
      livenessPassed: isA ? room.livenessPassedA : room.livenessPassedB,
      scrambleScanAttempts: isA ? room.scrambleScanAttemptsA : room.scrambleScanAttemptsB,
      minFaceConfidence: check.minFaceConfidence,
      autoManualDiffMs:
        typeof existing.verificationMeta?.autoManualDiffMs === "number"
          ? existing.verificationMeta.autoManualDiffMs
          : null,
      sanityFlags: nextFlags,
      dualCamVerified: room.record.dualCamVerified,
    });

    // LOW -> verified; MEDIUM -> passes automated review if solved scan passed & no cube swap; HIGH -> DISPUTED.
    const nextVerifiedState: VerificationState =
      existing.verifiedState === "DISPUTED" ||
      risk.tier === "HIGH" ||
      !check.accepted
        ? "DISPUTED"
        : "VERIFIED";

    await this.store.upsertSolve({
      matchId: room.record.id,
      userId,
      timeMs: existing.timeMs,
      penalty: existing.penalty,
      verifiedState: nextVerifiedState,
      riskScore: Math.max(existing.riskScore, risk.score),
      verificationMeta: {
        ...existing.verificationMeta,
        sanityFlags: [...new Set([...nextFlags, ...risk.flags])],
        riskTier: risk.tier,
        riskReasons: risk.reasons,
        solveScan: {
          facelets: payload.facelets,
          perFaceConfidence: payload.perFaceConfidence,
          minFaceConfidence: check.minFaceConfidence,
          meanFaceConfidence: check.meanFaceConfidence,
          avgFrameMs: payload.avgFrameMs ?? null,
          timestampMs: payload.timestampMs,
          signature: payload.signature,
          keyframeClipIds: check.keyframeClipIds,
          serverReason: check.reason,
        },
      },
    });

    if (isA) {
      room.solveScanDoneA = true;
      room.machine.playerA.solveVerified = nextVerifiedState === "VERIFIED";
    } else {
      room.solveScanDoneB = true;
      room.machine.playerB.solveVerified = nextVerifiedState === "VERIFIED";
    }

    const bothSubmitted =
      room.machine.playerA.submittedPenalty !== null &&
      room.machine.playerB.submittedPenalty !== null;
    const bothScansDone = room.solveScanDoneA && room.solveScanDoneB;

    if (bothSubmitted && bothScansDone) {
      await this.finalizeSubmittedMatch(room);
    }

    const snapshot = await this.buildSnapshot(room);
    this.broadcaster.emitMatchSnapshot(room.record.id, snapshot);
    return {
      ok: check.accepted && nextVerifiedState === "VERIFIED",
      verifiedState: nextVerifiedState,
      reason: check.reason ?? (risk.reasons[0] ?? null),
      suspectFaces: check.suspectFaces,
    };
  }

  async setCameraActive(matchId: string, userId: string, active: boolean): Promise<MatchSnapshot> {
    const room = this.requireParticipantRoom(matchId, userId);
    const isA = room.userA.id === userId;
    const player = isA ? room.machine.playerA : room.machine.playerB;

    if (active) {
      player.cameraOffAt = null;
    } else if (
      room.machine.state !== "RESULT" &&
      room.machine.state !== "ABANDONED" &&
      room.machine.state !== "DISPUTE"
    ) {
      if (player.cameraOffAt === null) {
        player.cameraOffAt = Date.now();
        this.broadcaster.emitMatchWarning(matchId, {
          userId,
          kind: "CAMERA_OFF",
          message: `${isA ? room.userA.username : room.userB.username}'s camera stopped. Resume within 15 seconds to avoid forfeit.`,
          deadlineMs: player.cameraOffAt + CAMERA_OFF_FORFEIT_MS,
        });
      }
    }

    const snapshot = await this.buildSnapshot(room);
    this.broadcaster.emitMatchSnapshot(matchId, snapshot);
    return snapshot;
  }

  async handleDisconnect(userId: string): Promise<void> {
    const matchId = this.userToMatch.get(userId);
    if (!matchId) return;
    const room = this.rooms.get(matchId);
    if (!room) return;
    if (
      room.machine.state === "RESULT" ||
      room.machine.state === "ABANDONED" ||
      room.machine.state === "DISPUTE"
    ) {
      return;
    }

    const isA = room.userA.id === userId;
    const player = isA ? room.machine.playerA : room.machine.playerB;
    if (player.disconnectedAt === null) {
      player.disconnectedAt = Date.now();
      if (isA) room.liveStatusA = "disconnected";
      else room.liveStatusB = "disconnected";

      this.broadcaster.emitMatchWarning(matchId, {
        userId,
        kind: "DISCONNECT",
        message: `${isA ? room.userA.username : room.userB.username} disconnected. Forfeit in 30 seconds unless they reconnect or both agree to rematch.`,
        deadlineMs: player.disconnectedAt + DISCONNECT_FORFEIT_MS,
      });

      const snapshot = await this.buildSnapshot(room);
      this.broadcaster.emitMatchSnapshot(matchId, snapshot);
    }
  }

  async handleReconnect(userId: string): Promise<MatchSnapshot | null> {
    const matchId = this.userToMatch.get(userId);
    if (!matchId) return null;
    const room = this.rooms.get(matchId);
    if (!room) return null;

    const isA = room.userA.id === userId;
    const player = isA ? room.machine.playerA : room.machine.playerB;
    if (player.disconnectedAt !== null) {
      player.disconnectedAt = null;
      const restoredStatus: OpponentLiveStatus =
        room.machine.state === "CAMERA_CHECK"
          ? "camera_check"
          : room.machine.state === "SCRAMBLE_VERIFY"
            ? player.scrambleVerified
              ? "ready"
              : "scrambling"
            : player.submittedPenalty !== null
              ? "finished"
              : player.solvingStartedAt !== null
                ? "solving"
                : "inspecting";
      if (isA) room.liveStatusA = restoredStatus;
      else room.liveStatusB = restoredStatus;

      const snapshot = await this.buildSnapshot(room);
      this.broadcaster.emitMatchSnapshot(matchId, snapshot);
      return snapshot;
    }

    return this.buildSnapshot(room);
  }

  async agreeDisconnectRematch(matchId: string, userId: string): Promise<MatchSnapshot> {
    const room = this.requireParticipantRoom(matchId, userId);
    if (room.userA.id === userId) {
      room.machine.playerA.agreedRematchOnDisconnect = true;
    } else {
      room.machine.playerB.agreedRematchOnDisconnect = true;
    }

    const snapshot = await this.buildSnapshot(room);
    this.broadcaster.emitMatchSnapshot(matchId, snapshot);
    return snapshot;
  }

  async requestRematch(
    matchId: string,
    userId: string
  ): Promise<{ snapshot: MatchSnapshot; newMatchId: string | null }> {
    const room = this.requireParticipantRoom(matchId, userId);
    if (room.machine.state !== "RESULT" && room.machine.state !== "ABANDONED") {
      return { snapshot: await this.buildSnapshot(room), newMatchId: null };
    }

    if (room.userA.id === userId) {
      room.rematchReqA = true;
    } else {
      room.rematchReqB = true;
    }

    if (room.rematchReqA && room.rematchReqB) {
      const next = await this.createMatch(
        room.userA.id,
        room.userB.id,
        matchId,
        room.record.ranked
      );
      this.broadcaster.emitRematchCreated(room.userA.id, room.userB.id, next.matchId);
      return { snapshot: next, newMatchId: next.matchId };
    }

    const snapshot = await this.buildSnapshot(room);
    this.broadcaster.emitMatchSnapshot(matchId, snapshot);
    return { snapshot, newMatchId: null };
  }

  async sweepTimeouts(nowMs = Date.now()): Promise<void> {
    for (const room of this.rooms.values()) {
      if (
        room.machine.state === "RESULT" ||
        room.machine.state === "ABANDONED" ||
        room.machine.state === "DISPUTE"
      ) {
        continue;
      }

      if (
        room.machine.state === "SOLVE_VERIFY" &&
        room.solveVerifyEndsAt !== null &&
        nowMs >= room.solveVerifyEndsAt
      ) {
        const solves = await this.store.listMatchSolves(room.record.id);
        for (const s of solves) {
          if (s.verifiedState === "PENDING") {
            const flags = Array.isArray(s.verificationMeta?.sanityFlags)
              ? [...(s.verificationMeta.sanityFlags as string[]), "SOLVE_SCAN_TIMEOUT"]
              : ["SOLVE_SCAN_TIMEOUT"];
            await this.store.upsertSolve({
              matchId: room.record.id,
              userId: s.userId,
              timeMs: s.timeMs,
              penalty: s.penalty,
              verifiedState: "DISPUTED",
              riskScore: Math.max(s.riskScore, 75),
              verificationMeta: { ...s.verificationMeta, sanityFlags: flags },
            });
          }
        }
        room.solveScanDoneA = true;
        room.solveScanDoneB = true;
        await this.finalizeSubmittedMatch(room);
        const snapshot = await this.buildSnapshot(room);
        this.broadcaster.emitMatchSnapshot(room.record.id, snapshot);
        continue;
      }

      const afterDisconnect = evaluateDisconnectTimeout(room.machine, nowMs);
      if (afterDisconnect !== room.machine) {
        room.machine = afterDisconnect;
        await this.persistTimeoutResolution(room, "DISCONNECT_FORFEIT");
        continue;
      }

      const afterCamera = evaluateCameraOffTimeout(room.machine, nowMs);
      if (afterCamera !== room.machine) {
        room.machine = afterCamera;
        await this.persistTimeoutResolution(room, "CAMERA_OFF_FORFEIT");
      }
    }
  }

  private async persistTimeoutResolution(room: ActiveMatchRoom, reason: string): Promise<void> {
    const matchId = room.record.id;
    if (room.machine.state === "ABANDONED") {
      room.record = await this.store.updateMatch(matchId, {
        state: "ABANDONED",
        endedAt: new Date(),
      });
      this.releaseRoomUsers(room);
      const snapshot = await this.buildSnapshot(room);
      this.broadcaster.emitMatchSnapshot(matchId, snapshot);
      return;
    }

    const forfeitedUserId = room.machine.forfeitedByUserId;
    if (!forfeitedUserId) return;

    const winnerId = forfeitedUserId === room.userA.id ? room.userB.id : room.userA.id;
    await Promise.all([
      this.store.upsertSolve({
        matchId,
        userId: forfeitedUserId,
        timeMs: null,
        penalty: "DNF",
        verifiedState: "VERIFIED",
        riskScore: 0,
        verificationMeta: { sanityFlags: [reason] },
      }),
      this.store.upsertSolve({
        matchId,
        userId: winnerId,
        timeMs: 0,
        penalty: "NONE",
        verifiedState: "VERIFIED",
        riskScore: 0,
        verificationMeta: { sanityFlags: ["OPPONENT_FORFEIT"] },
      }),
    ]);

    if (!room.record.ranked) {
      room.record = await this.store.updateMatch(matchId, {
        state: "RESULT",
        endedAt: new Date(),
        winnerId,
        eloDeltaA: 0,
        eloDeltaB: 0,
        eloApplied: false,
      });
      await this.store.incrementUnrankedGames(winnerId);
      this.observability?.recordMatchCompleted(false);
      await this.refreshRoomUsersAndRecord(room);
      this.releaseRoomUsers(room);
      const snapshot = await this.buildSnapshot(room);
      this.broadcaster.emitMatchSnapshot(matchId, snapshot);
      return;
    }

    const [freshA, freshB] = await Promise.all([
      this.store.findUserById(room.userA.id),
      this.store.findUserById(room.userB.id),
    ]);
    if (!freshA || !freshB) return;

    const eloResult = calculateMatchElo(
      { id: freshA.id, elo: freshA.elo, gamesPlayed: freshA.gamesPlayed },
      { id: freshB.id, elo: freshB.elo, gamesPlayed: freshB.gamesPlayed },
      {
        timeMs: forfeitedUserId === freshA.id ? null : 0,
        penalty: forfeitedUserId === freshA.id ? "DNF" : "NONE",
        verifiedState: "VERIFIED",
      },
      {
        timeMs: forfeitedUserId === freshB.id ? null : 0,
        penalty: forfeitedUserId === freshB.id ? "DNF" : "NONE",
        verifiedState: "VERIFIED",
      }
    );

    await this.store.applyMatchEloTransaction({
      matchId,
      winnerId: eloResult.winnerId,
      playerAId: freshA.id,
      playerBId: freshB.id,
      eloDeltaA: eloResult.eloDeltaA,
      eloDeltaB: eloResult.eloDeltaB,
      reason: "FORFEIT",
    });

    this.observability?.recordMatchCompleted(false);
    await this.refreshRoomUsersAndRecord(room);
    this.releaseRoomUsers(room);
    const snapshot = await this.buildSnapshot(room);
    this.broadcaster.emitMatchSnapshot(matchId, snapshot);
  }

  private async finalizeSubmittedMatch(room: ActiveMatchRoom): Promise<void> {
    const matchId = room.record.id;
    if (room.machine.state === "INSPECTION" || room.machine.state === "SOLVING") {
      room.machine = transitionMatchState(room.machine, "STOPPED");
      room.machine = transitionMatchState(room.machine, "SOLVE_VERIFY");
    } else if (room.machine.state === "STOPPED") {
      room.machine = transitionMatchState(room.machine, "SOLVE_VERIFY");
    }

    const [freshA, freshB, solves] = await Promise.all([
      this.store.findUserById(room.userA.id),
      this.store.findUserById(room.userB.id),
      this.store.listMatchSolves(matchId),
    ]);
    if (!freshA || !freshB) return;

    const solveA = solves.find((s) => s.userId === freshA.id);
    const solveB = solves.find((s) => s.userId === freshB.id);
    if (!solveA || !solveB) return;

    const anyNotVerified =
      solveA.verifiedState !== "VERIFIED" || solveB.verifiedState !== "VERIFIED";

    if (anyNotVerified) {
      room.machine = transitionMatchState(room.machine, "DISPUTE");
      const maxRisk = Math.max(solveA.riskScore, solveB.riskScore);
      room.machine.disputeReason = `Anti-cheat / verification flagged a solve (risk score ${maxRisk}/100). Rating is held pending admin review.`;
      room.record = await this.store.updateMatch(matchId, {
        state: "DISPUTE",
        endedAt: new Date(),
        eloApplied: false,
      });
      const flaggedUser = solveA.verifiedState !== "VERIFIED" ? freshA.username : freshB.username;
      await this.store.createReport({
        matchId,
        reporterId: solveA.verifiedState !== "VERIFIED" ? freshB.id : freshA.id,
        reason: `Automatic high-risk verification dispute on ${flaggedUser}'s solve (risk ${maxRisk}/100).`,
      });
      this.observability?.recordMatchCompleted(true);
      this.releaseRoomUsers(room);
      return;
    }

    // Determine winner without touching ratings for Unranked 1v1 matches.
    const effA = getEffectiveTimeMs(solveA.timeMs, solveA.penalty);
    const effB = getEffectiveTimeMs(solveB.timeMs, solveB.penalty);
    let unrankedWinner: string | null = null;
    if (effA !== null && effB === null) unrankedWinner = freshA.id;
    else if (effB !== null && effA === null) unrankedWinner = freshB.id;
    else if (effA !== null && effB !== null && effA !== effB) {
      unrankedWinner = effA < effB ? freshA.id : freshB.id;
    }

    if (!room.record.ranked) {
      room.machine = transitionMatchState(room.machine, "RESULT");
      room.record = await this.store.updateMatch(matchId, {
        state: "RESULT",
        endedAt: new Date(),
        winnerId: unrankedWinner,
        eloDeltaA: 0,
        eloDeltaB: 0,
        eloApplied: false,
      });
      await Promise.all([
        this.store.incrementUnrankedGames(freshA.id),
        this.store.incrementUnrankedGames(freshB.id),
        this.recomputeUserAverageTime(freshA.id),
        this.recomputeUserAverageTime(freshB.id),
      ]);
      this.observability?.recordMatchCompleted(false);
      await this.refreshRoomUsersAndRecord(room);
      this.releaseRoomUsers(room);
      return;
    }

    room.machine = transitionMatchState(room.machine, "RESULT");

    if (this.ratingSystem === "glicko2") {
      const g2 = calculateMatchGlicko2(
        {
          id: freshA.id,
          rating: freshA.elo,
          rd: freshA.ratingDeviation,
          volatility: freshA.ratingVolatility,
        },
        {
          id: freshB.id,
          rating: freshB.elo,
          rd: freshB.ratingDeviation,
          volatility: freshB.ratingVolatility,
        },
        { timeMs: solveA.timeMs, penalty: solveA.penalty, verifiedState: solveA.verifiedState },
        { timeMs: solveB.timeMs, penalty: solveB.penalty, verifiedState: solveB.verifiedState }
      );
      await this.store.applyMatchEloTransaction({
        matchId,
        winnerId: g2.winnerId,
        playerAId: freshA.id,
        playerBId: freshB.id,
        eloDeltaA: g2.playerA.delta,
        eloDeltaB: g2.playerB.delta,
        newRdA: g2.playerA.newRd,
        newRdB: g2.playerB.newRd,
        newVolatilityA: g2.playerA.newVolatility,
        newVolatilityB: g2.playerB.newVolatility,
        reason: "MATCH_RESULT_GLICKO2",
      });
    } else {
      const eloResult = calculateMatchElo(
        { id: freshA.id, elo: freshA.elo, gamesPlayed: freshA.gamesPlayed },
        { id: freshB.id, elo: freshB.elo, gamesPlayed: freshB.gamesPlayed },
        { timeMs: solveA.timeMs, penalty: solveA.penalty, verifiedState: solveA.verifiedState },
        { timeMs: solveB.timeMs, penalty: solveB.penalty, verifiedState: solveB.verifiedState }
      );
      await this.store.applyMatchEloTransaction({
        matchId,
        winnerId: eloResult.winnerId,
        playerAId: freshA.id,
        playerBId: freshB.id,
        eloDeltaA: eloResult.eloDeltaA,
        eloDeltaB: eloResult.eloDeltaB,
        reason: "MATCH_RESULT",
      });
    }

    await Promise.all([
      this.recomputeUserAverageTime(freshA.id),
      this.recomputeUserAverageTime(freshB.id),
    ]);
    this.observability?.recordMatchCompleted(false);
    await this.refreshRoomUsersAndRecord(room);
    this.releaseRoomUsers(room);
  }

  private async recomputeUserAverageTime(userId: string): Promise<void> {
    const recent = await this.store.listUserVerifiedSolveTimes(userId, 12);
    if (recent.length === 0) return;
    const mean = Math.round(recent.reduce((sum, v) => sum + v, 0) / recent.length);
    await this.store.updateUserAverageTime(userId, mean);
  }

  private async refreshRoomUsersAndRecord(room: ActiveMatchRoom): Promise<void> {
    const [record, userA, userB] = await Promise.all([
      this.store.findMatchById(room.record.id),
      this.store.findUserById(room.userA.id),
      this.store.findUserById(room.userB.id),
    ]);
    if (record) room.record = record;
    if (userA) room.userA = userA;
    if (userB) room.userB = userB;
  }

  private releaseRoomUsers(room: ActiveMatchRoom): void {
    if (this.userToMatch.get(room.userA.id) === room.record.id) {
      this.userToMatch.delete(room.userA.id);
    }
    if (this.userToMatch.get(room.userB.id) === room.record.id) {
      this.userToMatch.delete(room.userB.id);
    }
  }

  private requireParticipantRoom(matchId: string, userId: string): ActiveMatchRoom {
    const room = this.rooms.get(matchId);
    if (!room) {
      throw new Error("Active match room not found");
    }
    if (room.userA.id !== userId && room.userB.id !== userId) {
      throw new Error("You are not a participant in this match");
    }
    return room;
  }

  private async buildSnapshot(room: ActiveMatchRoom): Promise<MatchSnapshot> {
    const revealSolves =
      room.machine.state === "RESULT" ||
      room.machine.state === "DISPUTE" ||
      room.machine.state === "ABANDONED";

    const solves = revealSolves
      ? (await this.store.listMatchSolves(room.record.id)).map(toSolveSummary)
      : null;

    const showScramble = room.machine.state !== "CAMERA_CHECK" && room.machine.state !== "MATCHED";

    return {
      matchId: room.record.id,
      ranked: room.record.ranked,
      dualCamVerified: room.record.dualCamVerified,
      state: room.machine.state,
      scramble: showScramble ? room.record.scramble : null,
      startedAt: room.record.startedAt.toISOString(),
      endedAt: room.record.endedAt?.toISOString() ?? null,
      countdownEndsAt: room.countdownEndsAt,
      inspectionEndsAt: room.inspectionEndsAt,
      solveVerifyEndsAt: room.solveVerifyEndsAt,
      verificationNonce: room.verificationNonce,
      livenessChallengeA: room.livenessChallengeA,
      livenessChallengeB: room.livenessChallengeB,
      winnerId: room.record.winnerId,
      eloDeltaA: room.record.eloDeltaA,
      eloDeltaB: room.record.eloDeltaB,
      eloApplied: room.record.eloApplied,
      playerA: buildPlayerView(
        room.userA,
        room.machine.playerA.cameraReady,
        room.livenessPassedA === true,
        room.machine.playerA.scrambleVerified,
        room.scrambleScanAttemptsA,
        room.solveScanDoneA && room.machine.playerA.solveVerified,
        room.liveStatusA,
        room.machine.playerA.disconnectedAt,
        room.machine.playerA.cameraOffAt,
        room.rematchReqA
      ),
      playerB: buildPlayerView(
        room.userB,
        room.machine.playerB.cameraReady,
        room.livenessPassedB === true,
        room.machine.playerB.scrambleVerified,
        room.scrambleScanAttemptsB,
        room.solveScanDoneB && room.machine.playerB.solveVerified,
        room.liveStatusB,
        room.machine.playerB.disconnectedAt,
        room.machine.playerB.cameraOffAt,
        room.rematchReqB
      ),
      solves,
      disputeReason: room.machine.disputeReason,
    };
  }

  private buildPersistedSnapshot(
    record: MatchRecord,
    userA: UserRecord,
    userB: UserRecord,
    solves: SolveRecord[]
  ): MatchSnapshot {
    return {
      matchId: record.id,
      ranked: record.ranked,
      dualCamVerified: record.dualCamVerified,
      state: record.state,
      scramble: record.scramble,
      startedAt: record.startedAt.toISOString(),
      endedAt: record.endedAt?.toISOString() ?? null,
      countdownEndsAt: null,
      inspectionEndsAt: null,
      solveVerifyEndsAt: null,
      verificationNonce: null,
      livenessChallengeA: null,
      livenessChallengeB: null,
      winnerId: record.winnerId,
      eloDeltaA: record.eloDeltaA,
      eloDeltaB: record.eloDeltaB,
      eloApplied: record.eloApplied,
      playerA: buildPlayerView(userA, true, true, true, 0, true, "finished", null, null, false),
      playerB: buildPlayerView(userB, true, true, true, 0, true, "finished", null, null, false),
      solves: solves.map(toSolveSummary),
      disputeReason: record.state === "DISPUTE" ? "Match is under moderation review." : null,
    };
  }
}

function buildPlayerView(
  user: UserRecord,
  cameraReady: boolean,
  livenessPassed: boolean,
  scrambleReady: boolean,
  scrambleScanAttempts: number,
  solveVerified: boolean,
  liveStatus: OpponentLiveStatus,
  disconnectedAt: number | null,
  cameraOffAt: number | null,
  rematchRequested: boolean
): PlayerMatchView {
  return {
    userId: user.id,
    username: user.username,
    elo: user.elo,
    gamesPlayed: user.gamesPlayed,
    unrankedGamesPlayed: user.unrankedGamesPlayed,
    averageTimeMs: user.averageTimeMs,
    dualCamVerified: user.dualCamVerified,
    cameraReady,
    livenessPassed,
    scrambleReady,
    scrambleScanAttempts,
    solveVerified,
    liveStatus,
    disconnectedAt,
    cameraOffAt,
    rematchRequested,
  };
}

function toSolveSummary(solve: SolveRecord): SolveSummary {
  const flagsRaw = solve.verificationMeta?.sanityFlags;
  const sanityFlags = Array.isArray(flagsRaw)
    ? flagsRaw.filter((x): x is string => typeof x === "string")
    : [];

  return {
    userId: solve.userId,
    timeMs: solve.timeMs,
    penalty: solve.penalty,
    effectiveTimeMs: getEffectiveTimeMs(solve.timeMs, solve.penalty),
    verifiedState: solve.verifiedState,
    sanityFlags,
    riskScore: solve.riskScore,
  };
}
