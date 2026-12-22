import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { calculateSummary, readTable } from "../summary.mjs";

const pr = "https://github.com/Azure/typespec-azure/pull/123";
const row = (changes = {}) => ({
  valid: "Yes", enabled: "No", status: "Done", merged: "-", resourceRelated: "-", coverage: "-", prs: [], ...changes,
});

test("browser script URL changes with the summary code to invalidate cached modules", async () => {
  const html = await readFile(new URL("../index.html", import.meta.url), "utf8");
  const source = await readFile(new URL("../summary.mjs", import.meta.url), "utf8");
  const version = createHash("sha256").update(source.replace(/\r\n/g, "\n")).digest("hex").slice(0, 12);
  assert.ok(html.includes(`src="summary.mjs?v=${version}"`));
});

test("counts valid, enabled, merged-not-enabled, and missing coverage reports", () => {
  const rows = [
    row({ enabled: "Yes", resourceRelated: "Yes", coverage: "No" }),
    row({ prs: [pr], merged: "2026-12-03", resourceRelated: "Yes", coverage: "migration.md" }),
    row({ prs: [pr], merged: "2026-12-03", resourceRelated: "No", coverage: "no" }),
    row({ prs: [pr, pr.replace("/123", "/456")], status: "Doing" }),
    row({ prs: [pr], status: "Doing" }),
    row({ status: "Doing" }),
    row({ status: "Not started", resourceRelated: "-", coverage: "No" }),
    row({ valid: "No", status: "-" }),
    row({ merged: "2026-12-03" }),
  ];
  assert.deepEqual(calculateSummary(rows), {
    "total-rules": 9, "valid-rules": 8,
    "implemented-rules": 4, "not-implemented-rules": 4,
    "enabled-rules": 1, "merged-not-enabled": 2,
    "coverage-total": 4, "coverage-available": 1, "coverage-missing": 3,
    "coverage-missing-resource": 1, "coverage-missing-non-resource": 2,
  });
  rows[6].enabled = "Yes";
  rows[6].status = "Done";
  rows[6].coverage = "migration.md";
  assert.equal(calculateSummary(rows)["implemented-rules"], 5);
  assert.equal(calculateSummary(rows)["not-implemented-rules"], 3);
  assert.equal(calculateSummary(rows)["enabled-rules"], 2);
  assert.equal(calculateSummary(rows)["coverage-total"], 4);
  assert.equal(calculateSummary(rows)["coverage-available"], 2);
  assert.equal(calculateSummary(rows)["coverage-missing"], 2);
  assert.equal(calculateSummary(rows)["coverage-missing-resource"], 1);
  assert.equal(calculateSummary(rows)["coverage-missing-non-resource"], 1);
});

