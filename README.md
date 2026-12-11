# TalkDoc

Upload your documents and ask questions about them. Every answer cites its page, and every citation is checked against the source text before you see it. When the documents don't support an answer, TalkDoc says so instead of guessing.

**Live:** https://web-production-6cf4685a.up.railway.app

## How to run it

Requirements: Node 22+, pnpm, Postgres 17 with pgvector, an Anthropic API key, and a Mistral API key with pay-as-you-go billing turned on.

```bash
pnpm install
cp apps/api/.env.example apps/api/.env   # DATABASE_URL, BETTER_AUTH_SECRET, ANTHROPIC_API_KEY, MISTRAL_API_KEY
cp apps/web/.env.example apps/web/.env
pnpm db:migrate
pnpm dev                                 # web :3000, API :4000, ingest worker
```

Checks: `pnpm typecheck`, `pnpm test`, `pnpm --filter web build`.

On Railway, the app runs as `web` (the only public service), `api`, `worker`, Postgres (`pgvector/pgvector:pg17` image), and a Bucket for original files. Each service is configured in Railway itself, because Railway no longer accepts `railway.json`.

## How it works

```
Browser → web (Next.js) → /api proxy → api (Express) → Postgres + pgvector
                                          │ job queued in the same transaction
                                          ▼
                       worker (pg-boss) → Mistral OCR, mistral-embed, Claude → Bucket
```

1. **Upload.** The file is stored under a random key. One transaction creates the document version and its ingest job.
2. **Ingest.** Mistral OCR turns each page into Markdown, tables included. The text is chunked by headings, paragraphs, and tables. Tables keep their header row, and tables split across a page break are joined back together. Each chunk is embedded along with its section path. Claude Haiku writes a summary. The new version then replaces the old one in a single step.
3. **Answer.** Hybrid search combines vector and keyword results over the user's active documents and keeps the top 8. If nothing relevant turns up, the app says "not found" without calling the model. Claude Sonnet streams an answer that quotes its sources.
4. **Verify.** The server checks that each quote appears word for word in the passage it cites. Citations that fail are dropped. If none survive, the user sees "I couldn't find a reliable answer". Only verified answers are saved.

## Decisions and trade-offs

- **Verify quotes, not just citation numbers.** A citation number proves nothing on its own. The cost is that a correct answer is sometimes withheld when the model paraphrases its quote. Users said a wrong answer is worse than none, so this is the right way to fail.
- **Stream first, then swap in the verified answer.** Waiting 10 seconds feels broken, so the raw text streams in a "checking sources" state.
- **No version history.** Old content can't leak into answers, and no query depends on a version filter being right. To go back, upload the old file again.
- **Clear the text of answers that cited deleted content, but keep their place.** "Deleted means gone" holds, and the chat never shows a question with a missing reply.
- **pg-boss instead of Redis or Railway cron.** A job is queued in the same transaction as its database rows, so a crash can't leave orphaned files or stuck uploads. It also means one less service to run.
- **Mistral OCR, not Claude or a free PDF library.** Mistral copies text exactly, which the quote check depends on. Claude can quietly "fix" a number, and free libraries jumble tables.
- **The browser only talks to the web app.** Cookies stay first-party, there's no CORS to configure, and the API has no public address.

## What I chose not to build

- **Reading images and charts.** Only text and tables are extracted.
- **Sharing, teams, and folders.** These change the privacy model and need their own design.
- **A reranker.** Hybrid search plus strict verification came first. Add one if evaluation shows misses.
- **OAuth, email verification, and password reset.** Each needs an email provider.
- **An evaluation set.** The similarity threshold and search depth are reasoned defaults, not tuned values.
- **Per-user upload quotas.** There is only a 25 MB file limit.

## Biggest risks

