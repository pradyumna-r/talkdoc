import { toNodeHandler } from "better-auth/node";
import { and, desc, eq } from "drizzle-orm";
import express, { type ErrorRequestHandler } from "express";
import { auth, requireUser } from "./auth.ts";
import { listMessages, chatRouter } from "./chat/route.ts";
import { db, schema } from "./db/index.ts";
import { documentsRouter } from "./documents/routes.ts";
import { env } from "./env.ts";
import { startQueue } from "./queue.ts";

await startQueue();

const app = express();
app.set("trust proxy", true);
app.disable("x-powered-by");

// Better Auth reads the raw body, so it is mounted before express.json().
app.all("/api/auth/{*any}", toNodeHandler(auth));
app.use(express.json({ limit: "1mb" }));

app.get("/api/health", (_req, res) => void res.json({ ok: true }));
app.use("/api/documents", documentsRouter);
app.use("/api/chat", chatRouter);

const { conversations } = schema;
app.get("/api/conversations", requireUser, async (req, res) => {
  res.json(
    await db
      .select({ id: conversations.id, title: conversations.title, updatedAt: conversations.updatedAt })
      .from(conversations)
      .where(eq(conversations.userId, req.userId))
      .orderBy(desc(conversations.updatedAt))
      .limit(100),
  );
});
app.get("/api/conversations/:id/messages", requireUser, async (req, res) => {
  res.json(await listMessages(req.userId, req.params.id as string));
});
app.delete("/api/conversations/:id", requireUser, async (req, res) => {
  await db
    .delete(conversations)
    .where(and(eq(conversations.id, req.params.id as string), eq(conversations.userId, req.userId)));
  res.status(204).end();
});

const onError: ErrorRequestHandler = (err, _req, res, _next) => {
  if (err?.code === "LIMIT_FILE_SIZE") return void res.status(413).json({ error: `Files can be at most ${env.MAX_UPLOAD_MB} MB` });
  console.error(err);
  res.status(500).json({ error: "Something went wrong" });
};
app.use(onError);

app.listen(env.PORT, () => console.log(`api listening on :${env.PORT}`));
