import { z } from "zod";

export const registerSchema = z.object({
  email: z.string().trim().email("Enter a valid email address").max(255),
  username: z
    .string()
    .trim()
    .min(3, "Username must be at least 3 characters")
    .max(24, "Username must be at most 24 characters")
    .regex(/^[a-zA-Z0-9_-]+$/, "Username may contain only letters, numbers, underscores, and hyphens"),
  password: z
    .string()
    .min(8, "Password must be at least 8 characters")
    .max(128, "Password must be at most 128 characters"),
});

export const loginSchema = z.object({
  email: z.string().trim().email("Enter a valid email address"),
  password: z.string().min(1, "Password is required"),
});

export const presenceFlagEventSchema = z.object({
  type: z.enum(["ABSENCE_OVER_1_5S", "CUBE_SWAP_SUSPECTED", "HAND_OCCLUSION"]),
  timestampMs: z.number().int(),
  durationMs: z.number().min(0).max(600_000),
  details: z.string().max(300).optional(),
});

export const submitSolveSchema = z.object({
  matchId: z.string().min(1),
  timeMs: z.number().int().min(0).max(600_000).nullable(),
  penalty: z.enum(["NONE", "PLUS_TWO", "DNF"]).default("NONE"),
  inspectionElapsedMs: z.number().int().min(0).max(120_000).optional(),
  awaitSolveScan: z.boolean().optional().default(false),
  timingMode: z.enum(["manual", "auto"]).optional().default("manual"),
  autoStopMs: z.number().int().min(0).max(600_000).nullable().optional(),
  manualStopMs: z.number().int().min(0).max(600_000).nullable().optional(),
  autoStopLatencyFrames: z.number().int().min(0).max(120).optional(),
  presenceEvents: z.array(presenceFlagEventSchema).max(100).optional().default([]),
  clientMeta: z
    .object({
      startedAtEpochMs: z.number().optional(),
      stoppedAtEpochMs: z.number().optional(),
      inputMethod: z.enum(["keyboard", "touch", "auto"]).optional(),
    })
    .optional(),
});

export const queueJoinSchema = z.object({
  ranked: z.boolean().optional().default(true),
});

export const livenessResultSchema = z.object({
  matchId: z.string().min(1),
  challengeId: z.string().min(1),
  passed: z.boolean(),
  observedColor: z.enum(["W", "R", "G", "Y", "O", "B"]).nullable(),
  confidence: z.number().min(0).max(1),
});

export const createReportSchema = z.object({
  matchId: z.string().min(1),
  reason: z.string().trim().min(5, "Describe what happened (at least 5 characters)").max(1000),
});

export const adminResolveReportSchema = z.object({
  decision: z.enum(["VALID", "INVALID", "DISMISSED"]),
  resolution: z.string().trim().min(3).max(1000),
  reverseElo: z.boolean().optional().default(false),
  banUserId: z.string().min(1).optional(),
});

export const cameraStateEventSchema = z.object({
  matchId: z.string().min(1),
  active: z.boolean(),
});

export const matchActionSchema = z.object({
  matchId: z.string().min(1),
});

export const playerStatusUpdateSchema = z.object({
  matchId: z.string().min(1),
  status: z.enum(["inspecting", "solving"]),
});

export const scanKeyframeSchema = z.object({
  face: z.enum(["U", "R", "F", "D", "L", "B"]),
  dataUrl: z.string().max(120_000),
  capturedAtMs: z.number().int(),
});

export const scanVerificationPayloadSchema = z.object({
  matchId: z.string().min(1),
  kind: z.enum(["scramble", "solved"]),
  facelets: z.string().length(54, "Facelet string must be exactly 54 characters"),
  perFaceConfidence: z.object({
    U: z.number().min(0).max(1),
    R: z.number().min(0).max(1),
    F: z.number().min(0).max(1),
    D: z.number().min(0).max(1),
    L: z.number().min(0).max(1),
    B: z.number().min(0).max(1),
  }),
  avgFrameMs: z.number().min(0).max(5000).optional(),
  timestampMs: z.number().int(),
  nonce: z.string().min(8).max(128),
  signature: z.string().min(16).max(128),
  keyframes: z.array(scanKeyframeSchema).max(6).default([]),
});

export const practiceVerifySchema = z.object({
  kind: z.enum(["scramble", "solved"]),
  scramble: z.string().optional(),
  facelets: z.string().length(54),
});

export type RegisterInput = z.infer<typeof registerSchema>;
export type LoginInput = z.infer<typeof loginSchema>;
export type SubmitSolveInput = z.infer<typeof submitSolveSchema>;
export type CreateReportInput = z.infer<typeof createReportSchema>;
export type AdminResolveReportInput = z.infer<typeof adminResolveReportSchema>;
export type ScanVerificationPayload = z.infer<typeof scanVerificationPayloadSchema>;
