const COLORS = {
  "M:1": "#0969da",
  "1:M": "#8250df",
  "M:N": "#bc4c00",
  "1:1": "#1a7f37",
  "Structural": "#57606a",
  "Unmapped": "#cf222e",
  "Migration": "#1b7c83",
};

export function normalizeUrl(url) {
  return String(url || "").trim().replace(/\/+$/, "");
}

export function parseMigrationLabel(url) {
  try {
    const u = new URL(url);
    const parts = u.pathname.split("/").filter(Boolean);
    const ownerRepo = parts.length >= 2 ? `${parts[0]}/${parts[1]}` : u.host;
    const last = parts[parts.length - 1] || "migration.md";
    const parent = parts.length >= 2 ? parts[parts.length - 2] : "";
    const label = parent ? `${parent}/${last}` : last;
    return { label, sub: ownerRepo };
  } catch {
    return { label: String(url || ""), sub: "" };
  }
}

function escapeHtml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export function formatSwaggerCardLabel(sw) {
  return (sw?.resourceRelated || "").toLowerCase() === "yes" ? `(R) ${sw.name}` : sw.name;
}

export function parseMappingTable(table) {
  const headers = Array.from(table.tHead.rows[0].cells, (c) => c.textContent.trim());
  const idx = (name) => headers.indexOf(name);

  const swaggerNodes = [];
  const tspMap = new Map();
  const migMap = new Map();
  const swTspEdges = [];
  const tspMigEdgeSet = new Set();
  const tspMigEdges = [];

  for (const tr of table.tBodies[0].rows) {
    const cell = (name) => {
      const i = idx(name);
      return i >= 0 ? tr.cells[i] : null;
    };
    const swCell = cell("swagger linter");
    const tspCell = cell("tsp lib");
    const prCell = cell("tsp linter PR");
    const status = cell("Status")?.textContent.trim() ?? "-";
    const valid = cell("Is valid error rule")?.textContent.trim() ?? "-";
    const enabled = cell("Enabled in Spec repo")?.textContent.trim() ?? "-";
    const merged = cell("PR merged time")?.textContent.trim() ?? "-";
    const resourceRelated = cell("is resource-related")?.textContent.trim() ?? "-";
    const covCell = cell("coverage report");
    const notesCell = cell("notes");

    const swLink = swCell?.querySelectorAll?.("a[href]")?.[0] ?? null;
    const swName = swCell?.textContent.trim() ?? "";
    const swHref = swLink ? swLink.href : null;
    const prs = Array.from(prCell?.querySelectorAll?.("a[href]") ?? [], (a) => ({
      text: a.textContent?.trim() || a.href,
      href: a.href,
    }));
    const notesText = notesCell ? notesCell.textContent.replace(/^Notes\s*/, "").trim() : "";

    const migUrls = [];
    if (covCell) {
      for (const a of covCell.querySelectorAll?.("a[href]") ?? []) {
        const href = normalizeUrl(a.href);
        if (href && !migUrls.includes(href)) migUrls.push(href);
      }
    }

    const tspRaw = tspCell?.textContent.trim() ?? "";
    const tspLinks = new Map();
    for (const a of tspCell?.querySelectorAll?.("a[href]") ?? []) {
      const label = a.textContent?.trim();
      if (label) tspLinks.set(label, a.href);
    }

    let targets = [];
    let specialKind = null;
    if (!tspRaw || tspRaw === "-") {
      specialKind = "Unmapped";
    } else if (tspRaw === "TypeSpec structural") {
      specialKind = "Structural";
      targets = [{
        id: "TypeSpec structural",
        shortName: "TypeSpec structural",
        pkg: "TypeSpec language",
        href: null,
        isSpecial: true,
      }];
    } else {
      const parts = tspRaw.split(/[,\n]+/).map((s) => s.trim()).filter(Boolean);
      targets = parts.map((full) => {
        const href = tspLinks.get(full) || null;
        const m = full.match(/^(@[^/]+\/[^/]+)\/(.+)$/);
        return {
          id: full,
          pkg: m ? m[1] : "other",
          shortName: m ? m[2] : full,
          href,
          isSpecial: false,
        };
      });
    }

    const swNode = {
      id: "sw:" + swName,
      name: swName,
      href: swHref,
      status,
      valid,
      enabled,
      merged,
      resourceRelated,
      prs,
      notes: notesText === "-" ? "" : notesText,
      specialKind,
      tspIds: [],
      migIds: [],
      cardinality: specialKind || "1:1",
    };

    for (const url of migUrls) {
      const mid = "mig:" + url;
      if (!migMap.has(mid)) {
        const info = parseMigrationLabel(url);
        migMap.set(mid, {
          id: mid,
          url,
          label: info.label,
          sub: info.sub,
          tspIds: new Set(),
          swaggerIds: new Set(),
        });
      }
      swNode.migIds.push(mid);
      migMap.get(mid).swaggerIds.add(swNode.id);
    }

    for (const t of targets) {
      const tid = "tsp:" + t.id;
      if (!tspMap.has(tid)) {
        tspMap.set(tid, {
          id: tid,
          fullName: t.id,
          shortName: t.shortName,
          pkg: t.pkg,
          href: t.href,
          isSpecial: t.isSpecial,
          swaggerIds: [],
          migIds: new Set(),
          cardinality: t.isSpecial ? "Structural" : "1:1",
        });
      } else if (!tspMap.get(tid).href && t.href) {
        tspMap.get(tid).href = t.href;
      }
      swNode.tspIds.push(tid);
      tspMap.get(tid).swaggerIds.push(swNode.id);
      swTspEdges.push({ swId: swNode.id, tspId: tid, cardinality: specialKind || "1:1" });

      for (const mid of swNode.migIds) {
        tspMap.get(tid).migIds.add(mid);
        migMap.get(mid).tspIds.add(tid);
        const edgeKey = `${tid}=>${mid}`;
        if (!tspMigEdgeSet.has(edgeKey)) {
          tspMigEdgeSet.add(edgeKey);
          tspMigEdges.push({ tspId: tid, migId: mid });
        }
      }
    }

    swaggerNodes.push(swNode);
  }

  // Classify Swagger <-> TSP cardinalities by connected component so M:N clusters stay grouped
  const swById = new Map(swaggerNodes.map((n) => [n.id, n]));
  const fullAdj = new Map();
  for (const sw of swaggerNodes) {
    if (!sw.specialKind) fullAdj.set(sw.id, new Set(sw.tspIds));
  }
  for (const tsp of tspMap.values()) {
    if (!tsp.isSpecial) fullAdj.set(tsp.id, new Set(tsp.swaggerIds));
  }
  const visited = new Set();
  for (const id of fullAdj.keys()) {
    if (visited.has(id)) continue;
    const q = [id];
    visited.add(id);
    const cSw = [];
    const cTsp = [];
    while (q.length) {
      const cur = q.shift();
      if (cur.startsWith("sw:")) cSw.push(swById.get(cur));
      else cTsp.push(tspMap.get(cur));
      for (const nxt of fullAdj.get(cur) || []) {
        if (!visited.has(nxt)) {
          visited.add(nxt);
          q.push(nxt);
        }
      }
    }
    let kind = "1:1";
    if (cSw.length > 1 && cTsp.length > 1) kind = "M:N";
    else if (cSw.length > 1 && cTsp.length === 1) kind = "M:1";
    else if (cSw.length === 1 && cTsp.length > 1) kind = "1:M";
    for (const s of cSw) s.cardinality = kind;
    for (const t of cTsp) t.cardinality = kind;
  }
  for (const e of swTspEdges) {
    const sw = swById.get(e.swId);
    e.cardinality = sw.specialKind || sw.cardinality;
  }

  for (const t of tspMap.values()) t.migIds = Array.from(t.migIds);
  for (const m of migMap.values()) {
    m.tspIds = Array.from(m.tspIds);
    m.swaggerIds = Array.from(m.swaggerIds);
  }

  return {
    swaggerNodes,
    tspNodes: Array.from(tspMap.values()),
    migNodes: Array.from(migMap.values()),
    swById,
    tspById: tspMap,
    migById: migMap,
    swTspEdges,
    tspMigEdges,
  };
}

