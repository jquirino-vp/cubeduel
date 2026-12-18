import { describe, expect, it } from "vitest";
import { MATCH_STATES } from "../src/types.js";
import {
  ALLOWED_TRANSITIONS,
  CAMERA_OFF_FORFEIT_MS,
  DISCONNECT_FORFEIT_MS,
  InvalidTransitionError,
  canTransition,
  createMatchMachine,
  evaluateCameraOffTimeout,
  evaluateDisconnectTimeout,
  evaluateInspectionPenalty,
  transitionMatchState,
} from "../src/stateMachine.js";

describe("Match state machine", () => {
  it("validates every legal and illegal transition in the full state matrix", () => {
    for (const from of MATCH_STATES) {
      const legalTargets = ALLOWED_TRANSITIONS[from];
      for (const to of MATCH_STATES) {
        const ctx = createMatchMachine("m1", "u1", "u2", from);
        if (legalTargets.includes(to)) {
          expect(canTransition(from, to)).toBe(true);
          const next = transitionMatchState(ctx, to);
          expect(next.state).toBe(to);
        } else {
          expect(canTransition(from, to)).toBe(false);
          expect(() => transitionMatchState(ctx, to)).toThrow(InvalidTransitionError);
        }
      }
    }
  });

  it("walks the complete normal match lifecycle cleanly", () => {
    const path = [
      "MATCHED",
      "CAMERA_CHECK",
      "SCRAMBLE_ISSUED",
      "SCRAMBLE_VERIFY",
      "INSPECTION",
      "SOLVING",
      "STOPPED",
      "SOLVE_VERIFY",
      "RESULT",
    ] as const;

    let ctx = createMatchMachine("m1", "u1", "u2", "LOBBY");
    for (const next of path) {
      ctx = transitionMatchState(ctx, next);
      expect(ctx.state).toBe(next);
    }
  });

  it("forfeits a player disconnected longer than 30s unless both agree to rematch", () => {
    let ctx = createMatchMachine("m1", "u1", "u2", "SOLVING");
    ctx.playerA.disconnectedAt = 1_000;

    // Under 30s -> still solving
    const before = evaluateDisconnectTimeout(ctx, 1_000 + DISCONNECT_FORFEIT_MS - 1);
    expect(before.state).toBe("SOLVING");
    expect(before.forfeitedByUserId).toBeNull();

    // At 30s -> forfeit to RESULT
    const forfeited = evaluateDisconnectTimeout(ctx, 1_000 + DISCONNECT_FORFEIT_MS);
    expect(forfeited.state).toBe("RESULT");
    expect(forfeited.forfeitedByUserId).toBe("u1");

    // Mutual rematch override -> ABANDONED cleanly without forfeit
    const rematchCtx = createMatchMachine("m2", "u1", "u2", "SOLVING");
    rematchCtx.playerA.disconnectedAt = 1_000;
    rematchCtx.playerA.agreedRematchOnDisconnect = true;
    rematchCtx.playerB.agreedRematchOnDisconnect = true;
    const aborted = evaluateDisconnectTimeout(rematchCtx, 1_000 + DISCONNECT_FORFEIT_MS);
    expect(aborted.state).toBe("ABANDONED");
    expect(aborted.rematchAborted).toBe(true);
    expect(aborted.forfeitedByUserId).toBeNull();
  });

  it("forfeits a player whose camera stays off for 15s during an active match", () => {
    const ctx = createMatchMachine("m1", "u1", "u2", "INSPECTION");
    ctx.playerB.cameraOffAt = 5_000;

    const warningWindow = evaluateCameraOffTimeout(ctx, 5_000 + CAMERA_OFF_FORFEIT_MS - 100);
    expect(warningWindow.state).toBe("INSPECTION");

    const forfeited = evaluateCameraOffTimeout(ctx, 5_000 + CAMERA_OFF_FORFEIT_MS);
    expect(forfeited.state).toBe("RESULT");
    expect(forfeited.forfeitedByUserId).toBe("u2");
  });

  it("computes WCA inspection penalties (+2 above 15s, DNF above 17s)", () => {
    expect(evaluateInspectionPenalty(12_000)).toBe("NONE");
    expect(evaluateInspectionPenalty(15_000)).toBe("NONE");
    expect(evaluateInspectionPenalty(15_001)).toBe("PLUS_TWO");
    expect(evaluateInspectionPenalty(17_000)).toBe("PLUS_TWO");
    expect(evaluateInspectionPenalty(17_001)).toBe("DNF");
  });
});
