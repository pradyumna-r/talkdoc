import { and, desc, eq, inArray, isNotNull } from "drizzle-orm";
import { Router } from "express";
import multer from "multer";
import { randomUUID } from "node:crypto";
import path from "node:path";
import { requireUser } from "../auth.ts";
import { db, schema } from "../db/index.ts";
import { env } from "../env.ts";
import { OCR_MIME_TYPES, TEXT_MIME_TYPES } from "../ingest/parse.ts";
import { enqueueIngest } from "../queue.ts";
import { deleteFile, getFile, putFile } from "../storage.ts";
import { deleteDocument, nextVersionNumber } from "./lifecycle.ts";

const { documents, documentVersions } = schema;

const EXT_MIME: Record<string, string> = {
  ".pdf": "application/pdf",
  ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  ".pptx": "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  ".txt": "text/plain",
  ".md": "text/markdown",
};

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: env.MAX_UPLOAD_MB * 1024 * 1024, files: 1 } });

export const documentsRouter = Router();
documentsRouter.use(requireUser);

documentsRouter.get("/", async (req, res) => {
  const docs = await db
    .select()
    .from(documents)
    .where(eq(documents.userId, req.userId))
    .orderBy(desc(documents.updatedAt));
  const versions = docs.length
    ? await db
        .select()
        .from(documentVersions)
        .where(inArray(documentVersions.documentId, docs.map((d) => d.id)))
        .orderBy(desc(documentVersions.versionNumber))
    : [];
  res.json(
    docs.map((d) => {
      const vs = versions.filter((v) => v.documentId === d.id);
      const active = vs.find((v) => v.id === d.activeVersionId) ?? null;
      // The newest version that is not active yet: processing or failed.
      const pending = vs.find((v) => v.id !== d.activeVersionId && (!active || v.versionNumber > active.versionNumber)) ?? null;
      return { id: d.id, title: d.title, updatedAt: d.updatedAt, active: active && publicVersion(active), pending: pending && publicVersion(pending) };
    }),
  );
});

documentsRouter.get("/suggestions", async (req, res) => {
  const rows = await db
    .select({ title: documents.title, questions: documentVersions.suggestedQuestions })
    .from(documents)
    .innerJoin(documentVersions, eq(documentVersions.id, documents.activeVersionId))
    .where(and(eq(documents.userId, req.userId), isNotNull(documentVersions.suggestedQuestions)))
    .orderBy(desc(documents.updatedAt))
    .limit(4);
  res.json(rows.flatMap((r) => (r.questions ?? []).slice(0, 2).map((q) => ({ title: r.title, question: q }))).slice(0, 6));
});

documentsRouter.get("/:id", async (req, res) => {
  const [doc] = await db
    .select()
    .from(documents)
    .where(and(eq(documents.id, req.params.id), eq(documents.userId, req.userId)));
  if (!doc) return void res.status(404).json({ error: "Not found" });
  const vs = await db
    .select()
    .from(documentVersions)
    .where(eq(documentVersions.documentId, doc.id))
    .orderBy(desc(documentVersions.versionNumber));
  const active = vs.find((v) => v.id === doc.activeVersionId);
  res.json({
    id: doc.id,
    title: doc.title,
    active: active ? { ...publicVersion(active), summary: active.summary, suggestedQuestions: active.suggestedQuestions } : null,
    pending: vs.filter((v) => v.id !== doc.activeVersionId).map(publicVersion)[0] ?? null,
  });
});

// Upload a new document, or a new version of an existing one (documentId set).
// A same-name upload without documentId returns 409 so the user can choose
// "replace" (new version) or "keep both".
documentsRouter.post("/", upload.single("file"), async (req, res) => {
  const file = req.file;
  if (!file) return void res.status(400).json({ error: "No file uploaded" });
  const fileName = Buffer.from(file.originalname, "latin1").toString("utf8").slice(0, 200);
  const mimeType = EXT_MIME[path.extname(fileName).toLowerCase()];
  if (!mimeType || !(OCR_MIME_TYPES.has(mimeType) || TEXT_MIME_TYPES.has(mimeType))) {
    return void res.status(415).json({ error: "Supported files: PDF, DOCX, PPTX, TXT, MD" });
  }
  if (mimeType === "application/pdf" && file.buffer.subarray(0, 5).toString() !== "%PDF-") {
    return void res.status(415).json({ error: "This file is not a valid PDF" });
  }

  const documentId = typeof req.body.documentId === "string" ? req.body.documentId : null;
  const keepBoth = req.body.keepBoth === "true";
  const title = fileName.replace(/\.[^.]+$/, "");

  if (documentId) {
    const [doc] = await db
      .select({ id: documents.id })
      .from(documents)
      .where(and(eq(documents.id, documentId), eq(documents.userId, req.userId)));
    if (!doc) return void res.status(404).json({ error: "Document not found" });
  } else if (!keepBoth) {
    const [same] = await db
      .select({ id: documents.id })
      .from(documents)
      .where(and(eq(documents.userId, req.userId), eq(documents.title, title)));
    if (same) return void res.status(409).json({ error: "duplicate_name", documentId: same.id, title });
  }

  const storageKey = `${req.userId}/${randomUUID()}`;
  await putFile(storageKey, file.buffer, mimeType);
  try {
    const result = await db.transaction(async (tx) => {
      const docId =
        documentId ??
        (await tx.insert(documents).values({ userId: req.userId, title }).returning({ id: documents.id }))[0]!.id;
      const [version] = await tx
        .insert(documentVersions)
        .values({
          documentId: docId,
          userId: req.userId,
          versionNumber: await nextVersionNumber(tx, docId),
          fileName,
          mimeType,
          sizeBytes: file.size,
          storageKey,
        })
        .returning();
      await tx.update(documents).set({ updatedAt: new Date() }).where(eq(documents.id, docId));
      // Same transaction: the version never exists without its ingest job.
      await enqueueIngest(tx, { versionId: version!.id });
      return { documentId: docId, versionId: version!.id };
    });
    res.status(201).json(result);
  } catch (err) {
    await deleteFile(storageKey).catch(() => {});
    throw err;
  }
});

documentsRouter.delete("/:id", async (req, res) => {
  const deleted = await deleteDocument(req.userId, req.params.id);
  res.status(deleted ? 204 : 404).end();
});

// The original file of the active version, for "open the source".
documentsRouter.get("/:id/file", async (req, res) => {
  const [row] = await db
    .select({ key: documentVersions.storageKey, mimeType: documentVersions.mimeType, fileName: documentVersions.fileName })
    .from(documents)
    .innerJoin(documentVersions, eq(documentVersions.id, documents.activeVersionId))
    .where(and(eq(documents.id, req.params.id), eq(documents.userId, req.userId)));
  if (!row) return void res.status(404).end();
  res.setHeader("Content-Type", row.mimeType);
  res.setHeader("Content-Disposition", `inline; filename*=UTF-8''${encodeURIComponent(row.fileName)}`);
  res.setHeader("Cache-Control", "private, no-store");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.send(await getFile(row.key));
});

function publicVersion(v: typeof documentVersions.$inferSelect) {
  return {
    id: v.id,
    versionNumber: v.versionNumber,
    fileName: v.fileName,
    status: v.status,
    error: v.error,
    pageCount: v.pageCount,
    createdAt: v.createdAt,
  };
}
