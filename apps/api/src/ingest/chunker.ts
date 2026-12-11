// Turns per-page Markdown (as returned by Mistral OCR) into retrieval chunks.
//
// Rules:
// - Chunks follow the document's structure: a heading starts a new chunk,
//   paragraphs are packed together up to TARGET_WORDS.
// - A table is never mixed with prose and never split from its header row.
//   Small tables are one chunk; big tables are split by rows and every piece
//   repeats the header.
// - A table that ends one page and continues at the top of the next page
//   (same column count) is merged before chunking.
// - Every chunk gets a context line ("Doc › Section › Table (rows 41–80)")
//   that is embedded and searched with it, so a bare row such as
//   "| FY2023 | 4.2% |" is still findable by what it means.

export type Page = { index: number; markdown: string };

export type Chunk = {
  kind: "text" | "table";
  context: string;
  content: string;
  pageStart: number;
  pageEnd: number;
};

type Block =
  | { type: "heading"; level: number; text: string; page: number }
  | { type: "para"; text: string; page: number }
  | { type: "table"; header: string[]; rows: string[]; caption?: string; pageStart: number; pageEnd: number };

export const TARGET_WORDS = 350;
export const MAX_WORDS = 500;
const TABLE_ROWS_PER_CHUNK_MIN = 5;

const words = (s: string) => (s.match(/\S+/g) ?? []).length;
const isTableLine = (l: string) => /^\s*\|.*\|\s*$/.test(l);
const isSeparator = (l: string) => /^\s*\|(\s*:?-{3,}:?\s*\|)+\s*$/.test(l);
const columnCount = (row: string) => row.trim().replace(/^\||\|$/g, "").split("|").length;

function parsePage(page: Page): Block[] {
  const blocks: Block[] = [];
  const lines = page.markdown
    // Image placeholders carry no text we can search.
    .replace(/!?\[[^\]]*\]\(img-[^)]*\)|\[image: [^\]]*\]/g, "")
    .split("\n");
  let para: string[] = [];
  const flushPara = () => {
    const text = para.join("\n").trim();
    if (text) blocks.push({ type: "para", text, page: page.index });
    para = [];
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    const heading = /^(#{1,6})\s+(.*)$/.exec(line);
    if (heading) {
      flushPara();
      blocks.push({ type: "heading", level: heading[1]!.length, text: heading[2]!.trim(), page: page.index });
      continue;
    }
    if (isTableLine(line)) {
      flushPara();
      const tableLines: string[] = [];
      while (i < lines.length && isTableLine(lines[i]!)) tableLines.push(lines[i++]!.trim());
      i--;
      const hasHeader = tableLines.length > 1 && isSeparator(tableLines[1]!);
      const header = hasHeader ? tableLines.slice(0, 2) : [];
      const rows = (hasHeader ? tableLines.slice(2) : tableLines).filter((l) => !isSeparator(l));
      const prev = blocks.at(-1);
      // A short line right above a table is usually its caption ("Table 3: ...").
      let caption: string | undefined;
      if (prev?.type === "para" && prev.text.length <= 160 && !prev.text.includes("\n")) {
        caption = prev.text;
      }
      blocks.push({ type: "table", header, rows, caption, pageStart: page.index, pageEnd: page.index });
      continue;
    }
    if (line.trim() === "") flushPara();
    else para.push(line);
  }
  flushPara();
  return blocks;
}

// Merge a table that continues across a page break.
function mergeAcrossPages(pages: Block[][]): Block[] {
  const out: Block[] = [];
  for (const blocks of pages) {
    const first = blocks[0];
    const last = out.at(-1);
    if (first?.type === "table" && last?.type === "table") {
      const lastCols = columnCount(last.header[0] ?? last.rows[0] ?? "");
      const firstCols = columnCount(first.header[0] ?? first.rows[0] ?? "");
      if (lastCols === firstCols) {
        const sameHeader = first.header.length > 0 && first.header[0] === last.header[0];
        // A continuation either repeats the header or has none. A different
        // header row is really a data row that OCR mistook for a header.
        const continued = sameHeader ? [] : first.header.filter((l) => !isSeparator(l));
        last.rows.push(...continued, ...first.rows);
        last.pageEnd = first.pageEnd;
        out.push(...blocks.slice(1));
        continue;
      }
    }
    out.push(...blocks);
  }
  return out;
}

