import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { formatSwaggerCardLabel, normalizeUrl, parseMappingTable, parseMigrationLabel } from "../mapping.mjs";

const cell = (textContent, links = []) => ({
  textContent,
  querySelectorAll: () => links.map((l) => (typeof l === "string" ? { href: l, textContent: l } : l)),
});

function makeTable(rows) {
  const headers = [
    "id",
    "swagger linter",
    "tsp lib",
    "tsp linter PR",
    "PR created time",
    "PR merged time",
    "Status",
    "Is valid error rule",
    "Enabled in Spec repo",
    "is resource-related",
    "coverage report",
    "notes",
  ];
  return {
    tHead: { rows: [{ cells: headers.map((h) => cell(h)) }] },
    tBodies: [{
      rows: rows.map((r, i) => ({
        cells: [
          cell(String(i + 1)),
          cell(r.sw, r.swHref ? [{ href: r.swHref, textContent: r.sw }] : []),
          cell(r.tsp, r.tspLinks || []),
          cell(r.pr || "-"),
          cell("-"),
          cell(r.merged || "-"),
          cell(r.status || "Done"),
          cell(r.valid || "Yes"),
          cell(r.enabled || "Yes"),
          cell(r.resourceRelated || "-"),
          cell(r.cov ? "migration.md" : "-", r.cov ? [{ href: r.cov, textContent: "migration.md" }] : []),
          cell(r.notes || "-"),
        ],
      })),
    }],
  };
}

test("browser script URL changes with mapping.mjs to invalidate cached modules", async () => {
  const html = await readFile(new URL("../index.html", import.meta.url), "utf8");
  const source = await readFile(new URL("../mapping.mjs", import.meta.url), "utf8");
  const version = createHash("sha256").update(source.replace(/\r\n/g, "\n")).digest("hex").slice(0, 12);
  assert.ok(html.includes(`src="mapping.mjs?v=${version}"`));
});

test("Status Table is the default active tab and Mapping Graph is hidden initially", async () => {
  const html = await readFile(new URL("../index.html", import.meta.url), "utf8");
  assert.match(html, /id="tab-table"[^>]*aria-selected="true"/);
  assert.match(html, /id="tab-mapping"[^>]*aria-selected="false"/);
  assert.match(html, /id="panel-mapping"[^>]*class="hidden"/);
  assert.doesNotMatch(html, /id="panel-table"[^>]*class="[^"]*\bhidden\b/);
});

test("classifies 1:1, M:1, 1:M, M:N, Structural, and Unmapped cardinalities", () => {
  const table = makeTable([
    { sw: "OneToOne", tsp: "@azure-tools/typespec-azure-core/rule-1" },
    { sw: "ManyA", tsp: "@azure-tools/typespec-azure-resource-manager/rule-m1" },
    { sw: "ManyB", tsp: "@azure-tools/typespec-azure-resource-manager/rule-m1" },
    { sw: "OneToMany", tsp: "@azure-tools/typespec-azure-core/r-a, @azure-tools/typespec-azure-core/r-b" },
    { sw: "MnBridge", tsp: "@azure-tools/typespec-azure-resource-manager/mn-1, @azure-tools/typespec-azure-resource-manager/mn-2" },
    { sw: "MnSibling", tsp: "@azure-tools/typespec-azure-resource-manager/mn-1" },
    { sw: "StructRule", tsp: "TypeSpec structural" },
    { sw: "UnmappedRule", tsp: "-", status: "-", valid: "No", enabled: "No" },
  ]);

  const data = parseMappingTable(table);
  assert.equal(data.swById.get("sw:OneToOne").cardinality, "1:1");
  assert.equal(data.swById.get("sw:ManyA").cardinality, "M:1");
  assert.equal(data.swById.get("sw:ManyB").cardinality, "M:1");
  assert.equal(data.swById.get("sw:OneToMany").cardinality, "1:M");
  assert.equal(data.swById.get("sw:MnBridge").cardinality, "M:N");
  assert.equal(data.swById.get("sw:MnSibling").cardinality, "M:N");
  assert.equal(data.swById.get("sw:StructRule").cardinality, "Structural");
  assert.equal(data.swById.get("sw:UnmappedRule").cardinality, "Unmapped");
});

test("deduplicates identical migration.md URLs and links each unique report to its TSP rule", () => {
  const sharedUrl = "https://github.com/Azure/typespec-azure/blob/main/migration-evidence/tasks/path-validation/migration.md";
  const otherUrl = "https://github.com/msyyc/typespec-azure/blob/main/migration-evidence/tasks/other/migration.md";
  const table = makeTable([
    { sw: "PathA", tsp: "@azure-tools/typespec-azure-resource-manager/use-standard-resource-path", cov: sharedUrl },
    { sw: "PathB", tsp: "@azure-tools/typespec-azure-resource-manager/use-standard-resource-path", cov: sharedUrl + "/" },
    { sw: "RespA", tsp: "@azure-tools/typespec-azure-resource-manager/use-standard-response-codes", cov: sharedUrl },
    { sw: "RespB", tsp: "@azure-tools/typespec-azure-resource-manager/use-standard-response-codes", cov: otherUrl },
  ]);

  const data = parseMappingTable(table);
  assert.equal(data.migNodes.length, 2);

  const sharedNode = data.migById.get("mig:" + normalizeUrl(sharedUrl));
  assert.deepEqual(sharedNode.swaggerIds.sort(), ["sw:PathA", "sw:PathB", "sw:RespA"]);
  assert.deepEqual(sharedNode.tspIds.sort(), [
    "tsp:@azure-tools/typespec-azure-resource-manager/use-standard-resource-path",
    "tsp:@azure-tools/typespec-azure-resource-manager/use-standard-response-codes",
  ]);
  // (use-standard-resource-path -> sharedUrl) appears once even though PathA & PathB both reference it
  assert.equal(data.tspMigEdges.length, 3);
});

test("parseMigrationLabel extracts folder/filename and owner/repo", () => {
  const parsed = parseMigrationLabel(
    "https://github.com/Azure/typespec-azure/blob/migration-evidence/resource-path-validation/migration-evidence/tasks/resource-path-validation/migration.md",
  );
  assert.deepEqual(parsed, {
    label: "resource-path-validation/migration.md",
    sub: "Azure/typespec-azure",
  });
});

test("formatSwaggerCardLabel prefixes (R) only for resource-related rules", () => {
  const table = makeTable([
    { sw: "ResourceRule", tsp: "@azure-tools/typespec-azure-resource-manager/r1", resourceRelated: "Yes" },
    { sw: "NonResourceRule", tsp: "@azure-tools/typespec-azure-core/r2", resourceRelated: "No" },
    { sw: "UnclassifiedRule", tsp: "@azure-tools/typespec-azure-core/r3", resourceRelated: "-" },
  ]);
  const data = parseMappingTable(table);
  assert.equal(formatSwaggerCardLabel(data.swById.get("sw:ResourceRule")), "(R) ResourceRule");
  assert.equal(formatSwaggerCardLabel(data.swById.get("sw:NonResourceRule")), "NonResourceRule");
  assert.equal(formatSwaggerCardLabel(data.swById.get("sw:UnclassifiedRule")), "UnclassifiedRule");
});
