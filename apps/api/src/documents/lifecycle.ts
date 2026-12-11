import { and, eq, inArray, lt, sql } from "drizzle-orm";
import { db, schema, type Tx } from "../db/index.ts";
import { enqueueDeleteFile } from "../queue.ts";

const { documents, documentVersions, messages, messageSources } = schema;

// Wipe every answer that drew on these versions. The text and citations are
// removed; the row stays as a "removed" placeholder so the conversation does
// not show a question with no reply. Removed messages are never sent to the
// model again.
async function wipeAnswers(tx: Tx, versionIds: string[]) {
  if (!versionIds.length) return;
  const cited = tx
    .select({ id: messageSources.messageId })
    .from(messageSources)
    .where(inArray(messageSources.versionId, versionIds));
  await tx
    .update(messages)
    .set({ content: "", citations: null, status: "removed" })
    .where(inArray(messages.id, cited));
  await tx.delete(messageSources).where(inArray(messageSources.versionId, versionIds));
}

// Deletes version rows (chunks cascade) and queues their files for deletion,
// all inside the caller's transaction.
async function purgeVersions(tx: Tx, versions: { id: string; storageKey: string }[]) {
  if (!versions.length) return;
  const ids = versions.map((v) => v.id);
  await wipeAnswers(tx, ids);
  await tx.delete(documentVersions).where(inArray(documentVersions.id, ids));
  for (const v of versions) await enqueueDeleteFile(tx, { storageKey: v.storageKey });
}

/**
 * Called by the worker when a version finished processing. Makes it the
 * document's active version and deletes every older version in one
 * transaction, so retrieval never sees two versions at once and the old one
 * is gone the moment the new one answers.
 *
 * If a newer version became active while this one was processing, this one is
 * discarded instead.
 */
export async function activateVersion(versionId: string) {
  return db.transaction(async (tx) => {
    const [version] = await tx.select().from(documentVersions).where(eq(documentVersions.id, versionId));
    if (!version) return "gone" as const; // deleted while processing
    // Lock the document so two versions finishing together are serialized.
    const [doc] = await tx
      .select()
      .from(documents)
      .where(eq(documents.id, version.documentId))
      .for("update");
    if (!doc) return "gone" as const;

    if (doc.activeVersionId) {
      const [active] = await tx
        .select({ versionNumber: documentVersions.versionNumber })
        .from(documentVersions)
        .where(eq(documentVersions.id, doc.activeVersionId));
      if (active && active.versionNumber > version.versionNumber) {
        await purgeVersions(tx, [version]);
        return "superseded" as const;
      }
    }

    await tx
      .update(documentVersions)
      .set({ status: "ready", readyAt: new Date() })
      .where(eq(documentVersions.id, versionId));
    await tx.update(documents).set({ activeVersionId: versionId }).where(eq(documents.id, doc.id));

    const older = await tx
      .select({ id: documentVersions.id, storageKey: documentVersions.storageKey })
      .from(documentVersions)
      .where(and(eq(documentVersions.documentId, doc.id), lt(documentVersions.versionNumber, version.versionNumber)));
    await purgeVersions(tx, older);
    return "active" as const;
  });
}

/** Deletes a document, every version, chunk and file, and every answer that cited it. */
export async function deleteDocument(userId: string, documentId: string) {
  return db.transaction(async (tx) => {
    const [doc] = await tx
      .select({ id: documents.id })
      .from(documents)
      .where(and(eq(documents.id, documentId), eq(documents.userId, userId)))
      .for("update");
    if (!doc) return false;
    const versions = await tx
      .select({ id: documentVersions.id, storageKey: documentVersions.storageKey })
      .from(documentVersions)
      .where(eq(documentVersions.documentId, documentId));
    await purgeVersions(tx, versions);
    await tx.delete(documents).where(eq(documents.id, documentId));
    return true;
  });
}

export async function nextVersionNumber(tx: Tx, documentId: string) {
  const [row] = await tx
    .select({ n: sql<number>`coalesce(max(${documentVersions.versionNumber}), 0) + 1` })
    .from(documentVersions)
    .where(eq(documentVersions.documentId, documentId));
  return Number(row!.n);
}
