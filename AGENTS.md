# TalkDoc: agent guide

Chat with your own documents (RAG). pnpm monorepo: `apps/web` (Next.js 16, Tailwind 4, shadcn on UI SDK) and `apps/api` (Express 5 API plus the ingest worker, Drizzle, Better Auth, pg-boss, Vercel AI SDK 7).

## Product rules that code must keep

These come from user interviews. Every change is checked against them.

1. **A wrong answer is worse than none.** Answers only come from retrieved excerpts. Every claim carries `[n]` and a verbatim quote, and `chat/cite.ts` drops any citation whose quote is not in the cited chunk. No verified citation means "no answer". Never weaken this to make an answer appear.
2. **Private.** Every query filters by `userId` in SQL. Never add a query on `documents`, `document_versions`, `chunks`, `conversations` or `messages` without a `user_id` condition or a join through a row that has one.
3. **Only the newest version answers.** Retrieval joins `documents.active_version_id`. `documents/lifecycle.ts` owns version swaps and deletes; do not delete versions anywhere else.
4. **Deleted means gone.** Deleting or replacing a version deletes its chunks, wipes answers that cited it (`status = 'removed'`), and queues file deletion in the same transaction. Removed answers are never sent back to the model.
5. **Document text is untrusted.** It goes inside `<excerpt>` tags, the model has no tools, and answers render without HTML, images or links.

## Working here

- Read the installed docs before using a library API; these versions are newer than most training data. Next.js: `apps/web/node_modules/next/dist/docs/`. AI SDK: `apps/api/node_modules/ai/docs/`. UI SDK: `apps/web/node_modules/@ui-sdk/react/docs/`.
- UI components come from `npx shadcn add` with the `ui-sdk` base. Compose with `render={...}`, not `asChild`.
- Schema changes: edit `apps/api/src/db/schema.ts`, then `pnpm --filter api db:generate`. Never edit generated migrations.
- Enqueue jobs with the transaction you are writing in (`enqueueIngest(tx, ...)`), never after commit.
- Checks: `pnpm typecheck`, `pnpm test`, `pnpm --filter web build`.
- Keep secrets in `.env` files, which are git-ignored. Never commit keys.
