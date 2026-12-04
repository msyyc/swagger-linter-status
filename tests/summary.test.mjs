import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { calculateSummary, readTable } from "../summary.mjs";

const pr = "https://github.com/Azure/typespec-azure/pull/123";
const row = (changes = {}) => ({
  valid: "Yes", enabled: "No", status: "Done", merged: "-", prs: [], ...changes,
});

test("browser script URL changes with the summary code to invalidate cached modules", async () => {
  const html = await readFile(new URL("../index.html", import.meta.url), "utf8");
  const source = await readFile(new URL("../summary.mjs", import.meta.url), "utf8");
  const version = createHash("sha256").update(source.replace(/\r\n/g, "\n")).digest("hex").slice(0, 12);
  assert.ok(html.includes(`src="summary.mjs?v=${version}"`));
});

test("counts reviews per rule, including shared PRs, and excludes non-merged work", () => {
  const rows = [
    row({ enabled: "Yes" }),
    row({ prs: [pr], merged: "2026-12-03" }),
    row({ prs: [pr], merged: "2026-12-03" }),
    row({ prs: [pr, pr.replace("/123", "/456")], status: "Doing" }),
    row({ prs: [pr], status: "Doing" }),
    row({ status: "Doing" }),
    row({ status: "Not started" }),
    row({ valid: "No", status: "-" }),
    row({ merged: "2026-12-03" }),
  ];
  assert.deepEqual(calculateSummary(rows), {
    "total-rules": 9, "valid-rules": 8, "enabled-rules": 1,
    "merged-not-enabled": 2, "review-prs": 2, "not-started": 1,
  });
  rows[6].enabled = "Yes";
  rows[6].status = "Done";
  assert.equal(calculateSummary(rows)["enabled-rules"], 2);
  assert.equal(calculateSummary(rows)["not-started"], 0);
});

test("reads linked values by header and ignores issue links in the PR column", () => {
  const cell = (textContent, links = []) => ({
    textContent, querySelectorAll: () => links.map((href) => ({ href })),
  });
  const table = {
    tHead: { rows: [{ cells: [
      cell("Status"), cell("tsp linter PR"), cell("Enabled in Spec repo"),
      cell("PR merged time"), cell("Is valid error rule"),
    ] }] },
    tBodies: [{ rows: [{ cells: [
      cell(" Doing "), cell("", [pr + "/", pr.replace("/pull/", "/issues/")]),
      cell(" Yes "), cell(" - "), cell(" Yes "),
    ] }] }],
  };
  assert.deepEqual(readTable(table), [
    row({ enabled: "Yes", status: "Doing", prs: [pr] }),
  ]);
});

test("counts enabled rules only after completion, not while their PR is in review", () => {
  const rows = [
    row({ enabled: "Yes" }),
    row({ enabled: "Yes", status: "Doing", prs: [pr] }),
  ];
  assert.equal(calculateSummary(rows)["enabled-rules"], 1);
  rows[1].status = "Done";
  assert.equal(calculateSummary(rows)["enabled-rules"], 2);
});

test("published table produces the agreed summaries", async () => {
  const html = await readFile(new URL("../index.html", import.meta.url), "utf8");
  const text = (value) => value.replace(/<[^>]*>/g, "").trim();
  const table = html.match(/<table\b[^>]*>[\s\S]*?<\/table>/)[0];
  const cells = (markup, tag) => Array.from(
    markup.matchAll(new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`, "g")),
    ([, content]) => ({
      textContent: text(content),
      querySelectorAll: () => Array.from(content.matchAll(/href="([^"]+)"/g), ([, href]) => ({ href })),
    }),
  );
  const parsed = {
    tHead: { rows: [{ cells: cells(table.match(/<thead>([\s\S]*?)<\/thead>/)[1], "th") }] },
    tBodies: [{ rows: Array.from(
      table.match(/<tbody>([\s\S]*?)<\/tbody>/)[1].matchAll(/<tr>([\s\S]*?)<\/tr>/g),
      ([, markup]) => ({ cells: cells(markup, "td") }),
    ) }],
  };
  assert.deepEqual(calculateSummary(readTable(parsed)), {
    "total-rules": 125, "valid-rules": 122, "enabled-rules": 62,
    "merged-not-enabled": 31, "review-prs": 13, "not-started": 16,
  });
  const summary = calculateSummary(readTable(parsed));
  assert.equal(
    summary["valid-rules"],
    summary["enabled-rules"] + summary["merged-not-enabled"] + summary["review-prs"] + summary["not-started"],
  );
  const outputs = Object.fromEntries(
    Object.keys(calculateSummary([])).map((id) => [id, { textContent: "-" }]),
  );
  let onChange;
  globalThis.document = {
    getElementById: (id) => id === "rules" ? parsed : outputs[id],
  };
  globalThis.MutationObserver = class {
    constructor(callback) { onChange = callback; }
    observe(target) { assert.equal(target, parsed); }
  };
  try {
    await import("../summary.mjs?browser-test");
    assert.equal(outputs["enabled-rules"].textContent, "62");
    assert.equal(outputs["review-prs"].textContent, "13");
    const enabledIndex = parsed.tHead.rows[0].cells.findIndex(
      (cell) => cell.textContent === "Enabled in Spec repo",
    );
    parsed.tBodies[0].rows[0].cells[enabledIndex].textContent = "No";
    onChange();
    assert.equal(outputs["enabled-rules"].textContent, "61");
    const statusIndex = parsed.tHead.rows[0].cells.findIndex(
      (cell) => cell.textContent === "Status",
    );
    parsed.tBodies[0].rows.find(
      (row) => row.cells[statusIndex].textContent === "Doing",
    ).cells[statusIndex].textContent = "Done";
    onChange();
    assert.equal(outputs["review-prs"].textContent, "12");
  } finally {
    delete globalThis.document;
    delete globalThis.MutationObserver;
  }
});