export function buildComponents(data, visibleSw, visibleTsp, visibleMig, visibleSwTspEdges, visibleTspMigEdges) {
  const adj = new Map();
  const allIds = [
    ...visibleSw.map((s) => s.id),
    ...visibleTsp.map((t) => t.id),
    ...visibleMig.map((m) => m.id),
  ];
  for (const id of allIds) adj.set(id, []);
  for (const e of visibleSwTspEdges) {
    adj.get(e.swId).push(e.tspId);
    adj.get(e.tspId).push(e.swId);
  }
  for (const e of visibleTspMigEdges) {
    adj.get(e.tspId).push(e.migId);
    adj.get(e.migId).push(e.tspId);
  }

  const seen = new Set();
  const comps = [];
  for (const id of allIds) {
    if (seen.has(id)) continue;
    const queue = [id];
    seen.add(id);
    const sws = [];
    const tsps = [];
    const migs = [];
    while (queue.length) {
      const cur = queue.shift();
      if (cur.startsWith("sw:")) sws.push(data.swById.get(cur));
      else if (cur.startsWith("tsp:")) tsps.push(data.tspById.get(cur));
      else migs.push(data.migById.get(cur));
      for (const nxt of adj.get(cur) || []) {
        if (!seen.has(nxt)) {
          seen.add(nxt);
          queue.push(nxt);
        }
      }
    }
    sws.sort((a, b) => a.name.localeCompare(b.name));
    tsps.sort((a, b) => a.shortName.localeCompare(b.shortName));
    migs.sort((a, b) => a.label.localeCompare(b.label));

    let rank = 5;
    if (sws.some((s) => s.cardinality === "M:N")) rank = 0;
    else if (sws.some((s) => s.cardinality === "1:M")) rank = 1;
    else if (sws.some((s) => s.cardinality === "M:1")) rank = 2;
    else if (sws.some((s) => s.cardinality === "1:1")) rank = 3;
    else if (sws.some((s) => s.cardinality === "Structural")) rank = 4;

    comps.push({
      sws,
      tsps,
      migs,
      rank,
      hasMig: migs.length > 0 ? 0 : 1,
      size: sws.length + tsps.length + migs.length,
    });
  }

  comps.sort(
    (a, b) =>
      a.rank - b.rank ||
      a.hasMig - b.hasMig ||
      b.size - a.size ||
      (a.sws[0]?.name || "").localeCompare(b.sws[0]?.name || ""),
  );
  return comps;
}

