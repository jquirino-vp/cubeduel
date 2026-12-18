import type { FastifyInstance } from "fastify";
import { createReportSchema } from "@cubeduel/shared";
import type { DataStore } from "../../db/types.js";
import { createAuthGuards } from "../auth/guard.js";

export function registerReportRoutes(
  app: FastifyInstance,
  store: DataStore,
  jwtSecret: string
): void {
  const { requireUser } = createAuthGuards(store, jwtSecret);

  app.post("/api/reports", {
    config: { rateLimit: { max: 10, timeWindow: "1 minute" } },
    handler: async (request, reply) => {
      const user = await requireUser(request, reply);
      if (!user) return;

      const parsed = createReportSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({
          error: parsed.error.issues[0]?.message ?? "Invalid report input",
        });
      }

      const match = await store.findMatchById(parsed.data.matchId);
      if (!match || (match.playerAId !== user.id && match.playerBId !== user.id)) {
        return reply.code(403).send({ error: "You can only report matches you played in" });
      }

      const report = await store.createReport({
        matchId: match.id,
        reporterId: user.id,
        reason: parsed.data.reason,
      });

      const clips = await store.listMatchClips(match.id);
      return reply.code(201).send({
        report: {
          id: report.id,
          matchId: report.matchId,
          reason: report.reason,
          status: report.status,
          createdAt: report.createdAt.toISOString(),
          attachedClipCount: clips.length,
        },
      });
    },
  });
}
