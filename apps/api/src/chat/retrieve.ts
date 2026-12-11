import { sql } from "drizzle-orm";
import { embedQuery } from "../ai.ts";
import { db } from "../db/index.ts";
import { env } from "../env.ts";
import type { Excerpt } from "./cite.ts";

// Hybrid retrieval: vector similarity (meaning) and Postgres full-text search
// (exact terms such as "Clause 14.2", "INV-2291" or "4.2%"), merged with
// reciprocal rank fusion. Both searches are restricted to the asking user's
// chunks AND to each document's active version, inside the database.

const CANDIDATES = 40;
const RRF_K = 60;

type Row = {
  id: string;
  document_id: string;
  version_id: string;
  title: string;
  context: string;
  content: string;
  page_start: number;
  page_end: number;
  similarity: number | null;
  keyword_hit: boolean;
};

export async function retrieve(userId: string, query: string, limit = 8) {
  const rows = await searchChunks(userId, query, await embedQuery(query), limit);

  // Relevance gate: if nothing matches a keyword and nothing is semantically
  // close, the model is not asked at all.
  const relevant = rows.some((r) => r.keyword_hit || (r.similarity ?? 0) >= env.MIN_SIMILARITY);
  const excerpts: Excerpt[] = rows.map((r, i) => ({
    n: i + 1,
    chunkId: r.id,
    documentId: r.document_id,
    versionId: r.version_id,
    documentTitle: r.title,
    context: r.context,
    content: r.content,
    pageStart: r.page_start,
    pageEnd: r.page_end,
  }));
  return { excerpts: relevant ? excerpts : [] };
}

export async function searchChunks(userId: string, query: string, embedding: number[], limit: number) {
  const vector = JSON.stringify(embedding);
  return db.transaction(async (tx) => {
    // The user filter is applied while walking the HNSW graph instead of after
    // it, so a small user's chunks are not crowded out by other users' chunks.
    await tx.execute(sql`SET LOCAL hnsw.iterative_scan = relaxed_order`);
    await tx.execute(sql`SET LOCAL hnsw.ef_search = 100`);
    const res = await tx.execute<Row>(sql`
      WITH q AS (
        SELECT ${vector}::vector AS e,
               -- OR the terms together: questions rarely contain every word of the answer.
               nullif(replace(plainto_tsquery('english', ${query})::text, '&', '|'), '')::tsquery AS tq
      ),
      active AS (
        SELECT c.* FROM chunks c
        JOIN documents d ON d.active_version_id = c.version_id
        WHERE c.user_id = ${userId} AND d.user_id = ${userId}
      ),
      vec AS (
        SELECT a.id, 1 - (a.embedding <=> q.e) AS similarity,
               row_number() OVER (ORDER BY a.embedding <=> q.e) AS r
        FROM active a, q
        WHERE a.embedding IS NOT NULL
        ORDER BY a.embedding <=> q.e
        LIMIT ${CANDIDATES}
      ),
      kw AS (
        SELECT a.id, row_number() OVER (ORDER BY ts_rank_cd(a.tsv, q.tq) DESC) AS r
        FROM active a, q
        WHERE q.tq IS NOT NULL AND a.tsv @@ q.tq
        ORDER BY ts_rank_cd(a.tsv, q.tq) DESC
        LIMIT ${CANDIDATES}
      )
      SELECT c.id, c.document_id, c.version_id, d.title, c.context, c.content, c.page_start, c.page_end,
             vec.similarity, kw.id IS NOT NULL AS keyword_hit
      FROM vec FULL JOIN kw USING (id)
      JOIN chunks c ON c.id = coalesce(vec.id, kw.id)
      JOIN documents d ON d.id = c.document_id
      ORDER BY coalesce(1.0 / (${RRF_K} + vec.r), 0) + coalesce(1.0 / (${RRF_K} + kw.r), 0) DESC
      LIMIT ${limit}
    `);
    return res.rows;
  });
}
