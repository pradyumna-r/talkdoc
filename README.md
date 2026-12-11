# TalkDoc

Upload your documents and ask questions about them in plain language. Every answer cites the page it came from, and every citation is checked against the source text before you see it. If the documents don't support an answer, TalkDoc says so instead of guessing.

## How it maps to what users told us

| What users said | What TalkDoc does |
|---|---|
| "A wrong answer is worse than no answer, and I need to see where each answer came from." | The model may only use retrieved excerpts, and must give a verbatim quote for every citation. The server checks each quote against the cited passage and drops citations that fail. No verified citation means "I couldn't find a reliable answer". Each citation opens the passage, its page and section. |
| "My documents are private." | Every query filters by the signed-in user inside SQL. Files get random keys in a private bucket and are only served through an authenticated endpoint. The API has no public address; only the web app can reach it. |
| "I can't have answers coming from the old version." | Uploading a new version builds it in the background while the old one keeps answering. When it is ready, one transaction makes it active and deletes the old version, its text, its search index and every answer that cited it. |
| "Long PDFs full of tables." | Mistral OCR turns each page into Markdown with real tables. Tables are never split from their header row, tables that cross a page break are merged, and every chunk carries its section path ("Lease › 5. Rent › Schedule 2"). Search combines meaning (pgvector) with exact keywords (Postgres full-text), so "Clause 14.2" or "4.2%" still match. |
| "Half my documents were written by other people." | Each document gets a short summary and suggested questions. Document text is treated as untrusted data: it sits inside delimited tags, the model has no tools, and answers render without HTML, images or links. When sources disagree, the model must show both. |
| "When I delete something, I expect it to be gone." | Delete removes the file, every version, all extracted text and vectors, and wipes the content of chat answers that cited it, in one transaction. The file deletion is queued in the same transaction, so it can't be forgotten. |

## Run it

