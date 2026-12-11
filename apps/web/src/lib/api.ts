import type { UIMessage } from "ai";

// Mirrors the API's response shapes (apps/api/src/documents/routes.ts, chat/route.ts).

export type VersionStatus = "queued" | "parsing" | "embedding" | "ready" | "failed";

export type Version = {
  id: string;
  versionNumber: number;
  fileName: string;
  status: VersionStatus;
  error: string | null;
  pageCount: number | null;
  createdAt: string;
};

export type DocumentSummary = {
  id: string;
  title: string;
  updatedAt: string;
  active: Version | null;
  pending: Version | null;
};

export type DocumentDetail = {
  id: string;
  title: string;
  active: (Version & { summary: string | null; suggestedQuestions: string[] | null }) | null;
  pending: Version | null;
};

export type Citation = {
  n: number;
  chunkId: string;
  documentId: string;
  documentTitle: string;
  pageStart: number;
  pageEnd: number;
  context: string;
  content: string;
  quote: string;
};

export type AnswerPart = { status: "ok" | "no_answer" | "removed"; text: string; citations: Citation[] };
export type ChatUIMessage = UIMessage<never, { answer: AnswerPart }>;

export type Conversation = { id: string; title: string; updatedAt: string };

export class ApiError extends Error {
  constructor(
    public status: number,
    public body: Record<string, unknown>,
  ) {
    super(typeof body.error === "string" ? body.error : `Request failed (${status})`);
  }
}

export async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`/api${path}`, { credentials: "same-origin", ...init });
  if (res.status === 204) return undefined as T;
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(res.status, body);
  return body as T;
}

export const isProcessing = (s?: VersionStatus) => s === "queued" || s === "parsing" || s === "embedding";

export const STATUS_LABEL: Record<VersionStatus, string> = {
  queued: "Queued",
  parsing: "Reading pages",
  embedding: "Indexing",
  ready: "Ready",
  failed: "Failed",
};
