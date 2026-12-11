import { markFailed, ingestVersion } from "./ingest/run.ts";
import { boss, QUEUES, startQueue, type DeleteFileJob, type IngestJob } from "./queue.ts";
import { deleteFile } from "./storage.ts";

// Separate Railway service (same image as the API, different start command),
// so a 200-page PDF never slows down chat requests.

await startQueue();

await boss.work<IngestJob>(QUEUES.ingest, { localConcurrency: 2 }, async ([job]) => {
  const { versionId } = job!.data;
  try {
    await ingestVersion(versionId);
  } catch (err) {
    console.error(`ingest ${versionId} failed (attempt ${job!.retryCount + 1})`, err);
    // Show the failure only once pg-boss has no retries left.
    if (job!.retryCount >= 2) await markFailed(versionId, err);
    throw err;
  }
});

await boss.work<DeleteFileJob>(QUEUES.deleteFile, async ([job]) => {
  await deleteFile(job!.data.storageKey);
});

console.log("worker started");

const shutdown = async () => {
  await boss.stop({ graceful: true, timeout: 30_000 });
  process.exit(0);
};
process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);
