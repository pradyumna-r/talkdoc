import assert from "node:assert/strict";
import { test } from "node:test";
import { verifyAnswer, type Excerpt } from "./cite.ts";

const ex = (n: number, content: string): Excerpt => ({
  n,
  chunkId: `c${n}`,
  documentId: "d",
  versionId: "v",
  documentTitle: "Lease",
  context: "Lease › Fees",
  content,
  pageStart: n,
  pageEnd: n,
});

const excerpts = [
  ex(1, "The tenant may terminate with **90 days’ notice**."),
  ex(2, "| Fee | Amount |\n| --- | --- |\n| Early termination | $4,500 |"),
  ex(3, "Pets are not allowed."),
];

test("keeps verified citations, drops fabricated ones, and renumbers in order of use", () => {
  const raw = `Termination needs 90 days' notice [3][1]. The fee is $4,500 [2].
<quotes>
[1] "may terminate with 90 days' notice"
[2] "Early termination | $4,500"
[3] "Pets are allowed"
</quotes>`;
  const r = verifyAnswer(raw, excerpts);
  assert.equal(r.status, "ok");
  // [3]'s quote is not in excerpt 3 ("not allowed"), so its marker is removed.
  assert.equal(r.text, "Termination needs 90 days' notice [1]. The fee is $4,500 [2].");
  assert.deepEqual(
    r.citations.map((c) => [c.n, c.chunkId]),
    [
      [1, "c1"],
      [2, "c2"],
    ],
  );
});

test("a quote that exists in a different excerpt than the one cited is rejected", () => {
  const raw = `No pets [1].\n<quotes>\n[1] "Pets are not allowed"\n</quotes>`;
  assert.equal(verifyAnswer(raw, excerpts).status, "no_answer");
});

test("an answer with no quotes block, or NOT_FOUND, is not shown as an answer", () => {
  assert.equal(verifyAnswer("The fee is $4,500 [2].", excerpts).status, "no_answer");
  assert.equal(verifyAnswer("NOT_FOUND", excerpts).status, "no_answer");
});
