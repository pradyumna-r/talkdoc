"use client";

import { ArrowLeftIcon, ExternalLinkIcon } from "lucide-react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { DeleteDocument } from "@/components/delete-document";
import { StatusBadge } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { UploadButton } from "@/components/upload-button";
import { useDocument } from "@/hooks/use-data";

export default function DocumentPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const { data: doc, error } = useDocument(id);

  if (error) return <p className="p-8 text-sm text-muted-foreground">This document doesn’t exist or was deleted.</p>;
  if (!doc) return <Skeleton className="m-8 h-40" />;

  return (
    <div className="mx-auto w-full max-w-3xl overflow-y-auto px-6 py-8">
      <Link href="/documents" className="mb-4 inline-flex items-center gap-1 text-sm text-muted-foreground hover:underline">
        <ArrowLeftIcon className="size-4" /> Documents
      </Link>
      <div className="mb-6 flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <h1 className="truncate text-xl font-semibold">{doc.title}</h1>
          <div className="mt-1 flex flex-wrap items-center gap-1.5 text-sm text-muted-foreground">
            {doc.active && (
              <>
                <span>
                  v{doc.active.versionNumber} · {doc.active.fileName}
                  {doc.active.pageCount ? ` · ${doc.active.pageCount} pages` : ""}
                </span>
                <StatusBadge version={doc.active} />
              </>
            )}
            {doc.pending && <StatusBadge version={doc.pending} prefix={`v${doc.pending.versionNumber}`} />}
          </div>
          {doc.pending?.status === "failed" && (
            <p className="mt-2 text-sm text-destructive">Processing failed: {doc.pending.error}</p>
          )}
        </div>
        <div className="flex items-center gap-2">
          {doc.active && (
            <Button variant="outline" render={<a href={`/api/documents/${doc.id}/file`} target="_blank" rel="noreferrer" />}>
              <ExternalLinkIcon /> Open file
            </Button>
          )}
          <UploadButton documentId={doc.id} label="Upload new version" variant="outline" />
          <DeleteDocument id={doc.id} title={doc.title} onDeleted={() => router.replace("/documents")} />
        </div>
      </div>

      {doc.active?.summary ? (
        <section className="mb-6 rounded-xl border p-4">
          <h2 className="mb-2 text-sm font-medium">What’s in this document</h2>
          <p className="text-sm leading-relaxed">{doc.active.summary}</p>
          <p className="mt-2 text-xs text-muted-foreground">Written by AI from the document text. Check the source for anything important.</p>
        </section>
      ) : (
        !doc.active && <p className="text-sm text-muted-foreground">A summary appears here once the document is processed.</p>
      )}

      {!!doc.active?.suggestedQuestions?.length && (
        <section>
          <h2 className="mb-2 text-sm font-medium">Questions this document answers</h2>
          <div className="flex flex-col items-start gap-2">
            {doc.active.suggestedQuestions.map((q) => (
              <Button key={q} variant="outline" className="h-auto whitespace-normal py-1.5 text-left" render={<Link href={`/?q=${encodeURIComponent(q)}`} />}>
                {q}
              </Button>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
