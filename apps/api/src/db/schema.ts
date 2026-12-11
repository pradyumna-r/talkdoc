import { sql } from "drizzle-orm";
import {
  boolean,
  customType,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  vector,
} from "drizzle-orm/pg-core";

// ---------------------------------------------------------------------------
// Better Auth tables (user, session, account, verification).
// ---------------------------------------------------------------------------

export const user = pgTable("user", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  email: text("email").notNull().unique(),
  emailVerified: boolean("email_verified").notNull().default(false),
  image: text("image"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow().$onUpdate(() => new Date()),
});

export const session = pgTable("session", {
  id: text("id").primaryKey(),
  expiresAt: timestamp("expires_at").notNull(),
  token: text("token").notNull().unique(),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow().$onUpdate(() => new Date()),
  ipAddress: text("ip_address"),
  userAgent: text("user_agent"),
  userId: text("user_id")
    .notNull()
    .references(() => user.id, { onDelete: "cascade" }),
}, (t) => [index("session_user_idx").on(t.userId)]);

export const account = pgTable("account", {
  id: text("id").primaryKey(),
  accountId: text("account_id").notNull(),
  providerId: text("provider_id").notNull(),
  userId: text("user_id")
    .notNull()
    .references(() => user.id, { onDelete: "cascade" }),
  accessToken: text("access_token"),
  refreshToken: text("refresh_token"),
  idToken: text("id_token"),
  accessTokenExpiresAt: timestamp("access_token_expires_at"),
  refreshTokenExpiresAt: timestamp("refresh_token_expires_at"),
  scope: text("scope"),
  password: text("password"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow().$onUpdate(() => new Date()),
}, (t) => [index("account_user_idx").on(t.userId)]);

export const verification = pgTable("verification", {
  id: text("id").primaryKey(),
  identifier: text("identifier").notNull(),
  value: text("value").notNull(),
  expiresAt: timestamp("expires_at").notNull(),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow().$onUpdate(() => new Date()),
}, (t) => [index("verification_identifier_idx").on(t.identifier)]);

// ---------------------------------------------------------------------------
// Documents and versions.
//
// A document is what the user sees in their library. Each upload of a file
// (the first one or a "new version") creates a document_version. Only the
// document's active version is searchable. When a new version becomes ready,
// the previous version and everything derived from it is deleted in the same
// transaction (no rollback: to go back, upload the old file as a new version).
// ---------------------------------------------------------------------------

export type VersionStatus = "queued" | "parsing" | "embedding" | "ready" | "failed";

export const documents = pgTable(
  "documents",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    // Set once the first version is ready; null while the first version is processing.
    activeVersionId: uuid("active_version_id"),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    updatedAt: timestamp("updated_at").notNull().defaultNow().$onUpdate(() => new Date()),
  },
  (t) => [index("documents_user_idx").on(t.userId)],
);

export const documentVersions = pgTable(
  "document_versions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    documentId: uuid("document_id")
      .notNull()
      .references(() => documents.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    versionNumber: integer("version_number").notNull(),
    fileName: text("file_name").notNull(),
    mimeType: text("mime_type").notNull(),
    sizeBytes: integer("size_bytes").notNull(),
    // Random key; never derived from the file name or user input.
    storageKey: text("storage_key").notNull(),
    status: text("status").$type<VersionStatus>().notNull().default("queued"),
    error: text("error"),
    pageCount: integer("page_count"),
    summary: text("summary"),
    suggestedQuestions: jsonb("suggested_questions").$type<string[]>(),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    readyAt: timestamp("ready_at"),
  },
  (t) => [
    index("document_versions_user_idx").on(t.userId),
    uniqueIndex("document_versions_doc_num_idx").on(t.documentId, t.versionNumber),
  ],
);

const tsvector = customType<{ data: string }>({
  dataType: () => "tsvector",
});

export type ChunkKind = "text" | "table";

export const chunks = pgTable(
  "chunks",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    documentId: uuid("document_id")
      .notNull()
      .references(() => documents.id, { onDelete: "cascade" }),
    versionId: uuid("version_id")
      .notNull()
      .references(() => documentVersions.id, { onDelete: "cascade" }),
    ordinal: integer("ordinal").notNull(),
    kind: text("kind").$type<ChunkKind>().notNull(),
    // "Document › Section › Table caption (rows 41–80)": prepended for
    // embedding and keyword search, shown in the citation viewer.
    context: text("context").notNull(),
    // The chunk itself, as Markdown (tables stay Markdown tables).
    content: text("content").notNull(),
    pageStart: integer("page_start").notNull(),
    pageEnd: integer("page_end").notNull(),
    embedding: vector("embedding", { dimensions: 1024 }),
    tsv: tsvector("tsv").generatedAlwaysAs(
      sql`to_tsvector('english', coalesce(context, '') || ' ' || content)`,
    ),
  },
  (t) => [
    index("chunks_user_idx").on(t.userId),
    index("chunks_version_idx").on(t.versionId),
    index("chunks_embedding_idx").using("hnsw", t.embedding.op("vector_cosine_ops")),
    index("chunks_tsv_idx").using("gin", t.tsv),
  ],
);

// ---------------------------------------------------------------------------
// Conversations.
// ---------------------------------------------------------------------------

export const conversations = pgTable(
  "conversations",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    title: text("title").notNull().default("New chat"),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    updatedAt: timestamp("updated_at").notNull().defaultNow().$onUpdate(() => new Date()),
  },
  (t) => [index("conversations_user_idx").on(t.userId)],
);

export type Citation = {
  n: number;
  chunkId: string;
  documentId: string;
  versionId: string;
  documentTitle: string;
  pageStart: number;
  pageEnd: number;
  context: string;
  // The cited chunk, shown in the source viewer. Wiped with the message when
  // the document is replaced or deleted.
  content: string;
  quote: string;
};

// "ok": a verified answer. "no_answer": the app declined to answer.
// "removed": the answer cited a document that was deleted or replaced; its
// text and citations are wiped and it is never sent back to the model.
export type MessageStatus = "ok" | "no_answer" | "removed";

export const messages = pgTable(
  "messages",
  {
    id: text("id").primaryKey(),
    conversationId: uuid("conversation_id")
      .notNull()
      .references(() => conversations.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    role: text("role").$type<"user" | "assistant">().notNull(),
    content: text("content").notNull(),
    citations: jsonb("citations").$type<Citation[]>(),
    status: text("status").$type<MessageStatus>().notNull().default("ok"),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (t) => [index("messages_conversation_idx").on(t.conversationId, t.createdAt)],
);

// Which document versions an answer drew on. Used to wipe answers when their
// source version is replaced or deleted. No FK to document_versions on
// purpose: the row must survive long enough for the wipe in the same
// transaction that deletes the version.
export const messageSources = pgTable(
  "message_sources",
  {
    messageId: text("message_id")
      .notNull()
      .references(() => messages.id, { onDelete: "cascade" }),
    versionId: uuid("version_id").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.messageId, t.versionId] }),
    index("message_sources_version_idx").on(t.versionId),
  ],
);
