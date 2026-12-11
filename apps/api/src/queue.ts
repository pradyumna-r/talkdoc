import { sql } from "drizzle-orm";
import { fromDrizzle, PgBoss } from "pg-boss";
import type { Tx } from "./db/index.ts";
import { env } from "./env.ts";

// Jobs live in Postgres (pg-boss) so they can be enqueued in the same
// transaction as the rows they act on: a document row never exists without its
// ingest job, and deleted rows never leave a file behind in the bucket.

export const QUEUES = {
  ingest: "ingest-version",
  deleteFile: "delete-file",
} as const;

export type IngestJob = { versionId: string };
export type DeleteFileJob = { storageKey: string };

export const boss = new PgBoss(env.DATABASE_URL);
boss.on("error", (err) => console.error("pg-boss", err));

let started: Promise<unknown> | null = null;
export function startQueue() {
  started ??= (async () => {
    await boss.start();
    // OCR + embedding of a long PDF can take a few minutes.
    await boss.createQueue(QUEUES.ingest, { retryLimit: 2, retryDelay: 30, retryBackoff: true, expireInSeconds: 30 * 60 });
    await boss.createQueue(QUEUES.deleteFile, { retryLimit: 10, retryDelay: 30, retryBackoff: true });
  })();
  return started;
}

export function enqueueIngest(tx: Tx, job: IngestJob) {
  return boss.send(QUEUES.ingest, job, { db: fromDrizzle(tx, sql) });
}

export function enqueueDeleteFile(tx: Tx, job: DeleteFileJob) {
  return boss.send(QUEUES.deleteFile, job, { db: fromDrizzle(tx, sql) });
}
