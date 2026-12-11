import { Mistral } from "@mistralai/mistralai";
import { env } from "../env.ts";
import type { Page } from "./chunker.ts";

// Mistral OCR returns each page as Markdown with tables as inline Markdown
// tables (tableFormat left unset on purpose). The file is sent inline as
// base64 rather than uploaded, so Mistral does not store it.

export const OCR_MIME_TYPES = new Set([
  "application/pdf",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation",
]);
export const TEXT_MIME_TYPES = new Set(["text/plain", "text/markdown"]);

const mistral = () => new Mistral({ apiKey: env.MISTRAL_API_KEY });

export async function parseDocument(file: Buffer, mimeType: string): Promise<Page[]> {
  if (TEXT_MIME_TYPES.has(mimeType)) {
    // Plain text has no pages; treat it as a single page.
    return [{ index: 1, markdown: file.toString("utf8") }];
  }
  if (!OCR_MIME_TYPES.has(mimeType)) throw new Error(`Unsupported file type: ${mimeType}`);

  const res = await mistral().ocr.process({
    model: "mistral-ocr-latest",
    document: { type: "document_url", documentUrl: `data:${mimeType};base64,${file.toString("base64")}` },
    includeImageBase64: false,
  });
  // Mistral pages are 0-based; users read 1-based page numbers.
  return res.pages.map((p) => ({ index: p.index + 1, markdown: p.markdown }));
}
