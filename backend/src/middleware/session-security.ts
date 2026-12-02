import type { Request, Response, NextFunction } from "express";

export function sessionSecret(): string {
  const secret = process.env.SESSION_SECRET;
  if (process.env.NODE_ENV === "production" && (!secret || secret.length < 32 || secret === "your-secret-key-change-in-production")) {
    throw new Error("Production requires a strong SESSION_SECRET");
  }
  return secret || "local-development-only";
}

// Only browser credentialed writes need this check. Provider callbacks and OBS
// authenticate independently and normally arrive without a browser cookie.
export function requireWriteOrigin(req: Request, res: Response, next: NextFunction) {
  if (["GET", "HEAD", "OPTIONS"].includes(req.method) || !req.headers.cookie) return next();
  const origin = process.env.NODE_ENV === "production" ? "https://suomiwow.vaarattu.tv" : "http://localhost:3000";
  if (req.headers.origin !== origin) return res.sendStatus(403);
  return next();
}
