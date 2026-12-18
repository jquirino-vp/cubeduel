import type { FastifyInstance } from "fastify";
import {
  SOLVED_COLOR_FACELETS,
  applyScrambleToFacelets,
  generateWca333Scramble,
  isSolvedFacelets,
  matchesScrambleInAnyOrientation,
  practiceVerifySchema,
  validateCubeFacelets,
} from "@cubeduel/shared";

export function registerPracticeRoutes(app: FastifyInstance): void {
  app.post("/api/practice/scramble", async (_request, reply) => {
    const scramble = await generateWca333Scramble();
    const expectedColorFacelets = applyScrambleToFacelets(scramble, SOLVED_COLOR_FACELETS);
    return reply.send({ scramble, expectedColorFacelets });
  });

  app.post("/api/practice/verify", async (request, reply) => {
    const parsed = practiceVerifySchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({
        error: parsed.error.issues[0]?.message ?? "Invalid practice verification payload",
      });
    }

    const { kind, scramble, facelets } = parsed.data;
    const validation = validateCubeFacelets(facelets);
    if (!validation.valid) {
      return reply.send({
        ok: false,
        validCube: false,
        matchesTarget: false,
        errors: validation.errors,
        suspectFaces: validation.suspectFaces,
      });
    }

    if (kind === "scramble") {
      if (!scramble) {
        return reply.code(400).send({ error: "Scramble string required for scramble verification" });
      }
      const matches = matchesScrambleInAnyOrientation(facelets, scramble);
      return reply.send({
        ok: matches,
        validCube: true,
        matchesTarget: matches,
        errors: matches
          ? []
          : ["Cube state is valid, but does not match the practice scramble in any of the 24 orientations."],
        suspectFaces: [],
      });
    }

    const solved = isSolvedFacelets(facelets);
    return reply.send({
      ok: solved,
      validCube: true,
      matchesTarget: solved,
      errors: solved ? [] : ["Cube is valid, but not solved."],
      suspectFaces: [],
    });
  });
}