export function chunkPages(title: string, pages: Page[]): Chunk[] {
  const blocks = mergeAcrossPages(pages.map(parsePage));
  const chunks: Chunk[] = [];
  const headings: { level: number; text: string }[] = [];
  const context = () => [title, ...headings.map((h) => h.text)].join(" › ");

  let buf: { text: string; page: number }[] = [];
  const flush = () => {
    if (!buf.length) return;
    chunks.push({
      kind: "text",
      context: context(),
      content: buf.map((b) => b.text).join("\n\n"),
      pageStart: buf[0]!.page,
      pageEnd: buf.at(-1)!.page,
    });
    buf = [];
  };
  const bufWords = () => buf.reduce((n, b) => n + words(b.text), 0);

  for (const block of blocks) {
    if (block.type === "heading") {
      flush();
      while (headings.length && headings.at(-1)!.level >= block.level) headings.pop();
      headings.push({ level: block.level, text: block.text });
      continue;
    }
    if (block.type === "para") {
      // Very long paragraphs are split on sentence boundaries.
      for (const piece of splitLong(block.text)) {
        if (buf.length && bufWords() + words(piece) > TARGET_WORDS) flush();
        buf.push({ text: piece, page: block.page });
      }
      continue;
    }

    // Table. Drop its caption from the prose buffer; it goes in the context.
    if (block.caption && buf.at(-1)?.text === block.caption) buf.pop();
    flush();
    const base = context() + (block.caption ? ` › ${block.caption}` : "");
    const header = block.header.join("\n");
    const total = words(header) + block.rows.reduce((n, r) => n + words(r), 0);
    if (total <= MAX_WORDS) {
      chunks.push({
        kind: "table",
        context: base,
        content: [header, ...block.rows].filter(Boolean).join("\n"),
        pageStart: block.pageStart,
        pageEnd: block.pageEnd,
      });
      continue;
    }
    const avgRowWords = Math.max(1, (total - words(header)) / Math.max(1, block.rows.length));
    const perChunk = Math.max(TABLE_ROWS_PER_CHUNK_MIN, Math.floor((TARGET_WORDS - words(header)) / avgRowWords));
    const span = block.pageEnd - block.pageStart;
    for (let r = 0; r < block.rows.length; r += perChunk) {
      const rows = block.rows.slice(r, r + perChunk);
      const end = Math.min(r + perChunk, block.rows.length);
      // Pages of a split table are estimated by row position.
      const pageAt = (row: number) => block.pageStart + Math.floor((row / block.rows.length) * (span + 1));
      chunks.push({
        kind: "table",
        context: `${base} (rows ${r + 1}–${end} of ${block.rows.length})`,
        content: [header, ...rows].filter(Boolean).join("\n"),
        pageStart: Math.min(pageAt(r), block.pageEnd),
        pageEnd: Math.min(pageAt(end - 1), block.pageEnd),
      });
    }
  }
  flush();
  return chunks;
}

function splitLong(text: string): string[] {
  if (words(text) <= MAX_WORDS) return [text];
  const sentences = text.match(/[^.!?]+[.!?]+(\s+|$)|[^.!?]+$/g) ?? [text];
  const out: string[] = [];
  let cur = "";
  for (const s of sentences) {
    if (cur && words(cur) + words(s) > TARGET_WORDS) {
      out.push(cur.trim());
      cur = "";
    }
    cur += s;
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}