Requirements: Node 22+, pnpm, Postgres 17 with [pgvector](https://github.com/pgvector/pgvector), an Anthropic key and a Mistral key.

```bash
pnpm install
cp apps/api/.env.example apps/api/.env   # fill in DATABASE_URL, BETTER_AUTH_SECRET and both API keys
cp apps/web/.env.example apps/web/.env
pnpm db:migrate
pnpm dev                                 # web on :3000, API on :4000, ingest worker
```

Checks: `pnpm typecheck`, `pnpm test`, `pnpm --filter web build`.

### Deploy on Railway

One project with five parts. Every app service builds from the repo root with Railpack; the commands filter the pnpm workspace.

| Railway service | Build command | Start command | Notes |
|---|---|---|---|
| `web` | `pnpm --filter web build` | `pnpm --filter web start` | The only public service. `PORT=8080`, `API_INTERNAL_URL=http://${{api.RAILWAY_PRIVATE_DOMAIN}}:4000`. |
| `api` | `pnpm --filter api build` | `pnpm --filter api start` | Pre-deploy: `pnpm --filter api db:migrate:prod`. Health check `/api/health`. `PORT=4000`, no public domain. |
| `worker` | `pnpm --filter api build` | `pnpm --filter api start:worker` | Same code as `api`. Restart policy: always. |
| `postgres` | image `pgvector/pgvector:pg17` | | Volume at `/var/lib/postgresql/data`, `PGDATA=/var/lib/postgresql/data/pgdata`. Railway's default Postgres image lacks pgvector. |
| `files` | Railway Bucket | | Its S3 credentials go into `api` and `worker` as `BUCKET`, `ENDPOINT`, `REGION=auto`, `ACCESS_KEY_ID`, `SECRET_ACCESS_KEY`. |

`api` and `worker` also need `DATABASE_URL=${{postgres.DATABASE_URL}}`, `APP_URL=https://${{web.RAILWAY_PUBLIC_DOMAIN}}`, `BETTER_AUTH_SECRET`, `ANTHROPIC_API_KEY` and `MISTRAL_API_KEY`. The settings live on the services, not in config files: Railway deprecated `railway.json`, and moving to its `.railway/railway.ts` format is a follow-up.

## How it works

```
Browser ──► web (Next.js) ──/api/* proxy, private network──► api (Express) ──► Postgres + pgvector
                                                                  │  enqueue in same transaction
                                                                  ▼
                                               worker ◄── pg-boss jobs ──► Mistral OCR, Mistral embed, Claude
                                                  │
                                                  └──► Railway Bucket (original files)
```

**Upload.** The API stores the file under a random key, then in one transaction creates the document version and its ingest job. A same-name upload asks "replace with new version" or "keep both".

**Ingest (worker).** OCR → structure-aware chunks (headings, paragraphs, tables with repeated headers) → `mistral-embed` vectors, with the section path embedded alongside each chunk → a Claude Haiku summary and suggested questions → activate. Activation locks the document row, makes the version active, and purges older versions. A slower, older version that finishes after a newer one is discarded.

**Answer.**
1. A follow-up such as "and in 2027?" is rewritten into a standalone search query.
2. Hybrid retrieval runs inside one SQL query over the user's active versions: vector top 40 and full-text top 40, merged by reciprocal rank fusion, top 8 kept.
3. If nothing matches a keyword and nothing passes a similarity floor, the app answers "not found" without calling the model.
4. Claude Sonnet streams an answer with `[n]` markers and a `<quotes>` block. The user sees the raw text streaming, labeled "checking sources".
5. When it finishes, `verifyAnswer` normalizes each quote and checks it appears in the excerpt it cites, removes failed markers, and renumbers the rest. The verified answer replaces the streamed text and is the only version saved, along with which versions it drew on.

## Decisions and trade-offs

- **Verify quotes instead of trusting citations.** A citation number alone proves nothing; a verbatim quote that exists in that exact passage proves the claim is anchored. The cost: an occasional correct answer is withheld when the model paraphrases its quote. That is the right failure for users who said a wrong answer is worse than none.
- **Stream, then replace with the verified answer.** Waiting 10 seconds for a verified answer feels broken, so the raw text streams in a dimmed "checking" state. Only the verified answer is saved.
- **No version history or rollback.** Keeping old versions means old content still exists and every query needs a version filter that can never be wrong. To go back, upload the old file again as a new version.
- **Wipe answers instead of deleting them.** An answer that cited a deleted or replaced document keeps its row with no content, shown as "This answer was removed". The text is gone, the conversation doesn't show a question with a missing reply, and removed answers are never sent back to the model.
- **pg-boss on Postgres instead of Redis.** Railway has no queue primitive. pg-boss lets a job be enqueued in the same transaction as the rows it acts on, which is what makes "deleted means gone" and "uploads never get stuck" hold even if a process crashes. One fewer service to run.
- **Mistral for OCR and embeddings, Anthropic for answers.** Anthropic has no embeddings model; Mistral's key covers both OCR and `mistral-embed`. Files go to OCR inline as base64, so Mistral's file storage is never used.
- **Same-origin proxy.** The browser only talks to the Next.js app, which forwards `/api/*` to Express over Railway's private network. Auth cookies are first-party, there is no CORS, and the API is never exposed.
- **UI SDK as the shadcn base.** Requested for this project; it is in beta, so component APIs may shift.

## What I left out, and why

- **OCR of images and charts.** Text and tables are extracted; charts are not read.
- **Sharing, teams and folders.** Privacy is per user. Sharing changes the security model and needs its own design.
- **A separate rerank model.** Hybrid search plus strict verification first; add a reranker if evaluation shows retrieval misses.
- **OAuth and email verification.** Email and password only. Password reset needs an email provider.
- **Rollback to an earlier version.** See above.
- **A nightly sweep for orphaned bucket files.** Transactional enqueueing should make it unnecessary; a Railway cron that compares the bucket with the database would be a cheap backstop.
- **An evaluation set.** The similarity floor (`MIN_SIMILARITY`) and retrieval depth are reasoned defaults, not tuned numbers.

## Biggest risks

1. **A correctly cited misleading answer.** If a document itself is wrong or hostile, verification proves the quote exists, not that it is true. The citation shows the user where it came from.
2. **OCR errors in tables.** Merged cells or a misread digit lead to a confidently cited wrong number. Users can open the passage, but the quote check can't catch a misread source.
3. **Retrieval misses.** If the right passage isn't in the top 8, the app says "not found" even though the answer exists. Safe, but frustrating; this needs an evaluation set.
4. **Third-party processing.** Document text goes to Mistral (OCR, embeddings) and Anthropic (answers). Deletion in TalkDoc can't reach their logs; their zero-retention terms are the control.
5. **Long documents and cost.** A 1,000-page upload costs real OCR money and minutes of processing. There is a 25 MB upload limit but no per-user quota yet.

## AI setup

Built with Amp (Claude). The guidance file is [`AGENTS.md`](AGENTS.md) (also linked as `CLAUDE.md`). It lists the five product rules every change is checked against and points the agent at the installed library docs, because Next.js 16, AI SDK 7, Better Auth 1.7 and UI SDK are all newer than the model's training data. Library research ran as separate read-only subagents that had to answer from the installed type definitions.

**Where the AI was wrong:** it wrote the chat autoscroll as `useEffect(() => bottom.current?.scrollIntoView(...), [messages])`. That is valid code and passed typecheck and a production build, but in current Chrome `scrollIntoView()` returns a Promise, so React received a Promise as the effect's cleanup and crashed with "destroy is not a function". It was caught by clicking through the real app in a browser after signing up, not by any static check. The fix was to wrap the call in braces so the effect returns nothing.
