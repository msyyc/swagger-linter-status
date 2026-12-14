export function calculateSummary(rows) {
  const result = {
    "total-rules": rows.length,
    "valid-rules": 0,
    "enabled-rules": 0,
    "merged-not-enabled": 0,
    "coverage-missing": 0,
    "coverage-missing-resource": 0,
    "coverage-missing-non-resource": 0,
  };
  for (const row of rows) {
    if (row.valid === "Yes") result["valid-rules"]++;
    if (row.status === "Done" && row.enabled === "Yes") result["enabled-rules"]++;
    if (row.enabled === "No" && row.prs.length && row.merged && row.merged !== "-") {
      result["merged-not-enabled"]++;
    }
    if ((row.coverage || "").toLowerCase() === "no") {
      result["coverage-missing"]++;
      if ((row.resourceRelated || "").toLowerCase() === "yes") {
        result["coverage-missing-resource"]++;
      } else {
        result["coverage-missing-non-resource"]++;
      }
    }
  }
  return result;
}

export function readTable(table) {
  const headers = Array.from(table.tHead.rows[0].cells, (cell) => cell.textContent.trim());
  return Array.from(table.tBodies[0].rows, (row) => {
    const cell = (name) => row.cells[headers.indexOf(name)];
    return {
      valid: cell("Is valid error rule").textContent.trim(),
      enabled: cell("Enabled in Spec repo").textContent.trim(),
      status: cell("Status").textContent.trim(),
      merged: cell("PR merged time").textContent.trim(),
      resourceRelated: cell("is resource-related")?.textContent.trim() ?? "-",
      coverage: cell("coverage report")?.textContent.trim() ?? "-",
      prs: Array.from(cell("tsp linter PR").querySelectorAll("a[href]"), (link) => link.href)
        .filter((url) => /^https:\/\/github\.com\/[^/]+\/[^/]+\/pull\/\d+\/?$/.test(url))
        .map((url) => url.replace(/\/$/, "")),
    };
  });
}

if (typeof document !== "undefined") {
  const table = document.getElementById("rules");
  const refresh = () => {
    for (const [id, value] of Object.entries(calculateSummary(readTable(table)))) {
      document.getElementById(id).textContent = String(value);
    }
  };
  refresh();
  new MutationObserver(refresh).observe(table, {
    childList: true,
    subtree: true,
    characterData: true,
    attributes: true,
    attributeFilter: ["href"],
  });
}