function initMappingView() {
  const table = document.getElementById("rules");
  const svg = document.getElementById("mapping-svg");
  if (!table || !svg) return;

  const state = {
    cardFilter: "non-1-1",
    search: "",
    pkg: "all",
    status: "all",
    pinnedId: null,
    hoveredId: null,
  };

  let data = parseMappingTable(table);
  let counts = {};
  let highlightSets = new Map();

  const pkgSelect = document.getElementById("package-filter");
  const statusSelect = document.getElementById("status-filter");
  const searchInput = document.getElementById("mapping-search");
  const pillsEl = document.getElementById("cardinality-pills");
  const emptyEl = document.getElementById("graph-empty");

  const pillDefs = [
    { key: "non-1-1", label: "Non-1:1 (M:1 / 1:M / M:N)", color: null },
    { key: "M:1", label: "M:1", color: COLORS["M:1"] },
    { key: "1:M", label: "1:M", color: COLORS["1:M"] },
    { key: "M:N", label: "M:N", color: COLORS["M:N"] },
    { key: "1:1", label: "1:1", color: COLORS["1:1"] },
    { key: "with-mig", label: "Has migration.md", color: COLORS["Migration"] },
    { key: "Structural", label: "Structural", color: COLORS["Structural"] },
    { key: "Unmapped", label: "Unmapped", color: COLORS["Unmapped"] },
    { key: "all-mapped", label: "All Mapped", color: null },
  ];

  function computeCounts() {
    counts = {
      "non-1-1": data.swaggerNodes.filter((s) => ["M:1", "1:M", "M:N"].includes(s.cardinality)).length,
      "M:1": data.swaggerNodes.filter((s) => s.cardinality === "M:1").length,
      "1:M": data.swaggerNodes.filter((s) => s.cardinality === "1:M").length,
      "M:N": data.swaggerNodes.filter((s) => s.cardinality === "M:N").length,
      "1:1": data.swaggerNodes.filter((s) => s.cardinality === "1:1").length,
      "Structural": data.swaggerNodes.filter((s) => s.cardinality === "Structural").length,
      "Unmapped": data.swaggerNodes.filter((s) => s.cardinality === "Unmapped").length,
      "with-mig": data.swaggerNodes.filter((s) => s.migIds.length > 0).length,
      "all-mapped": data.swaggerNodes.filter((s) => !s.specialKind).length,
    };
  }

  function populatePackages() {
    const prev = state.pkg;
    pkgSelect.innerHTML = '<option value="all">All TSP packages</option>';
    const pkgs = Array.from(new Set(data.tspNodes.filter((t) => !t.isSpecial).map((t) => t.pkg))).sort();
    for (const p of pkgs) {
      const opt = document.createElement("option");
      opt.value = p;
      opt.textContent = p.replace(/^@azure-tools\//, "");
      pkgSelect.appendChild(opt);
    }
    state.pkg = pkgs.includes(prev) ? prev : "all";
    pkgSelect.value = state.pkg;
  }

  function renderPills() {
    pillsEl.innerHTML = "";
    for (const def of pillDefs) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "pill" + (state.cardFilter === def.key ? " active" : "");
      if (def.color) {
        const dot = document.createElement("span");
        dot.className = "dot";
        dot.style.background = state.cardFilter === def.key ? "#ffffff" : def.color;
        btn.appendChild(dot);
      }
      btn.appendChild(document.createTextNode(def.label));
      const cnt = document.createElement("span");
      cnt.className = "cnt";
      cnt.textContent = "(" + counts[def.key] + ")";
      btn.appendChild(cnt);
      btn.addEventListener("click", () => {
        state.cardFilter = def.key;
        state.pinnedId = null;
        renderPills();
        renderGraph();
        renderInspector(null);
      });
      pillsEl.appendChild(btn);
    }
  }

  function matchesStatus(sw) {
    if (state.status === "all") return true;
    if (state.status === "enabled") return sw.status === "Done" && sw.enabled === "Yes";
    if (state.status === "merged") return sw.enabled === "No" && sw.prs.length > 0 && sw.merged && sw.merged !== "-";
    if (state.status === "doing") return sw.status === "Doing";
    if (state.status === "not-started") return sw.status === "Not started";
    if (state.status === "invalid") return sw.valid === "No";
    return true;
  }

  function matchesCard(sw) {
    if (state.cardFilter === "non-1-1") return ["M:1", "1:M", "M:N"].includes(sw.cardinality);
    if (state.cardFilter === "with-mig") return sw.migIds.length > 0;
    if (state.cardFilter === "all-mapped") return !sw.specialKind;
    return sw.cardinality === state.cardFilter;
  }

  function getFiltered() {
    const q = state.search.trim().toLowerCase();
    const visibleSw = [];
    const visibleSwIds = new Set();

    for (const sw of data.swaggerNodes) {
      if (!matchesCard(sw)) continue;
      if (!matchesStatus(sw)) continue;
      if (state.pkg !== "all") {
        const hasPkg = sw.tspIds.some((tid) => data.tspById.get(tid).pkg === state.pkg);
        if (!hasPkg) continue;
      }
      if (q) {
        const hitSw = sw.name.toLowerCase().includes(q);
        const hitTsp = sw.tspIds.some((tid) => data.tspById.get(tid).fullName.toLowerCase().includes(q));
        const hitMig = sw.migIds.some((mid) => {
          const m = data.migById.get(mid);
          return m.label.toLowerCase().includes(q) || m.url.toLowerCase().includes(q);
        });
        if (!hitSw && !hitTsp && !hitMig) continue;
      }
      visibleSw.push(sw);
      visibleSwIds.add(sw.id);
    }

    const visibleTspIds = new Set();
    const visibleSwTspEdges = [];
    for (const e of data.swTspEdges) {
      if (!visibleSwIds.has(e.swId)) continue;
      if (state.pkg !== "all" && data.tspById.get(e.tspId).pkg !== state.pkg) continue;
      visibleSwTspEdges.push(e);
      visibleTspIds.add(e.tspId);
    }

    const visibleMigIds = new Set();
    const visibleTspMigEdges = [];
    const seenTspMig = new Set();
    for (const sw of visibleSw) {
      for (const tid of sw.tspIds) {
        if (!visibleTspIds.has(tid)) continue;
        for (const mid of sw.migIds) {
          visibleMigIds.add(mid);
          const key = `${tid}=>${mid}`;
          if (!seenTspMig.has(key)) {
            seenTspMig.add(key);
            visibleTspMigEdges.push({ tspId: tid, migId: mid });
          }
        }
      }
    }

    const visibleTsp = data.tspNodes.filter((t) => visibleTspIds.has(t.id));
    const visibleMig = data.migNodes.filter((m) => visibleMigIds.has(m.id));
    return { visibleSw, visibleTsp, visibleMig, visibleSwTspEdges, visibleTspMigEdges };
  }

  const svgNS = "http://www.w3.org/2000/svg";
  function el(tag, attrs, text) {
    const node = document.createElementNS(svgNS, tag);
    for (const [k, v] of Object.entries(attrs || {})) node.setAttribute(k, String(v));
    if (text != null) node.textContent = text;
    return node;
  }

  function renderGraph() {
    const { visibleSw, visibleTsp, visibleMig, visibleSwTspEdges, visibleTspMigEdges } = getFiltered();

    document.getElementById("left-col-title").textContent = `Swagger Linter Rules (${visibleSw.length})`;
    document.getElementById("mid-col-title").textContent = `TypeSpec Library Rules (${visibleTsp.length})`;
    document.getElementById("right-col-title").textContent = `Migration Reports (${visibleMig.length} unique)`;

    svg.innerHTML = "";
    if (visibleSw.length === 0) {
      svg.classList.add("hidden");
      emptyEl.classList.remove("hidden");
      return;
    }
    svg.classList.remove("hidden");
    emptyEl.classList.add("hidden");

    highlightSets = new Map();
    const visSwIds = new Set(visibleSw.map((s) => s.id));
    const visTspIds = new Set(visibleTsp.map((t) => t.id));
    const visMigIds = new Set(visibleMig.map((m) => m.id));

    for (const sw of visibleSw) {
      const nodes = new Set([sw.id]);
      const edges = new Set();
      for (const tid of sw.tspIds) {
        if (!visTspIds.has(tid)) continue;
        nodes.add(tid);
        edges.add(`${sw.id}=>${tid}`);
        for (const mid of sw.migIds) {
          if (!visMigIds.has(mid)) continue;
          nodes.add(mid);
          edges.add(`${tid}=>${mid}`);
        }
      }
      highlightSets.set(sw.id, { nodes, edges });
    }
    for (const tsp of visibleTsp) {
      const nodes = new Set([tsp.id]);
      const edges = new Set();
      for (const sid of tsp.swaggerIds) {
        if (!visSwIds.has(sid)) continue;
        nodes.add(sid);
        edges.add(`${sid}=>${tsp.id}`);
      }
      for (const mid of tsp.migIds) {
        if (!visMigIds.has(mid)) continue;
        nodes.add(mid);
        edges.add(`${tsp.id}=>${mid}`);
      }
      highlightSets.set(tsp.id, { nodes, edges });
    }
    for (const mig of visibleMig) {
      const nodes = new Set([mig.id]);
      const edges = new Set();
      for (const tid of mig.tspIds) {
        if (!visTspIds.has(tid)) continue;
        nodes.add(tid);
        edges.add(`${tid}=>${mig.id}`);
      }
      for (const sid of mig.swaggerIds) {
        if (!visSwIds.has(sid)) continue;
        nodes.add(sid);
        for (const tid of data.swById.get(sid).tspIds) {
          if (visTspIds.has(tid) && mig.tspIds.includes(tid)) {
            edges.add(`${sid}=>${tid}`);
          }
        }
      }
      highlightSets.set(mig.id, { nodes, edges });
    }

    const comps = buildComponents(data, visibleSw, visibleTsp, visibleMig, visibleSwTspEdges, visibleTspMigEdges);

    const LEFT_X = 14;
    const LEFT_W = 290;
    const GAP1 = 105;
    const MID_X = LEFT_X + LEFT_W + GAP1;
    const MID_W = 320;
    const GAP2 = 105;
    const RIGHT_X = MID_X + MID_W + GAP2;
    const RIGHT_W = 290;
    const TOTAL_W = RIGHT_X + RIGHT_W + 14;

    const NODE_H = 36;
    const ROW_GAP = 8;
    const COMP_GAP = 22;

    const pos = new Map();
    let y = 16;
    const dividers = [];

    for (let i = 0; i < comps.length; i++) {
      const c = comps[i];
      const leftH = c.sws.length * NODE_H + Math.max(0, c.sws.length - 1) * ROW_GAP;
      const midH = c.tsps.length * NODE_H + Math.max(0, c.tsps.length - 1) * ROW_GAP;
      const rightH = c.migs.length * NODE_H + Math.max(0, c.migs.length - 1) * ROW_GAP;
      const blockH = Math.max(leftH, midH, rightH, NODE_H);

      const leftStart = y + (blockH - leftH) / 2;
      c.sws.forEach((sw, idx) => {
        pos.set(sw.id, { x: LEFT_X, y: leftStart + idx * (NODE_H + ROW_GAP), w: LEFT_W, h: NODE_H });
      });

      const midStart = y + (blockH - midH) / 2;
      c.tsps.forEach((tsp, idx) => {
        pos.set(tsp.id, { x: MID_X, y: midStart + idx * (NODE_H + ROW_GAP), w: MID_W, h: NODE_H });
      });

      const rightStart = y + (blockH - rightH) / 2;
      c.migs.forEach((mig, idx) => {
        pos.set(mig.id, { x: RIGHT_X, y: rightStart + idx * (NODE_H + ROW_GAP), w: RIGHT_W, h: NODE_H });
      });

      y += blockH + COMP_GAP;
      if (i < comps.length - 1 && (c.size > 2 || comps[i + 1].size > 2)) {
        dividers.push(y - COMP_GAP / 2);
      }
    }

    const TOTAL_H = Math.max(y + 8, 120);
    svg.setAttribute("viewBox", `0 0 ${TOTAL_W} ${TOTAL_H}`);
    svg.style.height = TOTAL_H + "px";

    const bg = el("rect", { x: 0, y: 0, width: TOTAL_W, height: TOTAL_H, fill: "transparent" });
    bg.addEventListener("click", () => {
      state.pinnedId = null;
      applyHighlight();
      renderInspector(null);
    });
    svg.appendChild(bg);

    const divGroup = el("g", { class: "dividers" });
    for (const dy of dividers) {
      divGroup.appendChild(el("line", { class: "cluster-divider", x1: 14, y1: dy, x2: TOTAL_W - 14, y2: dy }));
    }
    svg.appendChild(divGroup);

    const edgesGroup = el("g", { class: "edges" });
    for (const e of visibleSwTspEdges) {
      const p1 = pos.get(e.swId);
      const p2 = pos.get(e.tspId);
      if (!p1 || !p2) continue;
      const x1 = p1.x + p1.w;
      const y1 = p1.y + p1.h / 2;
      const x2 = p2.x;
      const y2 = p2.y + p2.h / 2;
      const cx = (x1 + x2) / 2;
      const path = el("path", {
        class: "edge",
        d: `M ${x1} ${y1} C ${cx} ${y1}, ${cx} ${y2}, ${x2} ${y2}`,
        stroke: COLORS[e.cardinality] || "#0969da",
        "data-edge": `${e.swId}=>${e.tspId}`,
      });
      path.addEventListener("mouseenter", () => { state.hoveredId = e.swId; applyHighlight(); });
      path.addEventListener("mouseleave", () => { state.hoveredId = null; applyHighlight(); });
      path.addEventListener("click", (ev) => {
        ev.stopPropagation();
        state.pinnedId = e.swId;
        applyHighlight();
        renderInspector(e.swId);
      });
      edgesGroup.appendChild(path);
    }

    for (const e of visibleTspMigEdges) {
      const p1 = pos.get(e.tspId);
      const p2 = pos.get(e.migId);
      if (!p1 || !p2) continue;
      const x1 = p1.x + p1.w;
      const y1 = p1.y + p1.h / 2;
      const x2 = p2.x;
      const y2 = p2.y + p2.h / 2;
      const cx = (x1 + x2) / 2;
      const path = el("path", {
        class: "edge edge-mig",
        d: `M ${x1} ${y1} C ${cx} ${y1}, ${cx} ${y2}, ${x2} ${y2}`,
        stroke: COLORS["Migration"],
        "data-edge": `${e.tspId}=>${e.migId}`,
      });
      path.addEventListener("mouseenter", () => { state.hoveredId = e.migId; applyHighlight(); });
      path.addEventListener("mouseleave", () => { state.hoveredId = null; applyHighlight(); });
      path.addEventListener("click", (ev) => {
        ev.stopPropagation();
        state.pinnedId = e.migId;
        applyHighlight();
        renderInspector(e.migId);
      });
      edgesGroup.appendChild(path);
    }
    svg.appendChild(edgesGroup);

    const clip = (str, max) => (str.length > max ? str.slice(0, max - 1) + "…" : str);
    const nodesGroup = el("g", { class: "nodes" });

    for (const sw of visibleSw) {
      const p = pos.get(sw.id);
      const g = el("g", { class: "node-group", "data-id": sw.id });
      const color = COLORS[sw.cardinality] || "#0969da";
      g.appendChild(el("rect", { class: "node-rect", x: p.x, y: p.y, width: p.w, height: p.h }));
      g.appendChild(el("rect", { x: p.x, y: p.y, width: 5, height: p.h, rx: 3, fill: color }));

      const displayName = formatSwaggerCardLabel(sw);
      const badgeW = sw.cardinality === "Structural" ? 56 : sw.cardinality === "Unmapped" ? 58 : 30;
      g.appendChild(el("rect", { class: "node-badge-bg", x: p.x + p.w - badgeW - 7, y: p.y + 9, width: badgeW, height: 18, fill: color }));
      g.appendChild(el("text", { class: "node-badge-text", x: p.x + p.w - badgeW / 2 - 7, y: p.y + 21.5, "text-anchor": "middle" }, sw.cardinality));
      g.appendChild(el("text", { class: "node-label", x: p.x + 12, y: p.y + 22 }, clip(displayName, 30)));
      g.appendChild(el("title", {}, `${displayName} (${sw.cardinality}) • Status: ${sw.status} • Enabled: ${sw.enabled}`));

      g.addEventListener("mouseenter", () => { state.hoveredId = sw.id; applyHighlight(); });
      g.addEventListener("mouseleave", () => { state.hoveredId = null; applyHighlight(); });
      g.addEventListener("click", (ev) => {
        ev.stopPropagation();
        state.pinnedId = state.pinnedId === sw.id ? null : sw.id;
        applyHighlight();
        renderInspector(state.pinnedId);
      });
      nodesGroup.appendChild(g);
    }

    for (const tsp of visibleTsp) {
      const p = pos.get(tsp.id);
      const g = el("g", { class: "node-group", "data-id": tsp.id });
      const color = COLORS[tsp.cardinality] || "#0969da";
      g.appendChild(el("rect", { class: "node-rect", x: p.x, y: p.y, width: p.w, height: p.h }));
      g.appendChild(el("rect", { x: p.x, y: p.y, width: 4, height: p.h, rx: 2, fill: color }));
      if (tsp.migIds.length > 0) {
        g.appendChild(el("rect", { x: p.x + p.w - 4, y: p.y, width: 4, height: p.h, rx: 2, fill: COLORS["Migration"] }));
      }

      const countBadge = `${tsp.swaggerIds.length}←`;
      g.appendChild(el("rect", { class: "node-badge-bg", x: p.x + 8, y: p.y + 9, width: 30, height: 18, fill: color }));
      g.appendChild(el("text", { class: "node-badge-text", x: p.x + 23, y: p.y + 21.5, "text-anchor": "middle" }, countBadge));

      const pkgShort = tsp.pkg.replace(/^@azure-tools\//, "");
      g.appendChild(el("text", { class: "node-label", x: p.x + 44, y: p.y + 16 }, clip(tsp.shortName, 34)));
      g.appendChild(el("text", { class: "node-sub", x: p.x + 44, y: p.y + 29.5 }, clip(pkgShort, 38)));
      g.appendChild(el("title", {}, `${tsp.fullName} (covers ${tsp.swaggerIds.length} Swagger rule(s), ${tsp.migIds.length} migration.md)`));

      g.addEventListener("mouseenter", () => { state.hoveredId = tsp.id; applyHighlight(); });
      g.addEventListener("mouseleave", () => { state.hoveredId = null; applyHighlight(); });
      g.addEventListener("click", (ev) => {
        ev.stopPropagation();
        state.pinnedId = state.pinnedId === tsp.id ? null : tsp.id;
        applyHighlight();
        renderInspector(state.pinnedId);
      });
      nodesGroup.appendChild(g);
    }

    for (const mig of visibleMig) {
      const p = pos.get(mig.id);
      const g = el("g", { class: "node-group", "data-id": mig.id });
      const color = COLORS["Migration"];
      g.appendChild(el("rect", { class: "node-rect", x: p.x, y: p.y, width: p.w, height: p.h }));
      g.appendChild(el("rect", { x: p.x + p.w - 5, y: p.y, width: 5, height: p.h, rx: 3, fill: color }));

      const refBadge = `${mig.swaggerIds.length}×`;
      g.appendChild(el("rect", { class: "node-badge-bg", x: p.x + 7, y: p.y + 9, width: 28, height: 18, fill: color }));
      g.appendChild(el("text", { class: "node-badge-text", x: p.x + 21, y: p.y + 21.5, "text-anchor": "middle" }, refBadge));

      g.appendChild(el("text", { class: "node-label", x: p.x + 41, y: p.y + 22 }, "migration.md"));
      g.appendChild(el("title", {}, `${mig.url} (referenced by ${mig.swaggerIds.length} Swagger rule(s))`));

      g.addEventListener("mouseenter", () => { state.hoveredId = mig.id; applyHighlight(); });
      g.addEventListener("mouseleave", () => { state.hoveredId = null; applyHighlight(); });
      g.addEventListener("click", (ev) => {
        ev.stopPropagation();
        state.pinnedId = state.pinnedId === mig.id ? null : mig.id;
        applyHighlight();
        renderInspector(state.pinnedId);
      });
      nodesGroup.appendChild(g);
    }

    svg.appendChild(nodesGroup);
    applyHighlight();
  }

  function applyHighlight() {
    const activeId = state.hoveredId || state.pinnedId;
    const nodeEls = svg.querySelectorAll(".node-group");
    const edgeEls = svg.querySelectorAll(".edge");

    if (!activeId || !highlightSets.has(activeId)) {
      nodeEls.forEach((n) => n.classList.remove("dimmed", "highlighted", "pinned"));
      edgeEls.forEach((e) => e.classList.remove("dimmed", "highlighted"));
      return;
    }

    const { nodes, edges } = highlightSets.get(activeId);
    nodeEls.forEach((n) => {
      const id = n.getAttribute("data-id");
      const isHit = nodes.has(id);
      n.classList.toggle("dimmed", !isHit);
      n.classList.toggle("highlighted", isHit);
      n.classList.toggle("pinned", id === state.pinnedId);
    });
    edgeEls.forEach((e) => {
      const key = e.getAttribute("data-edge");
      const isHit = edges.has(key);
      e.classList.toggle("dimmed", !isHit);
      e.classList.toggle("highlighted", isHit);
    });
  }

  function renderLink(href, label) {
    const safeLabel = escapeHtml(label);
    return href
      ? `<a href="${escapeHtml(href)}" target="_blank" rel="noopener">${safeLabel}</a>`
      : safeLabel;
  }

  function renderInspector(nodeId) {
    const body = document.getElementById("inspector-body");
    if (!nodeId || (!data.swById.has(nodeId) && !data.tspById.has(nodeId) && !data.migById.has(nodeId))) {
      body.innerHTML = `
        <div class="inspector-card">
          <strong>Overview</strong>
          <div class="legend-grid">
            <div class="legend-item"><span class="tag" style="background:${COLORS["M:1"]}">M:1</span> ${counts["M:1"]} Swagger rules</div>
            <div class="legend-item"><span class="tag" style="background:${COLORS["1:1"]}">1:1</span> ${counts["1:1"]} Swagger rules</div>
            <div class="legend-item"><span class="tag" style="background:${COLORS["1:M"]}">1:M</span> ${counts["1:M"]} Swagger rules</div>
            <div class="legend-item"><span class="tag" style="background:${COLORS["M:N"]}">M:N</span> ${counts["M:N"]} Swagger rules</div>
            <div class="legend-item"><span class="tag" style="background:${COLORS["Structural"]}">Structural</span> ${counts["Structural"]} rules</div>
            <div class="legend-item"><span class="tag" style="background:${COLORS["Unmapped"]}">Unmapped</span> ${counts["Unmapped"]} rules</div>
          </div>
          <div style="margin-top:8px;font-size:12px;">
            <span class="tag" style="background:${COLORS["Migration"]}">migration.md</span>
            ${data.migNodes.length} unique reports (deduplicated from ${counts["with-mig"]} rule rows)
          </div>
        </div>
        <div class="inspector-card">
          <strong>3-Column Flow</strong>
          <p class="hint" style="margin:6px 0 0">
            <strong>Swagger Rule</strong> → <strong>TSP Rule</strong> → <strong>migration.md</strong>.<br>
            Identical <code>migration.md</code> URLs are merged into a single node on the right.
          </p>
        </div>
      `;
      return;
    }

    const clearHeader = `<button type="button" class="clear-btn" id="clear-pin-btn">Clear pin</button>`;
    if (nodeId.startsWith("sw:")) {
      const sw = data.swById.get(nodeId);
      const targetsHtml = sw.tspIds.length
        ? sw.tspIds.map((tid) => {
            const t = data.tspById.get(tid);
            return `<li>${renderLink(t.href, t.fullName)} <span class="tag tag-neutral">covers ${t.swaggerIds.length}</span></li>`;
          }).join("")
        : `<li><em>No TypeSpec rule mapped</em></li>`;
      const migHtml = sw.migIds.length
        ? sw.migIds.map((mid) => {
            const m = data.migById.get(mid);
            return `<li>${renderLink(m.url, m.label + " ↗")} <span class="tag tag-neutral">${m.swaggerIds.length}× shared</span></li>`;
          }).join("")
        : `<li><em>No migration.md linked</em></li>`;
      const prHtml = sw.prs.length
        ? sw.prs.map((p) => renderLink(p.href, p.text)).join(", ")
        : "-";

      body.innerHTML = `
        <div class="inspector-card">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;">
            <span class="tag" style="background:${COLORS[sw.cardinality]}">${escapeHtml(sw.cardinality)}</span>
            ${clearHeader}
          </div>
          <div style="margin-top:8px;font-weight:600;overflow-wrap:anywhere;">${renderLink(sw.href, sw.name + (sw.href ? " ↗" : ""))}</div>
          <div class="meta-row">
            <span class="tag tag-neutral">Status: ${escapeHtml(sw.status)}</span>
            <span class="tag tag-neutral">Enabled: ${escapeHtml(sw.enabled)}</span>
            <span class="tag tag-neutral">Valid: ${escapeHtml(sw.valid)}</span>
          </div>
          <div style="font-size:12px;margin-top:4px;">PR: ${prHtml}</div>
        </div>
        <div class="inspector-card">
          <strong>Mapped TypeSpec Rule(s) (${sw.tspIds.length})</strong>
          <ul class="inspector-list">${targetsHtml}</ul>
        </div>
        <div class="inspector-card">
          <strong>Migration Report (${sw.migIds.length})</strong>
          <ul class="inspector-list">${migHtml}</ul>
        </div>
        ${sw.notes ? `<div class="inspector-card"><strong>Notes</strong><p style="margin:6px 0 0;font-size:12.5px;">${escapeHtml(sw.notes)}</p></div>` : ""}
      `;
    } else if (nodeId.startsWith("tsp:")) {
      const tsp = data.tspById.get(nodeId);
      const swHtml = tsp.swaggerIds.map((sid) => {
        const s = data.swById.get(sid);
        return `<li>${renderLink(s.href, s.name)} <span class="tag tag-neutral">${escapeHtml(s.status)}</span></li>`;
      }).join("");
      const migHtml = tsp.migIds.length
        ? tsp.migIds.map((mid) => {
            const m = data.migById.get(mid);
            return `<li>${renderLink(m.url, m.label + " ↗")} <span class="tag tag-neutral">${m.swaggerIds.length}×</span></li>`;
          }).join("")
        : `<li><em>No migration.md linked</em></li>`;

      body.innerHTML = `
        <div class="inspector-card">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;">
            <span class="tag" style="background:${COLORS[tsp.cardinality]}">${escapeHtml(tsp.cardinality)}</span>
            ${clearHeader}
          </div>
          <div style="margin-top:8px;font-weight:600;overflow-wrap:anywhere;">${renderLink(tsp.href, tsp.shortName + (tsp.href ? " ↗" : ""))}</div>
          <div class="meta-row">
            <span class="tag tag-neutral">${escapeHtml(tsp.pkg)}</span>
          </div>
        </div>
        <div class="inspector-card">
          <strong>Consolidated Swagger Rules (${tsp.swaggerIds.length})</strong>
          <ul class="inspector-list">${swHtml}</ul>
        </div>
        <div class="inspector-card">
          <strong>Linked migration.md (${tsp.migIds.length})</strong>
          <ul class="inspector-list">${migHtml}</ul>
        </div>
      `;
    } else {
      const mig = data.migById.get(nodeId);
      const tspHtml = mig.tspIds.map((tid) => {
        const t = data.tspById.get(tid);
        return `<li>${renderLink(t.href, t.fullName)}</li>`;
      }).join("");
      const swHtml = mig.swaggerIds.map((sid) => {
        const s = data.swById.get(sid);
        return `<li>${renderLink(s.href, s.name)} <span class="tag tag-neutral">${escapeHtml(s.status)}</span></li>`;
      }).join("");

      body.innerHTML = `
        <div class="inspector-card">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;">
            <span class="tag" style="background:${COLORS["Migration"]}">migration.md</span>
            ${clearHeader}
          </div>
          <div style="margin-top:8px;font-weight:600;overflow-wrap:anywhere;">${renderLink(mig.url, mig.label + " ↗")}</div>
          <div class="meta-row">
            <span class="tag tag-neutral">${escapeHtml(mig.sub)}</span>
            <span class="tag tag-neutral">Shared by ${mig.swaggerIds.length} row(s)</span>
          </div>
        </div>
        <div class="inspector-card">
          <strong>Linked TypeSpec Rule(s) (${mig.tspIds.length})</strong>
          <ul class="inspector-list">${tspHtml || "<li><em>None</em></li>"}</ul>
        </div>
        <div class="inspector-card">
          <strong>Referencing Swagger Rules (${mig.swaggerIds.length})</strong>
          <ul class="inspector-list">${swHtml}</ul>
        </div>
      `;
    }

    const btn = document.getElementById("clear-pin-btn");
    if (btn) {
      btn.addEventListener("click", () => {
        state.pinnedId = null;
        applyHighlight();
        renderInspector(null);
      });
    }
  }

  function refreshAll() {
    data = parseMappingTable(table);
    computeCounts();
    populatePackages();
    renderPills();
    renderGraph();
    renderInspector(state.pinnedId);
  }

  searchInput.addEventListener("input", (e) => {
    state.search = e.target.value;
    renderGraph();
  });
  pkgSelect.addEventListener("change", (e) => {
    state.pkg = e.target.value;
    renderGraph();
  });
  statusSelect.addEventListener("change", (e) => {
    state.status = e.target.value;
    renderGraph();
  });

  const tabTable = document.getElementById("tab-table");
  const tabMapping = document.getElementById("tab-mapping");
  const panelTable = document.getElementById("panel-table");
  const panelMapping = document.getElementById("panel-mapping");

  function setTab(which) {
    const isMapping = which === "mapping";
    tabMapping.setAttribute("aria-selected", String(isMapping));
    tabTable.setAttribute("aria-selected", String(!isMapping));
    panelMapping.classList.toggle("hidden", !isMapping);
    panelTable.classList.toggle("hidden", isMapping);
  }
  tabTable.addEventListener("click", () => setTab("table"));
  tabMapping.addEventListener("click", () => setTab("mapping"));

  refreshAll();
  if (typeof MutationObserver !== "undefined") {
    new MutationObserver(refreshAll).observe(table, {
      childList: true,
      subtree: true,
      characterData: true,
      attributes: true,
      attributeFilter: ["href"],
    });
  }
}

if (typeof document !== "undefined") {
  initMappingView();
}
