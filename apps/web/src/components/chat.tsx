"use client";

import { useChat } from "@ai-sdk/react";
import { DefaultChatTransport } from "ai";
import { ArrowUpIcon, Loader2Icon, SquareIcon } from "lucide-react";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { Answer, Markdown } from "@/components/answer";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { refreshData, useDocuments, useSuggestions } from "@/hooks/use-data";
import type { ChatUIMessage } from "@/lib/api";

export function Chat({
  chatId,
  initialMessages = [],
  initialInput = "",
  onFirstMessage,
}: {
  chatId: string;
  initialMessages?: ChatUIMessage[];
  initialInput?: string;
  onFirstMessage?: () => void;
}) {
  const [input, setInput] = useState(initialInput);
  const bottom = useRef<HTMLDivElement>(null);
  const { messages, sendMessage, status, stop, error } = useChat<ChatUIMessage>({
    id: chatId,
    messages: initialMessages,
    transport: new DefaultChatTransport<ChatUIMessage>({
      api: "/api/chat",
      credentials: "same-origin",
      // The server owns the history; send only the new message.
      prepareSendMessagesRequest: ({ messages, id }) => ({ body: { chatId: id, message: messages.at(-1) } }),
    }),
    onFinish: () => refreshData(),
  });
  const busy = status === "submitted" || status === "streaming";

  useEffect(() => {
    bottom.current?.scrollIntoView({ block: "end" });
  }, [messages]);

  function ask(text: string) {
    const q = text.trim();
    if (!q || busy) return;
    if (messages.length === 0) onFirstMessage?.();
    setInput("");
    void sendMessage({ text: q });
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto flex max-w-3xl flex-col gap-6 px-6 py-8">
          {messages.length === 0 && <Welcome onPick={ask} />}
          {messages.map((m) =>
            m.role === "user" ? (
              <div key={m.id} className="ml-auto max-w-[85%] rounded-2xl bg-muted px-4 py-2 text-sm whitespace-pre-wrap">
                {m.parts.map((p) => (p.type === "text" ? p.text : "")).join("")}
              </div>
            ) : (
              <AssistantMessage key={m.id} message={m} />
            ),
          )}
          {status === "submitted" && (
            <p className="flex items-center gap-2 text-sm text-muted-foreground">
              <Loader2Icon className="size-4 animate-spin" /> Searching your documents…
            </p>
          )}
          {error && <p className="text-sm text-destructive">{error.message || "Something went wrong. Please try again."}</p>}
          <div ref={bottom} />
        </div>
      </div>
      <form
        className="mx-auto w-full max-w-3xl px-6 pb-6"
        onSubmit={(e) => {
          e.preventDefault();
          ask(input);
        }}
      >
        <div className="flex items-end gap-2 rounded-2xl border bg-background p-2 shadow-sm focus-within:ring-2 focus-within:ring-ring/30">
          <Textarea
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                ask(input);
              }
            }}
            placeholder="Ask a question about your documents…"
            rows={1}
            className="max-h-40 min-h-9 resize-none border-0 shadow-none focus-visible:ring-0"
          />
          {busy ? (
            <Button type="button" size="icon" variant="outline" aria-label="Stop" onClick={() => stop()}>
              <SquareIcon />
            </Button>
          ) : (
            <Button type="submit" size="icon" aria-label="Send" disabled={!input.trim()}>
              <ArrowUpIcon />
            </Button>
          )}
        </div>
        <p className="mt-2 text-center text-xs text-muted-foreground">
          Answers come only from your documents, and each claim is checked against the quoted source.
        </p>
      </form>
    </div>
  );
}

function AssistantMessage({ message }: { message: ChatUIMessage }) {
  const verified = message.parts.find((p) => p.type === "data-answer");
  if (verified) return <Answer answer={verified.data} />;
  // Raw text while the model streams; replaced by the verified answer when it finishes.
  const raw = message.parts
    .map((p) => (p.type === "text" ? p.text : ""))
    .join("")
    .split("<quotes>")[0]!
    .replace(/\[\d+\]/g, "");
  return (
    <div className="opacity-70">
      {raw.trim() && raw.trim() !== "NOT_FOUND" && <Markdown text={raw} />}
      <p className="mt-1 flex items-center gap-2 text-xs text-muted-foreground">
        <Loader2Icon className="size-3 animate-spin" /> Checking every claim against its source…
      </p>
    </div>
  );
}

function Welcome({ onPick }: { onPick: (q: string) => void }) {
  const suggestions = useSuggestions();
  const { documents } = useDocuments();
  const ready = documents?.filter((d) => d.active);

  return (
    <div className="mt-[12vh] flex flex-col items-center text-center">
      <h1 className="text-2xl font-semibold">Ask your documents</h1>
      {documents && ready?.length === 0 ? (
        <p className="mt-2 max-w-md text-sm text-muted-foreground">
          {documents.length === 0 ? "You haven’t uploaded anything yet. " : "Your documents are still processing. "}
          <Link href="/documents" className="text-foreground underline underline-offset-4">
            {documents.length === 0 ? "Upload a document" : "See progress"}
          </Link>{" "}
          to get started.
        </p>
      ) : (
        <p className="mt-2 max-w-md text-sm text-muted-foreground">
          Searching {ready?.length ?? "…"} document{ready?.length === 1 ? "" : "s"}. Every answer cites the page it
          came from.
        </p>
      )}
      {!!suggestions?.length && (
        <div className="mt-6 grid w-full max-w-2xl gap-2 sm:grid-cols-2">
          {suggestions.map((s) => (
            <button
              key={s.question}
              type="button"
              onClick={() => onPick(s.question)}
              className="rounded-xl border px-3 py-2 text-left text-sm hover:bg-muted"
            >
              {s.question}
              <span className="mt-0.5 block truncate text-xs text-muted-foreground">{s.title}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
