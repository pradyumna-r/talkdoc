"use client";

import { UploadIcon } from "lucide-react";
import { useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { toast } from "@/components/ui/toast";
import { refreshData } from "@/hooks/use-data";
import { ApiError, api } from "@/lib/api";

export const ACCEPT = ".pdf,.docx,.pptx,.txt,.md";

async function send(file: File, opts: { documentId?: string; keepBoth?: boolean } = {}) {
  const form = new FormData();
  form.append("file", file);
  if (opts.documentId) form.append("documentId", opts.documentId);
  if (opts.keepBoth) form.append("keepBoth", "true");
  return api<{ documentId: string; versionId: string }>("/documents", { method: "POST", body: form });
}

/**
 * Uploads a new document. With `documentId`, uploads a new version of that
 * document instead. A new upload whose name matches an existing document asks
 * whether to replace it (new version) or keep both.
 */
export function UploadButton({
  documentId,
  label = "Upload",
  variant = "default",
}: {
  documentId?: string;
  label?: string;
  variant?: "default" | "outline";
}) {
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [conflict, setConflict] = useState<{ file: File; documentId: string; title: string } | null>(null);

  async function upload(file: File, opts: { documentId?: string; keepBoth?: boolean } = {}) {
    setBusy(true);
    try {
      await send(file, opts);
      toast.success(opts.documentId ? "New version uploaded" : "Document uploaded", {
        description: "It will be searchable once processing finishes. Until then, answers use the previous version.",
      });
      refreshData();
    } catch (e) {
      if (e instanceof ApiError && e.status === 409 && e.body.error === "duplicate_name") {
        setConflict({ file, documentId: String(e.body.documentId), title: String(e.body.title) });
      } else {
        toast.error("Upload failed", { description: (e as Error).message });
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <input
        ref={input}
        type="file"
        accept={ACCEPT}
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = "";
          if (file) void upload(file, { documentId });
        }}
      />
      <Button variant={variant} disabled={busy} onClick={() => input.current?.click()}>
        <UploadIcon />
        {busy ? "Uploading…" : label}
      </Button>
      <Dialog open={!!conflict} onOpenChange={(open) => !open && setConflict(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>“{conflict?.title}” already exists</DialogTitle>
            <DialogDescription>
              Replace it to make this file the new version. Once it finishes processing, the old version, and any
              answers that cited it, are deleted. Or keep both as separate documents.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => {
                const c = conflict!;
                setConflict(null);
                void upload(c.file, { keepBoth: true });
              }}
            >
              Keep both
            </Button>
            <Button
              onClick={() => {
                const c = conflict!;
                setConflict(null);
                void upload(c.file, { documentId: c.documentId });
              }}
            >
              Replace with new version
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
