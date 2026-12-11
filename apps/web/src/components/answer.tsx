"use client";

import { FileTextIcon } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import ReactMarkdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import type { AnswerPart, Citation } from "@/lib/api";

export const NO_ANSWER_TEXT =
  "I couldn't find a reliable answer to that in your documents. Try rephrasing, or check that the right document is uploaded and has finished processing.";

const pages = (c: Citation) => (c.pageStart === c.pageEnd ? `p. ${c.pageStart}` : `pp. ${c.pageStart}–${c.pageEnd}`);

// Answers are rendered without raw HTML, images or real links, so text that a
// hostile document smuggled into an answer can't make the browser fetch
// anything (the image-URL exfiltration attack).
const safe: Components = {
  img: () => null,
  a: ({ children }) => <span>{children}</span>,
  table: ({ children }) => (
    <div className="my-2 overflow-x-auto">
      <table className="w-full border-collapse text-sm">{children}</table>
    </div>
  ),
  th: ({ children }) => <th className="border px-2 py-1 text-left font-medium">{children}</th>,
  td: ({ children }) => <td className="border px-2 py-1 align-top">{children}</td>,
};

export function Markdown({ text, components }: { text: string; components?: Components }) {
  return (
    <div className="prose-answer text-sm leading-relaxed [&_li]:ml-5 [&_ol]:list-decimal [&_p]:my-2 [&_ul]:list-disc">
      <ReactMarkdown remarkPlugins={[remarkGfm]} skipHtml components={{ ...safe, ...components }}>
        {text}
      </ReactMarkdown>
    </div>
  );
}

export function Answer({ answer }: { answer: AnswerPart }) {
  const [open, setOpen] = useState<Citation | null>(null);

  if (answer.status === "removed") {
    return (
      <p className="text-sm italic text-muted-foreground">
        This answer was removed because the document it came from was replaced or deleted.
      </p>
    );
  }
  if (answer.status === "no_answer") return <p className="text-sm text-muted-foreground">{NO_ANSWER_TEXT}</p>;

  const byN = new Map(answer.citations.map((c) => [c.n, c]));
  // [n] markers become links to "#cite-n", which the renderer turns into buttons.
  const text = answer.text.replace(/\[(\d+)\]/g, (m, n: string) => (byN.has(Number(n)) ? `[${n}](#cite-${n})` : ""));

  return (
    <div>
      <Markdown
        text={text}
        components={{
          a: ({ href, children }) => {
            const c = href?.startsWith("#cite-") ? byN.get(Number(href.slice(6))) : undefined;
            if (!c) return <span>{children}</span>;
            return (
              <button
                type="button"
                onClick={() => setOpen(c)}
                title={`${c.documentTitle}, ${pages(c)}`}
                className="mx-0.5 inline-flex h-4.5 min-w-4.5 -translate-y-px items-center justify-center rounded bg-primary/10 px-1 align-baseline text-[11px] font-medium text-primary hover:bg-primary/20"
              >
                {c.n}
              </button>
            );
          },
        }}
      />
      <div className="mt-3 flex flex-col gap-1">
        {answer.citations.map((c) => (
          <button
            key={c.n}
            type="button"
            onClick={() => setOpen(c)}
            className="flex items-start gap-2 rounded-md px-2 py-1 text-left text-xs text-muted-foreground hover:bg-muted"
          >
            <span className="mt-px font-medium text-primary">[{c.n}]</span>
            <FileTextIcon className="mt-px size-3.5 shrink-0" />
            <span className="min-w-0">
              <span className="font-medium text-foreground">{c.documentTitle}</span>, {pages(c)} — “{c.quote}”
            </span>
          </button>
        ))}
      </div>
      <SourceDialog citation={open} onClose={() => setOpen(null)} />
    </div>
  );
}

function SourceDialog({ citation: c, onClose }: { citation: Citation | null; onClose: () => void }) {
  return (
    <Dialog open={!!c} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-2xl">
        {c && (
          <>
            <DialogHeader>
              <DialogTitle>
                [{c.n}] {c.documentTitle}, {pages(c)}
              </DialogTitle>
              <DialogDescription>{c.context}</DialogDescription>
            </DialogHeader>
            <blockquote className="border-l-2 border-primary bg-primary/5 px-3 py-2 text-sm">“{c.quote}”</blockquote>
            <p className="text-xs font-medium text-muted-foreground">Full passage the answer was checked against</p>
            <div className="rounded-lg border bg-muted/30 px-3">
              <Markdown text={c.content} />
            </div>
            <Link href={`/documents/${c.documentId}`} className="text-sm underline underline-offset-4">
              Open document
            </Link>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
