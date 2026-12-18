import type { FastifyReply, FastifyRequest } from "fastify";
import type { PublicUser } from "@cubeduel/shared";
import type { DataStore, UserRecord } from "../../db/types.js";
import { SESSION_COOKIE_NAME, verifySessionToken } from "./jwt.js";

export interface AuthenticatedContext {
  user: UserRecord;
}

export function toPublicUser(user: UserRecord): PublicUser {
  return {
    id: user.id,
    username: user.username,
    elo: user.elo,
    gamesPlayed: user.gamesPlayed,
    unrankedGamesPlayed: user.unrankedGamesPlayed,
    averageTimeMs: user.averageTimeMs,
    ratingDeviation: user.ratingDeviation,
    ratingVolatility: user.ratingVolatility,
    dualCamVerified: user.dualCamVerified,
    cameraConsentAt: user.cameraConsentAt ? user.cameraConsentAt.toISOString() : null,
    role: user.role,
    status: user.status,
    createdAt: user.createdAt.toISOString(),
  };
}

export async function authenticateRequest(
  request: FastifyRequest,
  store: DataStore,
  jwtSecret: string
): Promise<UserRecord | null> {
  const cookieToken = request.cookies?.[SESSION_COOKIE_NAME];
  if (!cookieToken) {
    return null;
  }
  const payload = verifySessionToken(cookieToken, jwtSecret);
  if (!payload) {
    return null;
  }
  const user = await store.findUserById(payload.sub);
  if (!user || user.status !== "ACTIVE") {
    return null;
  }
  return user;
}

export function createAuthGuards(store: DataStore, jwtSecret: string) {
  async function requireUser(request: FastifyRequest, reply: FastifyReply): Promise<UserRecord | null> {
    const user = await authenticateRequest(request, store, jwtSecret);
    if (!user) {
      await reply.code(401).send({ error: "Authentication required" });
      return null;
    }
    return user;
  }

  async function requireAdmin(request: FastifyRequest, reply: FastifyReply): Promise<UserRecord | null> {
    const user = await requireUser(request, reply);
    if (!user) return null;
    if (user.role !== "ADMIN") {
      await reply.code(403).send({ error: "Admin access required" });
      return null;
    }
    return user;
  }

  return { requireUser, requireAdmin };
}
