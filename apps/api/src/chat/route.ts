import {
  createUIMessageStream,
  generateText,
  pipeUIMessageStreamToResponse,
  streamText,
  toUIMessageStream,
  type ModelMessage,
  type UIMessage,
} from "ai";
import { and, asc, desc, eq, inArray } from "drizzle-orm";
import { Router } from "express";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { answerModel, fastModel } from "../ai.ts";
import { requireUser } from "../auth.ts";
import { db, schema } from "../db/index.ts";
import type { Citation, MessageStatus } from "../db/schema.ts";
import { formatExcerpts, stripMarkers, SYSTEM_PROMPT, verifyAnswer, type Excerpt } from "./cite.ts";
import { retrieve } from "./retrieve.ts";

const { conversations, messages, messageSources, documents } = schema;

// The verified answer, sent once the model has finished. It replaces the raw
// streamed text on the client and is the only version that is saved.
export type AnswerPart = { status: MessageStatus; text: string; citations: Citation[] };
export type ChatUIMessage = UIMessage<never, { answer: AnswerPart }>;

const Body = z.object({
  chatId: z.string().uuid(),
  message: z.object({
    id: z.string().min(1).max(100),
    role: z.literal("user"),
    parts: z.array(z.object({ type: z.string(), text: z.string().optional() }).passthrough()),
  }),
});

export const chatRouter = Router();
chatRouter.use(requireUser);

chatRouter.post("/", async (req, res) => {
  const parsed = Body.safeParse(req.body);
  if (!parsed.success) return void res.status(400).json({ error: "Invalid request" });
  const { chatId, message } = parsed.data;
  const userId = req.userId;
  const question = message.parts
    .map((p) => (p.type === "text" ? (p.text ?? "") : ""))
    .join("")
    .trim()
    .slice(0, 4000);
  if (!question) return void res.status(400).json({ error: "Empty question" });

  // Create the conversation on first message; refuse someone else's id.
  await db
    .insert(conversations)
    .values({ id: chatId, userId, title: question.slice(0, 80) })
    .onConflictDoNothing();
  const [conv] = await db
    .select()
    .from(conversations)
    .where(and(eq(conversations.id, chatId), eq(conversations.userId, userId)));
  if (!conv) return void res.status(404).json({ error: "Conversation not found" });

  const history = await loadHistory(chatId);
  await db.insert(messages).values({ id: message.id, conversationId: chatId, userId, role: "user", content: question });
  await db.update(conversations).set({ updatedAt: new Date() }).where(eq(conversations.id, chatId));

  const answerId = randomUUID();
  const stream = createUIMessageStream<ChatUIMessage>({
    execute: async ({ writer }) => {
      writer.write({ type: "start", messageId: answerId });
      const query = history.length ? await standaloneQuestion(history, question) : question;
      const { excerpts } = await retrieve(userId, query);

      let answer: AnswerPart;
      if (!excerpts.length) {
        answer = { status: "no_answer", text: "", citations: [] };
      } else {
        const result = streamText({
          model: answerModel(),
          instructions: SYSTEM_PROMPT,
          messages: [
            ...history,
            { role: "user", content: `${formatExcerpts(excerpts)}\n\nQuestion: ${question}` },
          ],
          maxOutputTokens: 2000,
        });
        writer.merge(toUIMessageStream({ stream: result.stream, sendStart: false, sendFinish: false }));
        answer = toAnswer(verifyAnswer(await result.text, excerpts));
      }

      answer = await saveAnswer(chatId, userId, answerId, answer);
      writer.write({ type: "data-answer", id: "answer", data: answer });
      writer.write({ type: "finish" });
    },
    onError: (err) => {
      console.error("chat failed", err);
      return "Something went wrong while answering. Please try again.";
    },
  });
  await pipeUIMessageStreamToResponse({ response: res, stream });
});