1. **Accurately cited but wrong answers.** Verification proves a quote exists in the document, not that the document is right.
2. **OCR misreads in tables.** A merged cell or misread digit produces a confidently cited wrong number, and the quote check can't catch it.
3. **Retrieval misses.** If the right passage isn't in the top 8, the app says "not found" even though the answer exists.
4. **Third-party retention.** Document text goes to Mistral and Anthropic. Deleting a file in TalkDoc can't reach their logs, so their zero-retention terms are the only control.
5. **Uncovered sentences.** The check verifies every citation but doesn't force every sentence to carry one, because that would block legitimate arithmetic.

## AI setup

**Harness:** [**Amp**](https://ampcode.com)**.** The agent ran Claude Opus 5.5 in an Amp orb, a cloud sandbox where it wrote the code, ran Postgres, tested the app in a real browser, and deployed to Railway. I used Puck, Amp's coordinating agent, for side questions, repo setup, and this README. The guidance file is [`AGENTS.md`](AGENTS.md) (linked as `CLAUDE.md`). It lists the product rules every change is checked against, and it tells the agent to read the installed library docs, because Next.js 16, AI SDK 7, Better Auth, and UI SDK are newer than the model's training data. API keys went in through Amp's masked secret prompt and were never pasted into the chat.

**Prompts that steered the product:**

- *"Before you start, let's discuss the best design... keep in mind that we will deploy the whole app on Railway."* No code was written until the design was agreed, and the architecture was built around Railway from the start.
- *"I have keys for Anthropic."* Anthropic has no embeddings model, so embeddings moved to Mistral, alongside Mistral OCR.
- *"Keep the old version intact for easy rollback, what do you think?"* and then *"I'm leaning to deleting (even for rollbacks, just upload the old doc as a newer version)."* This became the no-version-history rule, the strongest guarantee that answers never come from an old version.
- *"You can keep deleting the old chats safely."* Answers that cite deleted content are wiped, so "deleted means gone" holds for chat too.
- *"Not clear what you are going to do to handle the tables part?"* This produced the table plan: keep header rows, merge tables across page breaks, and use hybrid search.
- *"Can you explain this further: prompt injection."* The agent had said an injection could cause "a bad answer at worst". It corrected that and added four layers of defence, including rendering answers without HTML or images so they can't leak data.
- *"Why pg-boss, can't we use a Railway infra primitive?"* The agent checked, found Railway has no queue, and kept pg-boss for transactional enqueueing.
- *"Is there an alternative to this model?"* This forced a written comparison of Mistral, Claude-only, and free PDF parsing. Mistral OCR stayed because it copies text exactly.

### Places the AI was wrong and how you caught it

**Outdated pricing.** To fix a "you need a subscription" error from Mistral, the agent twice told me to pick Mistral's free "Experiment" API plan. When I went to pick it, there was no free plan, only a $11.99/month one. I told the agent, and it searched again and admitted the free tier had been removed this year. It had answered from outdated knowledge instead of checking. Prepaid pay-as-you-go credit turned out to be enough, and the first full end-to-end test passed right after. Lesson: verify anything about pricing or plans against the live page.

**A crash the build missed.** The agent wrote the chat autoscroll as `useEffect(() => ref.current?.scrollIntoView(...))`. In current Chrome, `scrollIntoView()` returns a Promise, so React treated it as a cleanup function and crashed with "destroy is not a function". Typecheck and the production build both passed. Clicking through the real app in a browser caught it. The fix was wrapping the call in braces so the effect returns nothing.

**Design calls I made or pushed back on:**

- **UI SDK as the component base.** I chose shadcn on UI SDK over shadcn's default, Base UI. The agent hadn't heard of UI SDK and had to look it up before building on it.
- **Rollback by re-uploading.** I first wanted to keep old versions for rollback, then settled on "to roll back, upload the old file as a new version." That rule is what made deleting old versions acceptable.
- **Challenging pg-boss.** I asked why we weren't using a Railway primitive. The agent checked, found Railway has no queue, and pg-boss stayed for a stated reason, not by default.
