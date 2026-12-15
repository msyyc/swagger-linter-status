export function calculateSummary(rows) {
  const result = {
    "total-rules": rows.length,
    "valid-rules": 0,
    "implemented-rules": 0,
    "not-implemented-rules": 0,
    "enabled-rules": 0,
    "merged-not-enabled": 0,
    "coverage-total": 0,
    "coverage-available": 0,
    "coverage-missing": 0,
    "coverage-missing-resource": 0,
    "coverage-missing-non-resource": 0,
  };
  for (const row of rows) {
    if (row.valid === "Yes") {
      result["valid-rules"]++;
      if (row.status === "Done") {
        result["implemented-rules"]++;
      } else {
        result["not-implemented-rules"]++;
      }
      if (row.status === "Done" && row.enabled === "Yes") result["enabled-rules"]++;
      if (row.enabled === "No" && row.prs.length && row.merged && row.merged !== "-") {
        result["merged-not-enabled"]++;
      }
    }
    const cov = (row.coverage || "").trim().toLowerCase();
    if (cov && cov !== "-") {
      result["coverage-total"]++;
      if (cov === "no") {
        result["coverage-missing"]++;
        if ((row.resourceRelated || "").toLowerCase() === "yes") {
          result["coverage-missing-resource"]++;
        } else {
          result["coverage-missing-non-resource"]++;
        }
      } else {
        result["coverage-available"]++;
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
  const updateMilestone = (progressId, statusId, doneCount, totalCount) => {
    const complete = totalCount > 0 && doneCount >= totalCount;
    const pct = totalCount > 0 ? Math.min(100, (doneCount / totalCount) * 100) : 0;
    const bar = document.getElementById(progressId);
    if (bar) {
      bar.style.width = `${pct.toFixed(1)}%`;
      bar.className = `progress-fill ${complete ? "done" : "wip"}`;
    }
    const pill = document.getElementById(statusId);
    if (pill) {
      pill.textContent = complete ? "Done" : "In progress";
      pill.className = `status-pill ${complete ? "done" : "wip"}`;
    }
  };
  const refresh = () => {
    const summary = calculateSummary(readTable(table));
    for (const [id, value] of Object.entries(summary)) {
      const el = document.getElementById(id);
      if (el) el.textContent = String(value);
    }
    updateMilestone("implemented-progress", "implemented-status", summary["implemented-rules"], summary["valid-rules"]);
    updateMilestone("enabled-progress", "enabled-status", summary["enabled-rules"], summary["valid-rules"]);
    updateMilestone("coverage-progress", "coverage-status", summary["coverage-available"], summary["coverage-total"]);
    const missingPill = document.getElementById("coverage-missing-pill");
    if (missingPill) missingPill.textContent = `${summary["coverage-missing"]} missing`;
  };
  refresh();
  new MutationObserver(refresh).observe(table, {
    childList: true,
    subtree: true,
    characterData: true,
    attributes: true,
    attributeFilter: ["href"],
  });

  const dialog = document.getElementById("burndown-dialog");
  const openBtn = document.getElementById("open-burndown");
  const closeBtn = document.getElementById("close-burndown");
  if (dialog && openBtn) {
    openBtn.addEventListener("click", () => dialog.showModal());
    if (closeBtn) closeBtn.addEventListener("click", () => dialog.close());
    dialog.addEventListener("click", (event) => {
      if (event.target === dialog) dialog.close();
    });
  }
}
