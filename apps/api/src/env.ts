import { z } from "zod";

const schema = z.object({
  DATABASE_URL: z.string().min(1),
  PORT: z.coerce.number().default(4000),
  // Public URL of the web app. The browser only ever talks to this origin;
  // the web app proxies /api/* to this service.
  APP_URL: z.string().url().default("http://localhost:3000"),
  BETTER_AUTH_SECRET: z.string().min(32),
  ANTHROPIC_API_KEY: z.string().optional(),
  MISTRAL_API_KEY: z.string().optional(),
  ANSWER_MODEL: z.string().default("claude-sonnet-5-5"),
  FAST_MODEL: z.string().default("claude-haiku-5-5"),
  // Railway Bucket (S3-compatible). When unset, files are stored on local disk.
  BUCKET: z.string().optional(),
  ENDPOINT: z.string().optional(),
  REGION: z.string().default("auto"),
  ACCESS_KEY_ID: z.string().optional(),
  SECRET_ACCESS_KEY: z.string().optional(),
  LOCAL_STORAGE_DIR: z.string().default(".data/files"),
  MAX_UPLOAD_MB: z.coerce.number().default(25),
  // Below this cosine similarity, and with no keyword match, a question is
  // treated as not covered by the user's documents. Tune on real data.
  MIN_SIMILARITY: z.coerce.number().default(0.6),
});

export const env = schema.parse(process.env);
