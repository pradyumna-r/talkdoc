import assert from "node:assert/strict";
import { test } from "node:test";
import { chunkPages } from "./chunker.ts";

const header = "| Year | Rate | Region |\n| --- | --- | --- |";

test("a table that continues on the next page is merged, keeps its header, and spans both pages", () => {
  const chunks = chunkPages("Report", [
    { index: 3, markdown: `# Rates\n\nTable 2: Interest by year\n\n${header}\n| 2021 | 3.1% | EU |\n| 2022 | 3.8% | EU |` },
    { index: 4, markdown: `${header}\n| 2023 | 4.2% | US |\n\n## Notes\n\nRates are nominal.` },
  ]);
  const tables = chunks.filter((c) => c.kind === "table");
  assert.equal(tables.length, 1);
  const t = tables[0]!;
  assert.equal(t.pageStart, 3);
  assert.equal(t.pageEnd, 4);
  // Header appears once; all three data rows are present.
  assert.equal(t.content.split("\n").filter((l) => l.includes("Year")).length, 1);
  assert.match(t.content, /2021[\s\S]*2022[\s\S]*2023/);
  assert.equal(t.context, "Report › Rates › Table 2: Interest by year");
  // The caption is not duplicated as its own prose chunk.
  assert.ok(!chunks.some((c) => c.kind === "text" && c.content.includes("Table 2")));
  assert.equal(chunks.at(-1)!.context, "Report › Rates › Notes");
});

test("tables with different column counts on consecutive pages stay separate", () => {
  const chunks = chunkPages("Doc", [
    { index: 1, markdown: `${header}\n| 2021 | 3.1% | EU |` },
    { index: 2, markdown: `| A | B |\n| --- | --- |\n| 1 | 2 |` },
  ]);
  assert.equal(chunks.filter((c) => c.kind === "table").length, 2);
});

test("a big table is split by rows and every piece repeats the header", () => {
  const rows = Array.from({ length: 300 }, (_, i) => `| ${2000 + i} | ${i}.5% | Region number ${i} |`);
  const chunks = chunkPages("Doc", [{ index: 1, markdown: `${header}\n${rows.join("\n")}` }]);
  assert.ok(chunks.length > 1);
  const seen: string[] = [];
  for (const c of chunks) {
    const lines = c.content.split("\n");
    assert.equal(lines[0], "| Year | Rate | Region |");
    assert.match(lines[1]!, /---/);
    seen.push(...lines.slice(2));
    assert.match(c.context, /\(rows \d+–\d+ of 300\)$/);
  }
  assert.deepEqual(seen, rows);
});

test("headings reset the section path and prose is packed up to the target size", () => {
  const para = "word ".repeat(200).trim();
  const chunks = chunkPages("Manual", [
    { index: 1, markdown: `# Setup\n\n${para}\n\n${para}\n\n## Wiring\n\nShort.` },
    { index: 2, markdown: `# Safety\n\nDo not open.` },
  ]);
  assert.deepEqual(
    chunks.map((c) => [c.context, c.pageStart]),
    [
      ["Manual › Setup", 1],
      ["Manual › Setup", 1],
      ["Manual › Setup › Wiring", 1],
      ["Manual › Safety", 2],
    ],
  );
});