function toAnswer(v: ReturnType<typeof verifyAnswer>): AnswerPart {
  return {
    status: v.status,
    text: v.text,
    citations: v.citations.map((c: Excerpt & { quote: string }) => ({
      n: c.n,
      chunkId: c.chunkId,
      documentId: c.documentId,
      versionId: c.versionId,
      documentTitle: c.documentTitle,
      pageStart: c.pageStart,
      pageEnd: c.pageEnd,
      context: c.context,
      content: c.content,
      quote: c.quote,
    })),
  };
}

// Saves the answer and records which versions it drew on. If one of those
// versions was replaced or deleted while the answer streamed, the answer is
// saved as removed, exactly as if it had existed before the deletion.
async function saveAnswer(chatId: string, userId: string, id: string, answer: AnswerPart): Promise<AnswerPart> {
  return db.transaction(async (tx) => {
    const versionIds = [...new Set(answer.citations.map((c) => c.versionId))];
    if (versionIds.length) {
      const live = await tx
        .select({ v: documents.activeVersionId })
        .from(documents)
        .where(and(eq(documents.userId, userId), inArray(documents.activeVersionId, versionIds)))
        .for("share");
      if (live.length !== versionIds.length) answer = { status: "removed", text: "", citations: [] };
    }
    await tx.insert(messages).values({
      id,
      conversationId: chatId,
      userId,
      role: "assistant",
      content: answer.text,
      citations: answer.citations.length ? answer.citations : null,
      status: answer.status,
    });
    if (answer.status === "ok") {
      await tx.insert(messageSources).values(versionIds.map((versionId) => ({ messageId: id, versionId })));
    }
    return answer;
  });
}

// Earlier turns, so follow-ups like "and in 2023?" make sense. Only question
// and answer pairs with a verified answer are included: a removed answer never
// goes back to the model, and a question left unanswered is dropped with its
// answer so the model doesn't try to answer it again.
async function loadHistory(chatId: string): Promise<ModelMessage[]> {
  const rows = await db
    .select({ role: messages.role, content: messages.content, status: messages.status })
    .from(messages)
    .where(eq(messages.conversationId, chatId))
    .orderBy(desc(messages.createdAt))
    .limit(12);
  const turns = rows.reverse();
  const history: ModelMessage[] = [];
  for (let i = 0; i + 1 < turns.length; i++) {
    const [q, a] = [turns[i]!, turns[i + 1]!];
    if (q.role !== "user" || a.role !== "assistant") continue;
    if (a.status === "ok") {
      history.push({ role: "user", content: q.content }, { role: "assistant", content: stripMarkers(a.content) });
    }
    i++;
  }
  return history.slice(-8);
}

// Rewrites a follow-up into a self-contained search query.
async function standaloneQuestion(history: ModelMessage[], question: string) {
  try {
    const transcript = history
      .slice(-4)
      .map((m) => `${m.role}: ${typeof m.content === "string" ? m.content : ""}`)
      .join("\n");
    const { text } = await generateText({
      model: fastModel(),
      instructions:
        "Rewrite the user's latest question as one self-contained search query, resolving references to earlier turns. Reply with the query only.",
      prompt: `${transcript}\n\nLatest question: ${question}`,
      maxOutputTokens: 200,
    });
    return text.trim() || question;
  } catch {
    return question;
  }
}

export async function listMessages(userId: string, chatId: string) {
  const rows = await db
    .select()
    .from(messages)
    .where(and(eq(messages.conversationId, chatId), eq(messages.userId, userId)))
    .orderBy(asc(messages.createdAt));
  return rows.map((m): ChatUIMessage => {
    if (m.role === "user") return { id: m.id, role: "user", parts: [{ type: "text", text: m.content }] };
    return {
      id: m.id,
      role: "assistant",
      parts: [{ type: "data-answer", id: "answer", data: { status: m.status, text: m.content, citations: m.citations ?? [] } }],
    };
  });
}
