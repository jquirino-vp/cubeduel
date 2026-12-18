import argon2 from "argon2";
import type { FastifyInstance } from "fastify";
import { loginSchema, registerSchema } from "@cubeduel/shared";
import type { AppEnv } from "../../config/env.js";
import type { DataStore } from "../../db/types.js";
import { SESSION_COOKIE_NAME, signSessionToken } from "./jwt.js";
import { authenticateRequest, toPublicUser } from "./guard.js";

export function registerAuthRoutes(app: FastifyInstance, store: DataStore, env: AppEnv): void {
  const cookieOptions = {
    httpOnly: true,
    sameSite: "lax" as const,
    secure: env.COOKIE_SECURE,
    path: "/",
    maxAge: 60 * 60 * 24 * 7,
  };

  app.post("/api/auth/register", {
    config: { rateLimit: { max: 15, timeWindow: "1 minute" } },
    handler: async (request, reply) => {
      const parsed = registerSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({
          error: parsed.error.issues[0]?.message ?? "Invalid registration input",
          issues: parsed.error.issues,
        });
      }

      const { email, username, password } = parsed.data;
      const [existingEmail, existingUsername] = await Promise.all([
        store.findUserByEmail(email),
        store.findUserByUsername(username),
      ]);

      if (existingEmail) {
        return reply.code(409).send({ error: "An account with that email already exists" });
      }
      if (existingUsername) {
        return reply.code(409).send({ error: "That username is already taken" });
      }

      const passwordHash = await argon2.hash(password, { type: argon2.argon2id });
      const user = await store.createUser({ email, username, passwordHash });

      const token = signSessionToken(
        { sub: user.id, role: user.role, username: user.username },
        env.JWT_SECRET,
        env.JWT_EXPIRES_IN
      );

      reply.setCookie(SESSION_COOKIE_NAME, token, cookieOptions);
      return reply.code(201).send({ user: toPublicUser(user) });
    },
  });

  app.post("/api/auth/login", {
    config: { rateLimit: { max: 20, timeWindow: "1 minute" } },
    handler: async (request, reply) => {
      const parsed = loginSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({
          error: parsed.error.issues[0]?.message ?? "Invalid login credentials",
        });
      }

      const user = await store.findUserByEmail(parsed.data.email);
      if (!user) {
        return reply.code(401).send({ error: "Invalid email or password" });
      }

      if (user.status === "BANNED") {
        return reply.code(403).send({ error: "This account has been banned" });
      }
      if (user.status !== "ACTIVE") {
        return reply.code(403).send({ error: "This account is inactive" });
      }

      const ok = await argon2.verify(user.passwordHash, parsed.data.password);
      if (!ok) {
        return reply.code(401).send({ error: "Invalid email or password" });
      }

      const token = signSessionToken(
        { sub: user.id, role: user.role, username: user.username },
        env.JWT_SECRET,
        env.JWT_EXPIRES_IN
      );

      reply.setCookie(SESSION_COOKIE_NAME, token, cookieOptions);
      return reply.send({ user: toPublicUser(user) });
    },
  });

  app.post("/api/auth/logout", async (_request, reply) => {
    reply.clearCookie(SESSION_COOKIE_NAME, { path: "/" });
    return reply.send({ ok: true });
  });

  app.get("/api/auth/me", async (request, reply) => {
    const user = await authenticateRequest(request, store, env.JWT_SECRET);
    return reply.send({ user: user ? toPublicUser(user) : null });
  });
}
