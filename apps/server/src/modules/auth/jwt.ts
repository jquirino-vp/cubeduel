import jwt from "jsonwebtoken";
import type { UserRole } from "@cubeduel/shared";

export const SESSION_COOKIE_NAME = "cubeduel_session";

export interface AuthTokenPayload {
  sub: string;
  role: UserRole;
  username: string;
}

export function signSessionToken(
  payload: AuthTokenPayload,
  secret: string,
  expiresIn: string
): string {
  return jwt.sign(payload, secret, {
    expiresIn: expiresIn as jwt.SignOptions["expiresIn"],
  });
}

export function verifySessionToken(token: string, secret: string): AuthTokenPayload | null {
  try {
    const decoded = jwt.verify(token, secret);
    if (typeof decoded !== "object" || decoded === null) {
      return null;
    }
    const { sub, role, username } = decoded as Partial<AuthTokenPayload>;
    if (typeof sub !== "string" || typeof username !== "string") {
      return null;
    }
    if (role !== "USER" && role !== "ADMIN") {
      return null;
    }
    return { sub, role, username };
  } catch {
    return null;
  }
}
