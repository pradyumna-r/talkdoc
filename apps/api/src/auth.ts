import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { fromNodeHeaders } from "better-auth/node";
import type { NextFunction, Request, Response } from "express";
import { db, schema } from "./db/index.ts";
import { env } from "./env.ts";

export const auth = betterAuth({
  // The public web origin: the browser only talks to the Next.js app, which
  // proxies /api/* here, so cookies are first-party on that origin.
  baseURL: env.APP_URL,
  secret: env.BETTER_AUTH_SECRET,
  database: drizzleAdapter(db, {
    provider: "pg",
    schema: { user: schema.user, session: schema.session, account: schema.account, verification: schema.verification },
  }),
  emailAndPassword: { enabled: true, minPasswordLength: 8 },
});

declare global {
  namespace Express {
    interface Request {
      userId: string;
    }
  }
}

export async function requireUser(req: Request, res: Response, next: NextFunction) {
  const session = await auth.api.getSession({ headers: fromNodeHeaders(req.headers) });
  if (!session) {
    res.status(401).json({ error: "Not signed in" });
    return;
  }
  req.userId = session.user.id;
  next();
}