test("reads linked values by header and ignores issue links in the PR column", () => {
  const cell = (textContent, links = []) => ({
    textContent, querySelectorAll: () => links.map((href) => ({ href })),
  });
  const table = {
    tHead: { rows: [{ cells: [
      cell("Status"), cell("tsp linter PR"), cell("Enabled in Spec repo"),
      cell("PR merged time"), cell("Is valid error rule"),
      cell("is resource-related"), cell("coverage report"),
    ] }] },
    tBodies: [{ rows: [{ cells: [
      cell(" Doing "), cell("", [pr + "/", pr.replace("/pull/", "/issues/")]),
      cell(" Yes "), cell(" - "), cell(" Yes "),
      cell(" Yes "), cell(" No "),
    ] }] }],
  };
  assert.deepEqual(readTable(table), [
    row({ enabled: "Yes", status: "Doing", resourceRelated: "Yes", coverage: "No", prs: [pr] }),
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

test("long notes use closed native disclosures only in the notes column", async () => {
  const html = await readFile(new URL("../index.html", import.meta.url), "utf8");
  const rows = html.match(/<tbody>([\s\S]*?)<\/tbody>/)[1].matchAll(/<tr>([\s\S]*?)<\/tr>/g);
  let longNotes = 0;
  let shortNotes = 0;
  for (const [, markup] of rows) {
    const cells = Array.from(markup.matchAll(/<td>([\s\S]*?)<\/td>/g), ([, content]) => content);
    assert.ok(cells.slice(0, 11).every((content) => !content.includes("<details")));
    const note = cells[11].replace(/<summary>[\s\S]*?<\/summary>/g, "");
    const text = note.replace(/<[^>]*>/g, "").trim();
    if (text.length > 120) {
      longNotes++;
      assert.match(cells[11], /^<details class="rule-notes"><summary>Notes<\/summary>[\s\S]+<\/details>$/);
    } else {
      shortNotes++;
      assert.doesNotMatch(cells[11], /<details|<summary/);
    }
  }
  assert.ok(longNotes > 0);
  assert.ok(shortNotes > 0);
});

test("excluded XmsClientName retains its full context and closure link inside the disclosure", async () => {
  const html = await readFile(new URL("../index.html", import.meta.url), "utf8");
  const markup = Array.from(html.matchAll(/<tr>([\s\S]*?)<\/tr>/g), ([, content]) => content)
    .find((content) => content.includes("<td>XmsClientName</td>"));
  const notes = Array.from(markup.matchAll(/<td>([\s\S]*?)<\/td>/g), ([, content]) => content)[11];
  assert.equal(notes, '<details class="rule-notes"><summary>Notes</summary>Deferred outside Phase 1: AutoRest already omits redundant x-ms-client-name, yielding zero Swagger violations on emitted OpenAPI v2. Broader scoped-decorator validation is deferred; no-unnecessary-client-name was not implemented or merged. <a href="https://github.com/Azure/typespec-azure/pull/6261#issuecomment-7607871708">Phase 1 decision and closed-unmerged PR</a>. Disposition confirmed 2026-12-11, not a PR event. Does not apply to XmsClientNameProperty or XmsClientNameParameter.</details>');
});

test("summary cards nest milestone and coverage breakdown sub-cards", async () => {
  const html = await readFile(new URL("../index.html", import.meta.url), "utf8");
  const summaryMarkup = html.match(/<dl class="summary"[\s\S]*?<\/dl>/)[0];
  assert.match(
    summaryMarkup,
    /<dt>Total valid error rules<\/dt>\s*<dd id="valid-rules">-<\/dd>\s*<div class="summary-subcards" aria-label="Total valid error rules milestones">[\s\S]*?id="open-burndown"[\s\S]*?id="implemented-rules"[\s\S]*?id="not-implemented-rules"[\s\S]*?id="enabled-rules"[\s\S]*?id="merged-not-enabled"/,
  );
  assert.match(
    html,
    /<dialog class="chart-dialog" id="burndown-dialog"[\s\S]*?id="close-burndown"[\s\S]*?0 remaining — Done \(Dec 11\)[\s\S]*?<\/dialog>/,
  );
  assert.match(
    summaryMarkup,
    /<dt>Coverage reports<\/dt>\s*<dd id="coverage-total">-<\/dd>\s*<div class="summary-subcards" aria-label="Coverage reports breakdown">[\s\S]*?id="coverage-available"[\s\S]*?id="coverage-missing"[\s\S]*?id="coverage-missing-resource"[\s\S]*?id="coverage-missing-non-resource"/,
  );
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
    "total-rules": 127, "valid-rules": 118,
    "implemented-rules": 118, "not-implemented-rules": 0,
    "enabled-rules": 118, "merged-not-enabled": 0,
    "coverage-total": 86, "coverage-available": 86, "coverage-missing": 0,
    "coverage-missing-resource": 0, "coverage-missing-non-resource": 0,
  });
  const headers = parsed.tHead.rows[0].cells.map((cell) => cell.textContent);
  const cell = (row, name) => row.cells[headers.indexOf(name)];
  const rules = new Map(parsed.tBodies[0].rows.map(
    (row) => [cell(row, "swagger linter").textContent, row],
  ));
  const specsSource = "https://github.com/Azure/azure-rest-api-specs/blob/0a529d39ddd91cbabebb26a762ee7798d26ab076";
  for (const [name, native, line] of [
    ["ParametersInPointGet", "no-query-in-point-op", 31],
    ["EvenSegmentedPathForPutOperation", "use-resource-path-for-put", 28],
    ["PostResponseCodes", "no-empty-post-response", 26],
    ["PathContainsResourceGroup", "use-scope-path-standard-name", 22],
    ["PathContainsSubscriptionId", "use-scope-path-standard-name", 22],
    ["LroExtension", "lro-missing-polling-metadata", 33],
    ["XMSLongRunningOperationProperty", "lro-missing-polling-metadata", 33],
    ["RepeatedPathInfo", "no-repeated-path-info", 24],
    ["PageableRequires200Response", "list-operation-missing-200-response", 25],
    ["DefaultInEnum", "use-known-enum-default", 27],
    ["DeleteMustNotHaveRequestBody", "no-request-body", 23],
    ["GetMustNotHaveRequestBody", "no-request-body", 23],
  ]) {
    const rule = rules.get(name);
    assert.equal(cell(rule, "Enabled in Spec repo").textContent, "Yes", name);
    assert.ok(cell(rule, "tsp lib").textContent.endsWith(`/${native}`), name);
    assert.deepEqual(cell(rule, "Enabled in Spec repo").querySelectorAll().map((link) => link.href),
      [`${specsSource}/eng/typespec-rulesets/index.ts#L${line}`], name);
    assert.ok(cell(rule, "notes").textContent.includes("0.74.0"), name);
    assert.deepEqual(cell(rule, "notes").querySelectorAll().map((link) => link.href),
      [`${specsSource}/pnpm-workspace.yaml#L48-L58`], name);
  }
  const currentSpecsSource = "https://github.com/Azure/azure-rest-api-specs/blob/3edf4c9a8ba1730ce1c9630169272d8b74845ebb";
  for (const [name, native, line] of [
    ["SubscriptionsAndResourceGroupCasing", "scope-path-segment-casing", 37],
    ["LroErrorContent", "use-standard-error", 41],
    ["OperationIdNounVerb", "no-repeated-client-name", 43],
    ["MissingXmsErrorResponse", "require-error-decorator", 30],
    ["GetOperationMustNotBeLongRunning", "no-get-lro", 24],
    ["MissingDefaultResponse", "missing-error-response", 34],
    ["RequiredDefaultResponse", "missing-error-response", 34],
    ["PrivateEndpointResourceSchemaValidation", "private-link-resource-schema", 26],
    ["RequiredPropertiesMissingInResourceModel", "resource-envelope-schema", 28],
    ["AzureResourceTagsSchema", "resource-envelope-schema", 28],
    ["DefaultErrorResponseSchema", "use-standard-error", 41],
  ]) {
    const rule = rules.get(name);
    assert.equal(cell(rule, "Enabled in Spec repo").textContent, "Yes", name);
    assert.ok(cell(rule, "tsp lib").textContent.endsWith(`/${native}`), name);
    assert.deepEqual(cell(rule, "Enabled in Spec repo").querySelectorAll().map((link) => link.href),
      [`${currentSpecsSource}/eng/typespec-rulesets/index.ts#L${line}`], name);
    assert.ok(cell(rule, "notes").textContent.includes("ARM/Core 0.75.0 and TCGC 0.75.1"), name);
    assert.deepEqual(cell(rule, "notes").querySelectorAll().map((link) => link.href),
      [`${currentSpecsSource}/pnpm-lock.yaml#L459-L487`], name);
  }
  const refreshedSpecsSource = "https://github.com/Azure/azure-rest-api-specs/blob/8e2a40a8f8e89f9b39930fe27b17c8b2af45bd4c";
  const finalSpecsSource = "https://github.com/Azure/azure-rest-api-specs/blob/935d016fdc868bf6137c5c0935e11f88b9956f65";
  for (const [native, line, names, source = refreshedSpecsSource] of [
    ["list-response-envelope", 43, [
      "GetCollectionOnlyHasValueAndNextLink", "XmsPageableForListCalls",
      "CollectionObjectPropertiesNaming", "XmsPageableMustHaveCorrespondingResponse",
    ]],
    ["use-standard-response-codes", 39, [
      "NoErrorCodeResponses", "GetResponseCodes", "LroPatch202", "PatchResponseCodes",
    ]],
    ["no-unsafe-patch-body-properties", 45, [
      "PatchBodyParametersSchema", "UnSupportedPatchProperties",
      "ConsistentPatchProperties", "PatchPropertiesCorrespondToPutProperties",
    ]],
    ["no-localized-doc-links", 33, ["docLinkLocale"]],
    ["use-standard-resource-path", 35, [
      "PathContainsResourceType", "PathForNestedResource", "PathForTrackedResourceTypes",
      "PathResourceProviderNamePascalCase", "PathResourceProviderMatchNamespace",
    ]],
    ["resource-missing-list", 47, [
      "NestedResourcesMustHaveListOperation", "TopLevelResourcesListByResourceGroup",
      "TopLevelResourcesListBySubscription",
    ], finalSpecsSource],
    ["tracked-resource-required-operations", 50, [
      "TrackedResourcesMustHavePut", "TrackedResourcePatchOperation",
    ], finalSpecsSource],
    ["use-standard-operations-response", 52, [
      "OperationsApiResponseSchema", "OperationsApiSchemaUsesCommonTypes",
    ], finalSpecsSource],
  ]) {
    for (const name of names) {
      const rule = rules.get(name);
      assert.equal(cell(rule, "Enabled in Spec repo").textContent, "Yes", name);
      assert.ok(cell(rule, "tsp lib").textContent.endsWith(`/${native}`), name);
      assert.deepEqual(cell(rule, "Enabled in Spec repo").querySelectorAll().map((link) => link.href),
        [`${source}/eng/typespec-rulesets/index.ts#L${line}`], name);
      assert.ok(cell(rule, "notes").textContent.includes("ARM/Core and upstream rulesets 0.75.1"), name);
      assert.ok(cell(rule, "notes").querySelectorAll().some(
        (link) => link.href === `${source}/pnpm-lock.yaml#L484-L501`,
      ), name);
    }
  }
  const statuses = ["Done", "Doing", "Not started", "-"];
  let previousStatus = 0;
  let resourceRelatedYes = 0;
  let resourceRelatedNo = 0;
  let coverageReports = 0;
  let coverageMissing = 0;
  parsed.tBodies[0].rows.forEach((row, index) => {
    assert.equal(cell(row, "id").textContent, String(index + 1));
    const status = statuses.indexOf(cell(row, "Status").textContent);
    assert.ok(status >= previousStatus, "rows remain grouped by completion status");
    previousStatus = status;
    const rel = cell(row, "is resource-related").textContent;
    assert.ok(["Yes", "No", "-"].includes(rel), `unexpected is resource-related: ${rel}`);
    if (rel === "Yes") resourceRelatedYes++;
    if (rel === "No") resourceRelatedNo++;
    const tspLib = cell(row, "tsp lib").textContent;
    const cov = cell(row, "coverage report");
    const covLinks = cov.querySelectorAll().map((link) => link.href);
    if (cov.textContent === "migration.md") {
      assert.equal(covLinks.length, 1);
      assert.match(covLinks[0], /^https:\/\/github\.com\/.*migration\.md$/);
      coverageReports++;
    } else if (cov.textContent === "No") {
      assert.equal(covLinks.length, 0);
      assert.ok(tspLib !== "TypeSpec structural" && tspLib !== "-", `unexpected No on ${tspLib}`);
      coverageMissing++;
    } else {
      assert.equal(cov.textContent, "-");
      assert.equal(covLinks.length, 0);
      assert.ok(
        tspLib === "TypeSpec structural" || tspLib === "-" || cell(row, "Is valid error rule").textContent === "No",
        `expected No instead of - on ${tspLib}`,
      );
    }
  });
  assert.equal(resourceRelatedYes, 36);
  assert.equal(resourceRelatedNo, 21);
  assert.equal(coverageReports, 86);
  assert.equal(coverageMissing, 0);
  for (const name of [
    "GetCollectionResponseSchema", "MutabilityWithReadOnly", "SecurityDefinitionsStructure",
    "XmsEnumValidation", "UniqueXmsEnumName", "LroWithOriginalUriAsFinalState",
  ]) {
    const rule = rules.get(name);
    assert.equal(cell(rule, "Status").textContent, "Done");
    assert.equal(cell(rule, "Enabled in Spec repo").textContent, "Yes");
    assert.equal(cell(rule, "tsp linter PR").textContent, "-");
    assert.equal(cell(rule, "PR created time").textContent, "-");
    assert.equal(cell(rule, "PR merged time").textContent, "-");
  }
  for (const name of [
    "XmsPathsMustOverloadPaths", "XmsParameterLocation", "ResourceHasXMsResourceEnabled",
    "Rpaas_ResourceProvisioningState", "GuidUsage", "XmsClientName", "ExtensionResourcePathPattern",
    "QueryParametersInCollectionGet", "ValidQueryParametersForPointOperations",
  ]) {
    assert.equal(cell(rules.get(name), "Is valid error rule").textContent, "No");
    assert.equal(cell(rules.get(name), "Status").textContent, "-");
    assert.equal(cell(rules.get(name), "Enabled in Spec repo").textContent, "No");
  }
  for (const name of ["QueryParametersInCollectionGet", "ValidQueryParametersForPointOperations"]) {
    assert.equal(cell(rules.get(name), "notes").textContent, "Staging-only Swagger rule; not a valid error rule.");
    assert.equal(cell(rules.get(name), "coverage report").textContent, "-");
  }
  const summary = calculateSummary(readTable(parsed));
  assert.equal(
    summary["valid-rules"],
    summary["implemented-rules"] + summary["not-implemented-rules"],
  );
  assert.equal(
    summary["valid-rules"],
    summary["enabled-rules"] + summary["merged-not-enabled"],
  );
  assert.equal(
    summary["coverage-total"],
    summary["coverage-available"] + summary["coverage-missing"],
  );
  assert.equal(
    summary["coverage-missing"],
    summary["coverage-missing-resource"] + summary["coverage-missing-non-resource"],
  );
  const outputs = Object.fromEntries([
    ...Object.keys(calculateSummary([])).map((id) => [id, { textContent: "-" }]),
    ["implemented-progress", { style: { width: "" }, className: "" }],
    ["implemented-status", { textContent: "", className: "" }],
    ["enabled-progress", { style: { width: "" }, className: "" }],
    ["enabled-status", { textContent: "", className: "" }],
    ["coverage-progress", { style: { width: "" }, className: "" }],
    ["coverage-status", { textContent: "", className: "" }],
    ["coverage-missing-pill", { textContent: "" }],
  ]);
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
    assert.equal(outputs["implemented-rules"].textContent, "118");
    assert.equal(outputs["not-implemented-rules"].textContent, "0");
    assert.equal(outputs["implemented-status"].textContent, "Done");
    assert.equal(outputs["implemented-progress"].style.width, "100.0%");
    assert.equal(outputs["enabled-rules"].textContent, "118");
    assert.equal(outputs["merged-not-enabled"].textContent, "0");
    assert.equal(outputs["enabled-status"].textContent, "Done");
    assert.equal(outputs["enabled-progress"].style.width, "100.0%");
    assert.equal(outputs["coverage-total"].textContent, "86");
    assert.equal(outputs["coverage-available"].textContent, "86");
    assert.equal(outputs["coverage-missing"].textContent, "0");
    assert.equal(outputs["coverage-status"].textContent, "Done");
    assert.equal(outputs["coverage-progress"].style.width, "100.0%");
    assert.equal(outputs["coverage-missing-pill"].textContent, "0 missing");
    assert.equal(outputs["coverage-missing-resource"].textContent, "0");
    assert.equal(outputs["coverage-missing-non-resource"].textContent, "0");
    const mergedRule = rules.get("NestedResourcesMustHaveListOperation");
    const enabledCell = cell(mergedRule, "Enabled in Spec repo");
    const covIndex = parsed.tHead.rows[0].cells.findIndex(
      (cell) => cell.textContent === "coverage report",
    );
    enabledCell.textContent = "No";
    onChange();
    assert.equal(outputs["enabled-rules"].textContent, "117");
    assert.equal(outputs["merged-not-enabled"].textContent, "1");
    assert.equal(outputs["enabled-status"].textContent, "In progress");
    const origCov = parsed.tBodies[0].rows[0].cells[covIndex].textContent;
    parsed.tBodies[0].rows[0].cells[covIndex].textContent = origCov === "No" ? "migration.md" : "No";
    onChange();
    assert.equal(outputs["coverage-missing"].textContent, origCov === "No" ? "0" : "1");
    parsed.tBodies[0].rows[0].cells[covIndex].textContent = origCov;
    enabledCell.textContent = "Yes";
    onChange();
    assert.equal(outputs["enabled-rules"].textContent, "118");
    assert.equal(outputs["merged-not-enabled"].textContent, "0");
    assert.equal(outputs["enabled-status"].textContent, "Done");
    assert.equal(outputs["coverage-missing"].textContent, "0");
  } finally {
    delete globalThis.document;
    delete globalThis.MutationObserver;
  }
});
