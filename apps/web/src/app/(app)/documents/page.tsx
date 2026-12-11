"use client";

import { FileTextIcon } from "lucide-react";
import Link from "next/link";
import { DeleteDocument } from "@/components/delete-document";
import { StatusBadge } from "@/components/status-badge";
import { Skeleton } from "@/components/ui/skeleton";
import { UploadButton } from "@/components/upload-button";
import { useDocuments } from "@/hooks/use-data";

export default function DocumentsPage() {
  const { documents } = useDocuments();

  return (
    <div className="mx-auto w-full max-w-3xl overflow-y-auto px-6 py-8">
      <div className="mb-6 flex items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold">Documents</h1>
          <p className="text-sm text-muted-foreground">
            PDF, Word, PowerPoint, text or Markdown. Only you can see them.
          </p>
        </div>
        <UploadButton />
      </div>

      {!documents && (
        <div className="flex flex-col gap-2">
          <Skeleton className="h-16" />
          <Skeleton className="h-16" />
        </div>
      )}
      {documents?.length === 0 && (
        <div className="flex flex-col items-center gap-3 rounded-xl border border-dashed px-6 py-16 text-center">
          <FileTextIcon className="size-8 text-muted-foreground" />
          <p className="font-medium">No documents yet</p>
          <p className="max-w-sm text-sm text-muted-foreground">
            Upload a contract, policy, manual or report, then ask questions
            about it in plain language.
          </p>
          <UploadButton label="Upload your first document" />
        </div>
      )}
      {!!documents?.length && (
        <ul className="flex flex-col divide-y rounded-xl border">
          {documents.map((d) => (
            <li key={d.id} className="flex items-center gap-3 px-4 py-3">
              <FileTextIcon className="size-5 shrink-0 text-muted-foreground" />
              <div className="min-w-0 flex-1">
                <Link
                  href={`/documents/${d.id}`}
                  className="block truncate font-medium hover:underline"
                >
                  {d.title}
                </Link>
                <p className="truncate text-xs text-muted-foreground">
                  {d.active
                    ? `v${d.active.versionNumber} · ${d.active.fileName}${d.active.pageCount ? ` · ${d.active.pageCount} pages` : ""}`
                    : (d.pending?.fileName ?? "")}
                </p>
              </div>
              <div className="flex shrink-0 items-center gap-1.5">
                {d.active && <StatusBadge version={d.active} />}
                {d.pending && (
                  <StatusBadge
                    version={d.pending}
                    prefix={
                      d.active ? `v${d.pending.versionNumber}` : undefined
                    }
                  />
                )}
                <DeleteDocument id={d.id} title={d.title} />
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
