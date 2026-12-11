import { DeleteObjectCommand, GetObjectCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { env } from "./env.ts";

// Original files live in a Railway Bucket (S3-compatible) in production and on
// local disk in development. Keys are random UUIDs, never user input.

const s3 =
  env.BUCKET && env.ENDPOINT
    ? new S3Client({
        endpoint: env.ENDPOINT,
        region: env.REGION,
        credentials: { accessKeyId: env.ACCESS_KEY_ID!, secretAccessKey: env.SECRET_ACCESS_KEY! },
        forcePathStyle: false,
      })
    : null;

const localPath = (key: string) => path.resolve(env.LOCAL_STORAGE_DIR, key);

export async function putFile(key: string, body: Buffer, contentType: string) {
  if (s3) {
    await s3.send(new PutObjectCommand({ Bucket: env.BUCKET, Key: key, Body: body, ContentType: contentType }));
    return;
  }
  await mkdir(path.dirname(localPath(key)), { recursive: true });
  await writeFile(localPath(key), body);
}

export async function getFile(key: string): Promise<Buffer> {
  if (s3) {
    const res = await s3.send(new GetObjectCommand({ Bucket: env.BUCKET, Key: key }));
    return Buffer.from(await res.Body!.transformToByteArray());
  }
  return readFile(localPath(key));
}

// Idempotent: deleting a missing object succeeds, so the job can retry safely.
export async function deleteFile(key: string) {
  if (s3) {
    await s3.send(new DeleteObjectCommand({ Bucket: env.BUCKET, Key: key }));
    return;
  }
  await rm(localPath(key), { force: true });
}
