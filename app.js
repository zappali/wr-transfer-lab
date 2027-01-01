// ---------------------------------- constants & helpers ----------------------------------
const esc = s => (s == null ? "" : String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;"));
const attrEsc = (s) => esc(String(s == null ? "" : s)).replace(/"/g, "&quot;").replace(/'/g, "&#039;");
const signed = (v, d = 0) => {
  const n = Number(v);
  if (!Number.isFinite(n)) return "—";
  const a = Math.abs(n).toFixed(d);
  return n > 0 ? "+" + a : n < 0 ? "−" + a : a;
};
const fmtInt = v => (v == null || !Number.isFinite(v) ? "—" : String(Math.round(v)));
const fmtNum = (v, d = 1) => (v == null || !Number.isFinite(v) ? "—" : Number(v).toFixed(d));
const draftPickText = p => {
  const pick = p && p.draftPick;
  return pick == null || pick === "" || !Number.isFinite(Number(pick)) ? "N/A" : String(pick);
};
const heightText = inches => {
  if (!inches) return "—";
  const ft = Math.floor(inches / 12);
  const inRem = Math.round(inches % 12);
  return `${ft}'${inRem}"`;
};
const starsHTML = (count, colorClass, maxStars = 5) => {
  const n = Math.max(0, Math.min(maxStars, count || 0));
  const on = "\u2605".repeat(n);
  const off = "\u2606".repeat(maxStars - n);
  return `<span class="${colorClass}">${on}${off}</span>`;
};
const medianOf = arr => {
  if (!arr.length) return 0;
  const s = [...arr].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
const fisherCI = (r, n) => {
  if (n < 4 || Math.abs(r) >= 0.9999) return [r, r];
  const z = Math.atanh(r), se = 1 / Math.sqrt(n - 3);
  return [Math.tanh(z - 1.96 * se), Math.tanh(z + 1.96 * se)];
};
const spearman = (xs, ys) => {
  const n = xs.length; if (n < 2) return 0;
  const rank = vals => {
    const sorted = [...vals].sort((a, b) => a - b);
    const ranks = new Map();
    sorted.forEach((v, i) => { if (!ranks.has(v)) ranks.set(v, i + 1); });
    return vals.map(v => ranks.get(v));
  };
  const rx = rank(xs), ry = rank(ys);
  const mx = rx.reduce((a, b) => a + b, 0) / n, my = ry.reduce((a, b) => a + b, 0) / n;
  let num = 0, dx = 0, dy = 0;
  for (let i = 0; i < n; i++) { const a = rx[i] - mx, b = ry[i] - my; num += a * b; dx += a * a; dy += b * b; }
  return (dx === 0 || dy === 0) ? 0 : num / Math.sqrt(dx * dy);
};

// ---------------------------------- data layer ----------------------------------
let LAB = null, BY_ID = new Map();

const loadLab = async () => {
  let res;
  try {
    res = await fetch("wr-lab.json");
    if (!res.ok) throw new Error("static json failed");
  } catch {
    res = await fetch("/api/wr-lab");
    if (!res.ok) throw new Error("failed to load wr-lab");
  }
  LAB = await res.json();
  BY_ID = new Map(LAB.players.map(p => [String(p.id), p]));
  populateControls();
  renderBoard();
  updateCompareBadge();
};

// ---------------------------------- metric defs ----------------------------------
const METRICS = [
  { key: "entrySpeed", label: "Entry speed", unit: " yd/s", diffScale: 5, higherBetter: true },
  { key: "brakingPct", label: "Braking load", unit: "% lost", diffScale: 10, higherBetter: false },
  { key: "retentionPct", label: "Speed retention", unit: "%", diffScale: 100, higherBetter: true },
  { key: "exitAccel", label: "Exit acceleration", unit: " yd/s²", diffScale: 5, higherBetter: true },
  { key: "cutTime", label: "Cut transition", unit: " s", diffScale: 0.5, higherBetter: false },
];

// Games active out of 17 regular-season games for every season since the draft year (through 2025).
const gamesInfo = p => {
  const car = p.career || {};
  const active = Number.isFinite(car.gamesActive) ? car.gamesActive : 0;
  const basePossible = car.possibleGames > 0 ? car.possibleGames : Math.max(1, (car.seasonsObserved || 1) * 17);
  // Guard against rare source-file cases where career games active exceeds 17 × seasons.
  const possible = Math.max(basePossible, active);
  const pct = possible > 0 ? Math.min(100, Math.round((active / possible) * 100)) : 0;
  return { active, possible, pct };
};

// ---------------------------------- state ----------------------------------
const state = {
  view: "grid",
  grid: { search: "", draft: "", sortKey: "career", sortDir: "desc" },
  compareIds: [],
  cardId: null,
  cardOpen: false,
};

const graphsState = { cls: "all", left: "combine", right: "ypr" };

const cardOrder = () => getGridPlayers();

// ---------------------------------- rendering ----------------------------------
const getGridPlayers = () => {
  const q = (state.grid.search || "").toLowerCase();
  const draft = state.grid.draft;
  return LAB.players.filter(p => {
    if (q && !p.name.toLowerCase().includes(q)) return false;
    if (draft && String(p.draftYear) !== draft) return false;
    return true;
  });
};

// Each leaderboard column maps to a real field on the nested player object.
const SORT_GETTERS = {
  name: p => p.name,
  class: p => p.draftYear,
  combine: p => p.closed.score,
  ingame: p => p.open.score,
  shift: p => p.scoreGap,
  ratio: p => p.scoreChangePct,
  routesNum: p => p.open.routes,
  ypr: p => p.career.ypr,
  field: p => p.performance.score,
  career: p => p.career.index,
};

const renderBoard = () => {
  const rows = getGridPlayers();
  try { document.getElementById("rowCountBadge").textContent = `(${rows.length})`; } catch (e) {}
  const getVal = SORT_GETTERS[state.grid.sortKey] || SORT_GETTERS.career;
  const dir = state.grid.sortDir === "desc" ? -1 : 1;
  rows.sort((a, b) => {
    const va = getVal(a), vb = getVal(b);
    if (typeof va === "string" || typeof vb === "string") {
      return String(va ?? "").localeCompare(String(vb ?? "")) * dir || a.name.localeCompare(b.name);
    }
    if (va == null && vb == null) return a.name.localeCompare(b.name);
    if (va == null) return 1;
    if (vb == null) return -1;
    return ((va - vb) * dir) || a.name.localeCompare(b.name);
  });

  const pillList = document.getElementById("pillList");
  if (!rows.length) {
    pillList.innerHTML = `<div style="padding:28px; color:var(--text-sub); text-align:center;">No receivers match your search.</div>`;
    return;
  }
  pillList.innerHTML = rows.map((p, idx) => {
    const cw = Math.max(0, Math.min(100, p.closed.score));
    const ow = Math.max(0, Math.min(100, p.open.score));
    const shiftCls = p.scoreGap >= 0 ? 'var(--white)' : 'var(--slate)';
    const shiftTxt = signed(p.scoreGap, 1);
    const routesStr = `${fmtInt(p.open.routes)} / ${fmtInt(p.open.breaks)}`;
    const ypr = Number.isFinite(p.career.ypr) ? p.career.ypr.toFixed(2) : "—";
    const cupMark = p.career.cup ? '<span class="player-cup">&#127942;</span>' : "";

    return `<div class="pill-row tabular${state.compareIds.includes(String(p.id)) ? " is-compared" : ""}" data-row-number="${idx + 1}" onclick="openCard('${p.id}')">
      <div class="rank-cell"><input class="compare-checkbox" type="checkbox" data-compare-checkbox data-player-id="${p.id}" aria-label="Compare ${esc(p.name)}" ${state.compareIds.includes(String(p.id)) ? "checked" : ""} onclick="event.stopPropagation()"></div>
      <div>
        <div class="player-name" style="font-weight:700; color:#fff;">${esc(p.name)}${cupMark}</div>
        <div class="sub-txt">${esc(p.college)}</div>
      </div>
      <div><strong>${p.draftYear}</strong><div class="sub-txt">#${draftPickText(p)}</div></div>
      <div class="mini-bar"><span style="width:24px; font-weight:700; color:var(--slate-light);">${p.closed.score.toFixed(0)}</span><div class="track"><div class="fill-slate" style="width:${cw}%"></div></div></div>
      <div class="mini-bar"><span style="width:24px; font-weight:700; color:var(--orange);">${p.open.score.toFixed(0)}</span><div class="track"><div class="fill-orange" style="width:${ow}%"></div></div></div>
      <div style="font-weight:700; color:${shiftCls};">${shiftTxt}</div>
      <div>${routesStr}</div>
      <div><strong>${ypr}</strong></div>
      <div><strong style="color:#fff;">${Number.isFinite(p.performance.score) ? p.performance.score.toFixed(1) : "N/A"}</strong><span class="stars-slate">${starsHTML(p.performance.stars ?? 0, "stars-slate", 5)}</span></div>
      <div><strong style="color:#fff;">${p.career.index.toFixed(1)}</strong><span class="stars-orange">${starsHTML(p.career.stars, "stars-orange", 5)}</span></div>
    </div>`;
  }).join("");
};

const toggleSort = key => {
  if (state.grid.sortKey === key) state.grid.sortDir = state.grid.sortDir === "desc" ? "asc" : "desc";
  else { state.grid.sortKey = key; state.grid.sortDir = key === "name" ? "asc" : "desc"; }
  document.querySelectorAll(".sort-th").forEach(el => {
    el.classList.remove("active");
    el.querySelector(".arrow").textContent = "";
  });
  const activeEl = document.querySelector(`.sort-th[data-key="${key}"]`);
  if (activeEl) {
    activeEl.classList.add("active");
    activeEl.querySelector(".arrow").textContent = state.grid.sortDir === "asc" ? "▲" : "▼";
  }
  renderBoard();
};

// ---------------------------------- tab switching ----------------------------------
const switchTab = (view, btn) => {
  state.view = view;
  document.querySelectorAll(".nav-tab").forEach(b => b.classList.remove("active"));
  if (btn) btn.classList.add("active");
  document.querySelectorAll(".view").forEach(s => { s.classList.remove("active"); s.classList.add("hidden"); });
  const el = document.getElementById("view-" + view);
  if (el) { el.classList.remove("hidden"); el.classList.add("active"); }
  closeModal(false);
  if (view === "compare") renderCompare();
  else if (view === "limits") renderLimits();
  else if (view === "methods") renderMethods();
  syncHash();
  updateCompareBadge();
};

const toggleDefs = () => {
  const d = document.getElementById("defBox");
  d.style.display = d.style.display === "grid" ? "none" : "grid";
};

// ---------------------------------- populate controls ----------------------------------
const bindGridControls = () => {
  const search = document.getElementById("searchBox");
  const classSel = document.getElementById("classSelect");
  search.addEventListener("input", () => { state.grid.search = search.value; renderBoard(); });
  classSel.addEventListener("change", () => { state.grid.draft = classSel.value === "all" ? "" : classSel.value; renderBoard(); });
};

const populateControls = () => {
  const meta = LAB.meta;
  const classSel = document.getElementById("classSelect");
  Object.keys(meta.draftSplit || {}).sort().forEach(yr => {
    const o = document.createElement("option");
    o.value = yr; o.textContent = `${yr} Class`;
    classSel.appendChild(o);
  });
  const compareSel = document.getElementById("compareSelect");
  const sorted = [...LAB.players].sort((a, b) => a.name.localeCompare(b.name));
  sorted.forEach(p => {
    const o = document.createElement("option");
    o.value = p.id;
    o.textContent = p.name + (p.career.cup ? " " + String.fromCodePoint(127942) : "") + " | " + p.draftYear + " | " + String.fromCodePoint(9733).repeat(p.career.stars);
    compareSel.appendChild(o);
  });
};

// ---------------------------------- compare ----------------------------------
const updateCompareBadge = () => {
  const count = document.getElementById("compareCount");
  if (count) count.textContent = `${state.compareIds.length}/4`;
};

const addCompareFromSelect = () => {
  const sel = document.getElementById("compareSelect");
  const val = String(sel.value);
  if (val && !state.compareIds.includes(val) && state.compareIds.length < 4) {
    state.compareIds.push(val);
    updateCompareBadge();
    renderBoard();
    renderCompare();
  }
  sel.value = "";
};

const removeCompare = id => {
  state.compareIds = state.compareIds.filter(x => x !== String(id));
  updateCompareBadge();
  renderBoard();
  renderCompare();
};

const clearCompare = () => {
  state.compareIds = [];
  updateCompareBadge();
  renderBoard();
  renderCompare();
};

const syncModalCompareCheckbox = () => {
  const el = document.getElementById("modalCompareCheckbox");
  if (el) {
    el.dataset.playerId = String(state.cardId || "");
    el.checked = state.compareIds.includes(String(state.cardId));
  }
};

document.addEventListener("change", event => {
  const box = event.target.closest("[data-compare-checkbox]");
  if (!box) return;
  const id = box.dataset.playerId || state.cardId;
  toggleCompareId(id, box.checked);
});

const toggleCompareId = (id, checked) => {
  const key = String(id);
  if (checked && !state.compareIds.includes(key)) {
    if (state.compareIds.length < 4) state.compareIds.push(key);
  } else if (!checked) {
    state.compareIds = state.compareIds.filter(x => x !== key);
  }
  updateCompareBadge();
  renderBoard();
  if (state.view === "compare") renderCompare();
  syncModalCompareCheckbox();
};

const renderCompare = () => {
  const grid = document.getElementById("compareGrid");
  const selected = state.compareIds.map(id => BY_ID.get(String(id))).filter(Boolean);
  if (!selected.length) {
    grid.innerHTML = `<div class="compare-placeholder">Select up to 4 WRs to compare side by side.</div>`;
    return;
  }
  grid.innerHTML = selected.map(p => `<div class="compare-card-frame">${buildCardHTML(p, true)}</div>`).join("");
  grid.querySelectorAll(".compare-card-frame").forEach(frame => {
    const card = frame.firstElementChild;
    if (card) frame.style.height = `${card.offsetHeight * 0.8}px`;
  });
};

// ---------------------------------- limits & methods ----------------------------------
const computeSignalCorrelations = () => {
  const corrs = [];
  const push = (key, label, dir, get) => {
    const xs = [], ys = [];
    for (const p of LAB.players) {
      const x = get(p);
      if (Number.isFinite(x)) { xs.push(x); ys.push(p.career.index); }
    }
    if (xs.length < 3) return;
    const rho = spearman(xs, ys);
    corrs.push({ key, label, rho, ci: fisherCI(rho, xs.length), n: xs.length, g: rho >= 0.5 ? "clear" : rho >= 0.3 ? "some" : "none", dir });
  };
  push("targets", "Targets", "receiving targets (REG season)", p => p.open.context.targets);
  push("targetRate", "Target rate (targets ÷ routes)", "target frequency per route", p => p.open.context.targetRate);
  push("ypr", "Yards per route", "receiving yards ÷ tracked routes", p => p.career.ypr);
  push("epa", "EPA per target", "expected points added per target", p => p.career.epaPerTarget);
  push("ngsFinal", "NGS final score", "NGS final combined score", p => p.combineScores.final);
  push("ngsCollege", "NGS college production", "NGS college production score", p => p.combineScores.collegeProduction);
  push("yac", "YAC per catch", "yards after catch ÷ catches", p => p.career.catches > 0 ? p.career.yac / p.career.catches : null);
  push("catchRate", "Catch rate (%)", "catches ÷ targets", p => p.open.context.catchRate);
  push("athleticism", "NGS athleticism score", "NGS athleticism score", p => p.combineScores.athleticism);
  push("closed", "Closed-skill Combine index", "scripted break index (0–100 percentile)", p => p.closed.score);
  push("best", "Best in-game break percentile", "best break composite (0–100)", p => p.open.bestPct);
  push("low", "Low in-game break percentile", "low break composite (0–100)", p => p.open.lowPct);
  push("cons", "Consistency (30+ breaks)", "break-to-break consistency; N = WRs with 30+ breaks", p => p.open.consistency && p.open.consistency.reliable ? p.open.consistency.score : null);
  push("separation", "Separation at pass forward", "separation at pass forward (yd)", p => p.open.context.separation);
  push("open", "In-game execution index", "in-game break index (0–100 percentile)", p => p.open.score);
  push("cushion", "Cushion", "cushion at snap (yd)", p => p.open.context.cushion);
  return corrs;
};

const computeCorrelations = () => {
  const corrs = [];
  const push = (key, label, get) => {
    const xs = [], ys = [];
    for (const p of LAB.players) {
      const x = get(p);
      if (Number.isFinite(x)) { xs.push(x); ys.push(p.career.index); }
    }
    if (xs.length < 2) return;
    const rho = spearman(xs, ys);
    corrs.push({ key, label, rho, ci: fisherCI(rho, xs.length), n: xs.length });
  };
  push("scoreChangePct", "Signed movement index change (%)", p => p.scoreChangePct);
  push("closed", "Closed-skill Combine index", p => p.closed.score);
  push("open", "In-game execution index (median)", p => p.open.score);
  push("cons", "Consistency percentile (30+ breaks)", p => p.open.consistency && p.open.consistency.reliable ? p.open.consistency.score : null);
  push("best", "Best in-game break percentile", p => p.open.bestPct);
  push("low", "Low in-game break percentile", p => p.open.lowPct);
  return corrs;
};

const renderLimits = () => {
  const players = LAB.players;
  const nTotal = players.length;
  const gs = graphsState;
  const positiveCount = players.filter(p => Number.isFinite(p.scoreChangePct) && p.scoreChangePct > 0).length;

  const dotColor = (y) => ({ 2023: "#f8fafc", 2024: "#f97316", 2025: "#94a3b8" }[y] || "#94a3b8");

  const finitePts = (getX, getY) => players
    .map(p => ({ p, x: getX(p), y: getY(p) }))
    .filter(q => Number.isFinite(q.x) && Number.isFinite(q.y));

  const leastSquares = (xs, ys) => {
    const n = xs.length;
    if (n < 2) return null;
    let mx = 0, my = 0;
    for (const v of xs) mx += v;
    for (const v of ys) my += v;
    mx /= n; my /= n;
    let sxx = 0, sxy = 0;
    for (let i = 0; i < n; i++) {
      const dx = xs[i] - mx;
      sxx += dx * dx;
      sxy += dx * (ys[i] - my);
    }
    return sxx ? { slope: sxy / sxx, intercept: my - (sxy / sxx) * mx } : null;
  };

  const statText = (rho, n) => {
    const full = gs.cls !== "all" ? " &nbsp;·&nbsp; full cohort" : "";
    return `ρ ${signed(rho, 2)} &nbsp;·&nbsp; N=${n}${full}`;
  };

  const buildScatter = ({ id, pts, xLabel, yLabel, xMax, yMin = 0, yMax = 100, xStep = 20, yStep = 20,
                          equality = false, zeroLine = false, lineColor = "#94a3b8" }) => {
    const W = 520, H = 270, ml = 46, mr = 12, mt = 12, mb = 42;
    const pw = W - ml - mr, ph = H - mt - mb;
    const xs = pts.map(q => q.x), ys = pts.map(q => q.y);
    const rho = pts.length > 1 ? spearman(xs, ys) : 0;
    const fit = leastSquares(xs, ys);
    const xS = v => ml + Math.max(0, Math.min(xMax, v)) / xMax * pw;
    const yS = v => mt + (1 - (Math.max(yMin, Math.min(yMax, v)) - yMin) / (yMax - yMin)) * ph;

    let svg = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(xLabel)} vs ${esc(yLabel)}">`;
    for (let v = yMin; v <= yMax + 1e-9; v += yStep) {
      const y = yS(v);
      svg += `<line x1="${ml}" y1="${y}" x2="${ml+pw}" y2="${y}" class="graphs-gridline"/>`;
      svg += `<text x="${ml-7}" y="${y+3}" text-anchor="end" class="graphs-tick">${v}</text>`;
    }
    for (let v = 0; v <= xMax + 1e-9; v += xStep) {
      const x = xS(v);
      svg += `<line x1="${x}" y1="${mt}" x2="${x}" y2="${mt+ph}" class="graphs-gridline"/>`;
      svg += `<text x="${x}" y="${mt+ph+16}" text-anchor="middle" class="graphs-tick">${v}</text>`;
    }
    svg += `<defs><clipPath id="clip-${id}"><rect x="${ml}" y="${mt}" width="${pw}" height="${ph}"/></clipPath></defs>`;
    svg += `<g clip-path="url(#clip-${id})">`;
    if (zeroLine) svg += `<line x1="${ml}" y1="${yS(0)}" x2="${ml+pw}" y2="${yS(0)}" class="graphs-zeroline"/>`;
    if (equality) {
      const m = Math.min(xMax, yMax);
      svg += `<line x1="${xS(0)}" y1="${yS(0)}" x2="${xS(m)}" y2="${yS(m)}" class="graphs-equalline"/>`;
    }
    if (fit) {
      svg += `<line x1="${xS(0)}" y1="${yS(fit.intercept)}" x2="${xS(xMax)}" y2="${yS(fit.intercept + fit.slope * xMax)}" class="graphs-fitline" style="stroke:${lineColor}"/>`;
    }
    for (const q of pts) {
      const dim = gs.cls !== "all" && String(q.p.draftYear) !== gs.cls;
      const detail = `${q.p.draftYear} | ${xLabel}: ${q.x.toFixed(2)} | ${yLabel}: ${q.y.toFixed(2)}`;
      svg += `<circle class="graphs-point" data-tip-name="${attrEsc(q.p.name)}" data-tip-detail="${attrEsc(detail)}" cx="${xS(q.x)}" cy="${yS(q.y)}" r="${dim ? 6 : 7.2}" fill="${dotColor(q.p.draftYear)}" fill-opacity="${dim ? 0.15 : 0.85}" stroke="#111215" stroke-width="1.5" aria-label="${attrEsc(q.p.name)}"><title>${esc(q.p.name)}</title></circle>`;
    }
    svg += `</g>`;
    svg += `<text x="${ml + pw / 2}" y="${H - 4}" text-anchor="middle" class="graphs-axis-label">${esc(xLabel)}</text>`;
    svg += `<text x="13" y="${mt + ph / 2}" transform="rotate(-90 13 ${mt + ph / 2})" text-anchor="middle" class="graphs-axis-label">${esc(yLabel)}</text></svg>`;
    return { svg, rho, n: pts.length };
  };

  const buildTierGraph = () => {
    const tiers = [
      { label: "Elite Combine (75+)", test: p => p.closed.score >= 75 },
      { label: "Above Avg (60–<75)", test: p => p.closed.score >= 60 && p.closed.score < 75 },
      { label: "Below Avg (<60)", test: p => p.closed.score < 60 },
    ].map(t => {
      const rows = players.filter(p => Number.isFinite(p.closed.score) && Number.isFinite(p.open.score) && t.test(p));
      const mean = get => rows.reduce((sum, p) => sum + get(p), 0) / (rows.length || 1);
      return { label: t.label, n: rows.length, combine: mean(p => p.closed.score), ingame: mean(p => p.open.score) };
    });
    const total = tiers.reduce((sum, t) => sum + t.n, 0);
    const range = Math.max(...tiers.map(t => t.ingame)) - Math.min(...tiers.map(t => t.ingame));
    const W = 640, H = 310, ml = 48, mr = 18, mt = 24, mb = 70;
    const pw = W - ml - mr, ph = H - mt - mb, base = mt + ph;
    const yS = v => base - Math.max(0, Math.min(100, v)) / 100 * ph;
    const centers = tiers.map((_, i) => ml + pw * (i + 0.5) / tiers.length);
    const bw = 42, gap = 8;
    let svg = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Mean Combine and In-Game Movement Index by Combine score tier">`;
    for (const v of [0, 25, 50, 75, 100]) {
      const y = yS(v);
      svg += `<line x1="${ml}" y1="${y}" x2="${ml + pw}" y2="${y}" class="graphs-gridline"/><text x="${ml - 8}" y="${y + 3}" text-anchor="end" class="graphs-tick">${v}</text>`;
    }
    svg += `<line x1="${ml}" y1="${base}" x2="${ml + pw}" y2="${base}" class="graphs-baseline"/>`;
    const barRows = tiers.map((t, i) => {
      const cx = centers[i], combineX = cx - bw - gap / 2, gameX = cx + gap / 2;
      const combineY = yS(t.combine), gameY = yS(t.ingame);
      svg += `<rect x="${combineX}" y="${combineY}" width="${bw}" height="${base - combineY}" rx="6" fill="rgba(148,163,184,0.35)" stroke="#94a3b8" stroke-width="1.5"><title>${t.label} | Combine average ${t.combine.toFixed(1)} | N=${t.n}</title></rect>`;
      svg += `<rect x="${gameX}" y="${gameY}" width="${bw}" height="${base - gameY}" rx="6" fill="rgba(249,115,22,0.30)" stroke="#f97316" stroke-width="1.5"><title>${t.label} | In-Game average ${t.ingame.toFixed(1)} | N=${t.n}</title></rect>`;
      svg += `<text x="${combineX + bw/2}" y="${combineY - 8}" text-anchor="middle" class="graphs-tier-value graphs-tier-combine">${t.combine.toFixed(1)}</text>`;
      svg += `<text x="${gameX + bw/2}" y="${gameY - 8}" text-anchor="middle" class="graphs-tier-value graphs-tier-ingame">${t.ingame.toFixed(1)}</text>`;
      svg += `<text x="${cx}" y="${base + 24}" text-anchor="middle" class="graphs-tier-label">${esc(t.label)}</text>`;
      svg += `<text x="${cx}" y="${base + 42}" text-anchor="middle" class="graphs-tick">${t.n} WRs</text>`;
      return { combine: [cx, combineY], ingame: [cx, gameY] };
    });
    const line = key => barRows.map(p => p[key].join(",")).join(" ");
    svg += `<polyline points="${line("combine")}" fill="none" class="graphs-tier-line graphs-tier-combine-line"/>`;
    svg += `<polyline points="${line("ingame")}" fill="none" class="graphs-tier-line graphs-tier-ingame-line"/>`;
    for (const p of barRows) {
      svg += `<circle cx="${p.combine[0]}" cy="${p.combine[1]}" r="3.5" class="graphs-tier-marker graphs-tier-combine-marker"/>`;
      svg += `<circle cx="${p.ingame[0]}" cy="${p.ingame[1]}" r="4" class="graphs-tier-marker graphs-tier-ingame-marker"/>`;
    }
    svg += `</svg>`;
    return { svg, n: total, range };
  };

  const buildGapPanel = () => {
    const groups = [
      { label: "Fewer than 20 games", test: p => p.career.gamesActive < 20 },
      { label: "20–40 games", test: p => p.career.gamesActive >= 20 && p.career.gamesActive <= 40 },
      { label: "More than 40 games", test: p => p.career.gamesActive > 40 },
    ];
    const allVals = players.map(p => p.scoreChangePct).filter(Number.isFinite);
    const overallMedian = allVals.length ? medianOf(allVals) : 0;
    const positiveCount = allVals.filter(v => v > 0).length;
    const gMin = Math.min(...allVals), gMax = Math.max(...allVals);
    const axisMin = Math.floor(gMin / 20) * 20 - 20;
    const axisMax = Math.ceil(gMax / 20) * 20 + 20;
    const W = 520, H = 36, ml = 10, mr = 10, mt = 2, mb = 2;
    const pw = W - ml - mr, ph = H - mt - mb;
    const xS = v => ml + (v - axisMin) / (axisMax - axisMin) * pw;

    let html = `<div class="graphs-gap-head"><div><div class="graphs-kicker">Exposure &amp; Shift Distribution</div><div class="graphs-gap-title">Signed GAP% by Games Active</div></div></div><div class="graphs-gap-wrap">`;
    for (const g of groups) {
      const pts = players.filter(g.test).filter(p => Number.isFinite(p.scoreChangePct));
      const med = pts.length ? medianOf(pts.map(p => p.scoreChangePct)) : 0;
      const zeroX = xS(0);
      const dots = pts.map(q => {
        const dim = gs.cls !== "all" && String(q.draftYear) !== gs.cls;
        const pos = xS(q.scoreChangePct);
        const isGain = q.scoreChangePct > 0;
        const detail = `${q.draftYear} | ${q.career.gamesActive} games active | GAP ${signed(q.scoreChangePct, 1)}%`;
        return `<circle class="graphs-point" data-tip-name="${attrEsc(q.name)}" data-tip-detail="${attrEsc(detail)}" cx="${pos}" cy="${mt + ph/2}" r="${dim ? 6 : 7.2}" fill="${isGain ? "#f97316" : dotColor(q.draftYear)}" fill-opacity="${dim ? 0.15 : 0.85}" stroke="#111215" stroke-width="1.5" aria-label="${attrEsc(q.name)}"><title>${esc(q.name)}</title></circle>`;
      }).join("");
      html += `
        <div class="graphs-gap-group" style="margin-bottom:8px;">
          <div style="display:flex;justify-content:space-between;font-size:12px;margin-bottom:6px;">
            <span class="graphs-gap-label" style="font-weight:600;color:var(--text-main);">${esc(g.label)}</span>
            <span class="tabular" style="color:var(--text-sub);">N=${pts.length} · Median ${signed(med, 1)}%</span>
          </div>
          <svg viewBox="0 0 ${W} ${H}" class="graphs-gap-svg" role="img" aria-label="Signed GAP% for ${esc(g.label)}">
            <line x1="${ml}" y1="${mt+ph/2}" x2="${ml+pw}" y2="${mt+ph/2}" class="graphs-gap-track"/>
            <line x1="${zeroX}" y1="${mt}" x2="${zeroX}" y2="${mt+ph}" class="graphs-gap-zeroline"/>
            ${dots}
          </svg>
        </div>`;
    }
    html += `</div><div class="graphs-gap-axis tabular"><span>${axisMin}%</span><span>0% = equal index</span><span>+${axisMax}%</span></div>
      <div class="graphs-gap-summary" style="margin-top:8px;font-size:11px;color:var(--text-sub);display:flex;justify-content:space-between;">
        <span>Overall median: <b style="color:var(--text-main);">${signed(overallMedian, 1)}%</b></span>
        <span>Positive GAP: <b style="color:var(--orange);">${positiveCount} of ${nTotal}</b></span>
      </div>`;
    return html;
  };

  const forestFmt = v => (v > 0 ? "+" + v.toFixed(2) : v.toFixed(2));
  const forestSeries = {
    career: {
      label: "Career Index (N=75)", tipLabel: "Career Index", n: 75,
      ci: "graphs-forest-ci-career", dot: "graphs-forest-dot-career", val: "graphs-forest-val-career", swatch: "graphs-forest-swatch-career",
    },
    field: {
      label: "Field IDX (N=74)", tipLabel: "Field IDX", n: 74,
      ci: "graphs-forest-ci-field", dot: "graphs-forest-dot-field", val: "graphs-forest-val-field", swatch: "graphs-forest-swatch-field",
    },
    combine: {
      label: "Combine Movement Index (N=75)", tipLabel: "Opportunity Index", n: 75,
      ci: "graphs-forest-ci-career", dot: "graphs-forest-dot-career", val: "graphs-forest-val-career", swatch: "graphs-forest-swatch-career",
    },
    ingame: {
      label: "In-Game Movement Index (N=75)", tipLabel: "Opportunity Index", n: 75,
      ci: "graphs-forest-ci-field", dot: "graphs-forest-dot-field", val: "graphs-forest-val-field", swatch: "graphs-forest-swatch-field",
    },
  };

  const buildForestPanel = ({ ariaLabel, kicker, title, subtitle, legendKeys, rows, note = "" }) => {
    const W = 560, rowH = 52, padL = 180, padR = 50, padT = 24, padB = 34;
    const H = padT + rows.length * rowH + padB;
    const plotW = W - padL - padR;
    const sx = v => padL + ((v + 0.5) / 1.0) * plotW;
    const plotBottom = H - padB;

    let svg = `<svg viewBox="0 0 ${W} ${H}" class="graphs-forest-svg" role="img" aria-label="${attrEsc(ariaLabel)}">`;
    svg += `<rect x="${sx(-0.2)}" y="${padT}" width="${sx(0.2) - sx(-0.2)}" height="${plotBottom - padT}" rx="6" class="graphs-forest-band"/>`;
    svg += `<text x="${sx(0)}" y="${padT - 7}" text-anchor="middle" class="graphs-forest-band-label">NEAR-ZERO NOISE ZONE (−0.20 TO +0.20)</text>`;
    for (const t of [-0.4, -0.2, 0, 0.2, 0.4]) {
      const x = sx(t);
      svg += `<line x1="${x}" y1="${padT}" x2="${x}" y2="${plotBottom}" class="${t === 0 ? "graphs-forest-zero" : "graphs-forest-gridline"}"/>`;
      svg += `<text x="${x}" y="${H - 10}" text-anchor="middle" class="${t === 0 ? "graphs-forest-tick-zero" : "graphs-forest-tick"}">${t === 0 ? "0.00 (No Effect)" : forestFmt(t)}</text>`;
    }
    svg += rows.map((rowData, i) => {
      const yMid = padT + i * rowH + rowH / 2;
      const ys = rowData.items.length === 1 ? [yMid] : [yMid - 8, yMid + 8];
      let row = i > 0 ? `<line x1="0" y1="${padT + i * rowH}" x2="${W}" y2="${padT + i * rowH}" class="graphs-forest-row-sep"/>` : "";
      row += `<text x="6" y="${yMid + 4}" class="graphs-forest-trait">${esc(rowData.name)}</text>`;
      row += rowData.items.map((item, j) => {
        const s = forestSeries[item.key];
        const y = ys[j];
        const tipName = `${rowData.name} · ${s.tipLabel}`;
        const tipDetail = `ρ ${forestFmt(item.rho)} · 95% CI [${forestFmt(item.lo)}, ${forestFmt(item.hi)}] · N=${s.n}`;
        return `<line x1="${sx(item.lo)}" y1="${y}" x2="${sx(item.hi)}" y2="${y}" class="${s.ci}"/>`
          + `<circle class="graphs-point ${s.dot}" data-tip-name="${attrEsc(tipName)}" data-tip-detail="${attrEsc(tipDetail)}" cx="${sx(item.rho)}" cy="${y}" r="4.5" aria-label="${attrEsc(tipName)}"></circle>`
          + `<text x="${sx(item.hi) + 8}" y="${y + 3.5}" class="${s.val}">${forestFmt(item.rho)}</text>`;
      }).join("");
      return row;
    }).join("");
    svg += `</svg>`;

    const legend = legendKeys.map(key => {
      const s = forestSeries[key];
      return `<span><i class="${s.swatch}"></i>${esc(s.label)}</span>`;
    }).join("");

    return `
      <div class="graphs-panel graphs-forest-panel">
        <div class="graphs-panel-head">
          <div class="graphs-panel-title">
            <div class="graphs-kicker">${esc(kicker)}</div>
            <div class="graphs-gap-title">${esc(title)}</div>
            <div class="graphs-stat">${esc(subtitle)}</div>
          </div>
          <div class="graphs-forest-legend">${legend}</div>
        </div>
        <div class="graphs-chart graphs-forest-chart">${svg}</div>
        ${note ? `<div class="graphs-forest-note">${esc(note)}</div>` : ""}
      </div>`;
  };

  const forestTraitPanel = buildForestPanel({
    ariaLabel: "Combine trait associations with Career Index and Field IDX, with 95% bootstrap confidence intervals",
    kicker: "Combine Traits vs. Receiving Outcomes",
    title: "All 10 Point Estimates Sit Inside the ±0.20 Noise Zone",
    subtitle: "Spearman ρ and 1,500-resample bootstrap 95% CIs across Career Index (N=75) and Field IDX (N=74).",
    legendKeys: ["career", "field"],
    rows: [
      { name: "Entry speed", items: [{ key: "career", rho: -0.04, lo: -0.27, hi: 0.19 }, { key: "field", rho: 0.06, lo: -0.19, hi: 0.30 }] },
      { name: "Braking load", items: [{ key: "career", rho: 0.07, lo: -0.17, hi: 0.30 }, { key: "field", rho: 0.16, lo: -0.09, hi: 0.39 }] },
      { name: "Speed retention", items: [{ key: "career", rho: 0.11, lo: -0.11, hi: 0.31 }, { key: "field", rho: 0.07, lo: -0.18, hi: 0.29 }] },
      { name: "Exit acceleration", items: [{ key: "career", rho: 0.10, lo: -0.14, hi: 0.31 }, { key: "field", rho: -0.10, lo: -0.33, hi: 0.14 }] },
      { name: "Cut transition time", items: [{ key: "career", rho: 0.15, lo: -0.10, hi: 0.38 }, { key: "field", rho: -0.01, lo: -0.26, hi: 0.21 }] },
    ],
  });

  const forestOpportunityPanel = buildForestPanel({
    ariaLabel: "Combine and In-Game Movement Index associations with Opportunity Index, with 95% bootstrap confidence intervals",
    kicker: "Movement Indices vs. Opportunity Index",
    title: "Both Point Estimates Sit Inside the ±0.20 Noise Zone",
    subtitle: "Spearman ρ and 1,500-resample bootstrap 95% CIs against Opportunity Index (snaps + games only, no receiving yards or YPR).",
    legendKeys: ["combine", "ingame"],
    rows: [
      { name: "Combine Movement Index", items: [{ key: "combine", rho: 0.19, lo: -0.03, hi: 0.40 }] },
      { name: "In-Game Movement Index", items: [{ key: "ingame", rho: -0.13, lo: -0.35, hi: 0.10 }] },
    ],
    note: "Both 95% CIs include zero, and the associations are no stronger than against the Career Index.",
  });

  const renderGraphs = () => {
    let leftPts, leftXLabel, leftLineColor;
    if (gs.left === "combine") {
      leftPts = finitePts(p => p.closed.score, p => p.career.index);
      leftXLabel = "Combine Movement Index";
      leftLineColor = "#94a3b8";
    } else {
      leftPts = finitePts(p => p.open.score, p => p.career.index);
      leftXLabel = "In-Game Movement Index";
      leftLineColor = "#94a3b8";
    }
    const left = buildScatter({ id: "g-left", pts: leftPts, xLabel: leftXLabel, yLabel: "Career Index", xMax: 100, lineColor: leftLineColor });

    let rightPts, rightXLabel, rightLineColor;
    if (gs.right === "ypr") {
      rightPts = finitePts(p => p.career.ypr, p => p.career.index);
      rightXLabel = "Yards per Route";
      rightLineColor = "#f97316";
    } else {
      rightPts = finitePts(p => p.performance.score, p => p.career.index);
      rightXLabel = "Field IDX";
      rightLineColor = "#f97316";
    }
    const right = buildScatter({ id: "g-right", pts: rightPts, xLabel: rightXLabel, yLabel: "Career Index", xMax: gs.right === "ypr" ? 3.5 : 100, xStep: gs.right === "ypr" ? 0.5 : 20, lineColor: rightLineColor });

    const tierGraph = buildTierGraph();

    const gapHtml = buildGapPanel();

    document.getElementById("limitsHost").innerHTML = `
      <div class="graphs-page">
        <div class="graphs-tooltip" role="tooltip" aria-hidden="true"><strong class="graphs-tooltip-name"></strong><span class="graphs-tooltip-detail"></span></div>
        <div class="graphs-head">
          <div class="graphs-legend">
            <span class="graphs-kicker">Highlight Class:</span>
            <button class="graphs-pill ${gs.cls === "all" ? "active" : ""}" data-cls="all">All (75)</button>
            <button class="graphs-pill ${gs.cls === "2023" ? "active" : ""}" data-cls="2023"><span class="graphs-dot" style="background:#f8fafc"></span> 2023</button>
            <button class="graphs-pill ${gs.cls === "2024" ? "active" : ""}" data-cls="2024"><span class="graphs-dot" style="background:#f97316"></span> 2024</button>
            <button class="graphs-pill ${gs.cls === "2025" ? "active" : ""}" data-cls="2025"><span class="graphs-dot" style="background:#94a3b8"></span> 2025</button>
          </div>
        </div>
        <div class="story-grid">
          <div class="graphs-panel">
            <div class="graphs-panel-head">
              <div class="graphs-panel-title">
                <div class="graphs-kicker">Movement Indices vs Career Index</div>
                <div class="graphs-stat" id="g-leftStat">${statText(left.rho, left.n)}</div>
              </div>
              <div class="graphs-seg">
                <button class="graphs-seg-btn ${gs.left === "combine" ? "active" : ""}" data-side="left" data-mode="combine">Combine</button>
                <button class="graphs-seg-btn ${gs.left === "ingame" ? "active" : ""}" data-side="left" data-mode="ingame">In-Game</button>
              </div>
            </div>
            <div class="graphs-chart">${left.svg}</div>
          </div>
          <div class="graphs-panel">
            <div class="graphs-panel-head">
              <div class="graphs-panel-title">
                <div class="graphs-kicker">On-Field Efficiency vs Career Index</div>
                <div class="graphs-stat" id="g-rightStat">${statText(right.rho, right.n)}</div>
              </div>
              <div class="graphs-seg">
                <button class="graphs-seg-btn ${gs.right === "ypr" ? "active-orange" : ""}" data-side="right" data-mode="ypr">Yards / Route</button>
                <button class="graphs-seg-btn ${gs.right === "field" ? "active-orange" : ""}" data-side="right" data-mode="field">Field IDX</button>
              </div>
            </div>
            <div class="graphs-chart">${right.svg}</div>
          </div>
        </div>
        <div class="story-grid">
          <div class="graphs-panel">
            <div class="graphs-panel-head">
              <div class="graphs-panel-title">
                <div class="graphs-kicker">Combine vs. In-Game Tiers</div>
                <div class="graphs-gap-title">Higher Combine Tiers, Similar In-Game Averages</div>
                <div class="graphs-stat">Mean index by tier · In-Game range ${tierGraph.range.toFixed(1)} pts · N=${tierGraph.n}</div>
              </div>
              <div class="graphs-tier-legend"><span><i class="graphs-tier-combine-swatch"></i>Combine Avg</span><span><i class="graphs-tier-ingame-swatch"></i>In-Game Avg</span></div>
            </div>
            <div class="graphs-chart">${tierGraph.svg}</div>
          </div>
          <div class="graphs-panel">${gapHtml}</div>
        </div>
        <div class="story-grid">
          ${forestTraitPanel}
          ${forestOpportunityPanel}
        </div>
        <div class="graphs-caveat">
          <strong style="color:#fff;">Diagnostic note:</strong> Only <span style="color:var(--orange);font-weight:700;">${positiveCount} of ${nTotal}</span> WRs post a higher in-game index than Combine index. Because Career Index incorporates snaps, yards, yards per route, and games active, correlations with on-field rate metrics are partly endogenous.
        </div>
      </div>
    `;
    const host = document.getElementById("limitsHost");
    const tooltip = host.querySelector(".graphs-tooltip");
    const positionTooltip = event => {
      const left = Math.max(8, Math.min(event.clientX + 14, window.innerWidth - tooltip.offsetWidth - 8));
      const top = Math.max(8, Math.min(event.clientY + 14, window.innerHeight - tooltip.offsetHeight - 8));
      tooltip.style.left = left + "px";
      tooltip.style.top = top + "px";
    };
    host.onpointerover = event => {
      const dot = event.target.closest?.(".graphs-point");
      if (!dot) return;
      tooltip.querySelector(".graphs-tooltip-name").textContent = dot.dataset.tipName;
      tooltip.querySelector(".graphs-tooltip-detail").textContent = dot.dataset.tipDetail;
      tooltip.style.display = "block";
      tooltip.setAttribute("aria-hidden", "false");
      positionTooltip(event);
    };
    host.onpointermove = event => {
      if (event.target.closest?.(".graphs-point") && tooltip.style.display === "block") positionTooltip(event);
    };
    host.onpointerout = event => {
      if (!event.target.closest?.(".graphs-point")) return;
      tooltip.style.display = "none";
      tooltip.setAttribute("aria-hidden", "true");
    };
    host.querySelectorAll(".graphs-pill").forEach(b => {
      b.addEventListener("click", () => {
        gs.cls = b.getAttribute("data-cls");
        host.querySelectorAll(".graphs-pill").forEach(x => x.classList.remove("active"));
        b.classList.add("active");
        renderGraphs();
      });
    });
    host.querySelectorAll(".graphs-seg-btn").forEach(b => {
      b.addEventListener("click", () => {
        const side = b.getAttribute("data-side");
        const mode = b.getAttribute("data-mode");
        const parent = b.parentElement;
        parent.querySelectorAll(".graphs-seg-btn").forEach(x => x.classList.remove("active", "active-orange"));
        b.classList.add(mode === "ypr" || mode === "field" ? "active-orange" : "active");
        if (side === "left") gs.left = mode; else gs.right = mode;
        renderGraphs();
      });
    });
  };

  renderGraphs();
};


const renderMethods = () => {
  const m = LAB.meta, cov = m.coverage || {}, d = m.detector || {};
  const splitText = Object.entries(m.draftSplit || {}).sort(([a], [b]) => a.localeCompare(b)).map(([year, count]) => year + ": " + count).join(" · ");
  const careerWeights = [m.careerWeights?.snapsPct, m.careerWeights?.recYardsPct, m.careerWeights?.yprPct, m.careerWeights?.gamesPct].map(v => Math.round(v * 100)).join("/");
  const starThresholds = m.starRule?.thresholds || { five: 90, four: 80, three: 60, two: 30, one: 20 };
  const starBands = `5★ ${starThresholds.five}+; 4★ ${starThresholds.four}+; 3★ ${starThresholds.three}+; 2★ ${starThresholds.two}+; 1★ ${starThresholds.one}+; below ${starThresholds.one} no stars`;
  const sourceNames = ["combine_tracking.csv", "game_tracking_2023/2024/2025.csv", "player_play.csv", "player_career_successes.csv", "games.csv"];
  const sourceText = sourceNames.map(name => `<span style="font-family:ui-monospace,SFMono-Regular,Consolas,monospace;background:rgba(255,255,255,0.04);border:1px solid var(--glass-border);border-radius:6px;padding:2px 6px;font-size:11px;color:var(--slate);">${esc(name)}</span>`).join(" · ");

  document.getElementById("methodsHost").innerHTML = `
    <div class="info-grid methods-compact">
      <section class="info-card wide" style="grid-column:1/-1;">
        <h3>Sample</h3>
        <p><b>${m.cohortSize} WRs</b> from ${esc(splitText)} draft classes. Each has Combine tracking for SLANT_ROUTE_LEFT and DAGGER_ROUTE_LEFT plus NFL route context.</p>
        <p>Regular season is the primary game sample. Preseason is excluded; postseason stays separate.</p>
        <p><b>Detected breaks per player:</b> ${cov.closedBreaksMin}–${cov.closedBreaksMax} at the Combine and ${cov.openBreaksMin}–${cov.openBreaksMax} in games.</p>
      </section>
      <section class="info-card">
        <h3>Movement measure</h3>
        <p>A break is detected when heading changes at least ${d.minTurnDeg}° while entry speed is at least ${d.minEntrySpeed} yd/s. Speed is smoothed over ${d.speedSmoothFrames} frames; at most one primary break is kept per attempt.</p>
        <details><summary>Five metrics</summary><ul>
          <li><b>Entry speed:</b> Speed entering the turn</li>
          <li><b>Braking load:</b> Percent of entry speed lost</li>
          <li><b>Speed retention:</b> Exit speed ÷ entry speed</li>
          <li><b>Exit acceleration:</b> Speed recovery after the trough</li>
          <li><b>Cut transition:</b> Turn onset to heading stabilization</li>
        </ul></details>
        <p style="font-size:12px;color:var(--text-muted);margin-top:6px;">The same detector is applied to scripted drills and reactive routes. That keeps the calculation consistent; it does not make the tasks equivalent.</p>
      </section>
      <section class="info-card">
        <h3>Scores and limits</h3>
        <ul style="font-size:12.5px;color:var(--text-sub);line-height:1.6;margin-bottom:8px;">
          <li><b>Combine and in-game indices (0 to 100):</b> each averages five oriented metric percentiles. Both contexts use the same pooled reference set of 75 Combine and 75 in-game player medians per metric.</li>
          <li><b>Composite score gap (points):</b> in-game index minus Combine index.</li>
          <li><b>Signed index change (percent):</b> score gap divided by Combine index, times 100. This describes index change, not physical ability or proof of transfer.</li>
        </ul>
      </section>
      <section class="info-card">
        <h3>Study-Defined Career Index + Field Index</h3>
        <p><b>Career Index (custom, not official NFL):</b> within-draft-class percentiles: snaps ${careerWeights.split("/")[0]}%, receiving yards ${careerWeights.split("/")[1]}%, yards per route ${careerWeights.split("/")[2]}%, games active ${careerWeights.split("/")[3]}%. Stars: ${starBands}.</p>
        <p><b>FIELD IDX:</b> equal-weight mean of cohort percentile ranks for yards per route, target rate (targets ÷ routes), catch rate (catches ÷ targets), and EPA per target; all four are required. It summarizes receiving rates, not tracked route-break execution. It uses the same star cutoffs as Career Index, but measures a different composite.</p>
        <p><b>Games selected %:</b> games active ÷ (17 × seasons observed since draft year through 2025). Normalizes opportunity across draft classes; injuries/suspensions/roster decisions lower it equally.</p>
      </section>
      <section class="info-card wide" style="grid-column:1/-1;">
        <h3>Sources</h3>
        <p style="font-size:12px;color:var(--text-sub);">${sourceText}</p>
      </section>
    </div>`;
};

// ---------------------------------- player card ----------------------------------
const buildCardHTML = (p, insideCompare = false) => {
  const c = p.closed, o = p.open, car = p.career, ctx = o.context;
  const cScore = c.score, oScore = o.score;
  const changeTxt = signed(p.scoreChangePct, 1) + "%";
  const perf = p.performance;
  const slant = c.traces.find(t => t.drill === "SLANT_ROUTE_LEFT");
  const dagger = c.traces.find(t => t.drill === "DAGGER_ROUTE_LEFT");
  const openTrace = o.trace;

  const gapTxt = signed(p.scoreGap, 1);
  const gapColor = p.scoreGap > 0 ? 'var(--white)' : p.scoreGap < 0 ? 'var(--slate)' : 'var(--white)';

  // Concentric donut
  const rOuter = 100, cOuter = 2 * Math.PI * rOuter;
  const rInner = 76, cInner = 2 * Math.PI * rInner;
  const offOuter = cOuter * (1 - oScore / 100);
  const offInner = cInner * (1 - cScore / 100);

  // 5-metric rows
  const metricRows = METRICS.map(m => {
    const cm = c.metrics[m.key], om = o.metrics[m.key];
    const cNum = cm && Number.isFinite(cm.raw) ? cm.raw : null;
    const gNum = om && Number.isFinite(om.raw) ? om.raw : null;
    const unit = m.unit;
    let cVal = cNum != null ? (m.label === "Braking load" ? fmtNum(cNum, 1) : fmtNum(cNum, 2)) + unit : "?";
    let gVal = gNum != null ? (m.label === "Braking load" ? fmtNum(gNum, 1) : fmtNum(gNum, 2)) + unit : "?";
    let diffTxt = "—";
    let diffColor = "var(--text-muted)";
    let barColor = "var(--text-muted)";
    let barW = 0, barL = 50;
    if (cNum != null && gNum != null) {
      const rawDiff = +(gNum - cNum).toFixed(2);
      const favorableDiff = m.higherBetter ? rawDiff : -rawDiff;
      diffTxt = (rawDiff > 0 ? "+" : rawDiff < 0 ? "−" : "") + Math.abs(rawDiff) + unit;
      diffColor = favorableDiff > 0 ? "var(--white)" : favorableDiff < 0 ? "var(--slate)" : "var(--text-muted)";
      barColor = favorableDiff > 0 ? "var(--slate-light)" : favorableDiff < 0 ? "rgba(148,163,184,0.45)" : "var(--text-muted)";
      // The bar always points right for a favorable raw change; its scale is metric-specific.
      const frac = Math.max(-1, Math.min(1, favorableDiff / m.diffScale));
      barW = Math.abs(frac) * 50;
      barL = frac < 0 ? 50 - barW : 50;
    }
    return `
      <div style="padding:4px 0;" class="tabular">
        <div style="display:grid; grid-template-columns:1.25fr auto 1fr; align-items:baseline; margin-bottom:5px; font-size:14.4px;">
          <div>
            <span style="color:var(--text-muted); font-size:13.2px; margin-right:6px;" title="The arrow marks the favorable raw direction.">${m.label} <span style="color:var(--text-sub);">${m.higherBetter ? "↑" : "↓"}</span></span>
            <strong style="color:var(--slate-light);">${cVal}</strong>
          </div>
          <strong style="color:${diffColor}; font-size:12px; padding:0 10px;">${diffTxt}</strong>
          <div style="text-align:right;">
            <strong style="color:var(--orange);">${gVal}</strong>
          </div>
        </div>
        <div style="position:relative; height:6px; background:rgba(255,255,255,0.08); border-radius:99px;">
          <div style="position:absolute; left:50%; top:-2px; bottom:-2px; width:1px; background:rgba(255,255,255,0.35);"></div>
          ${barW > 0 ? `<div style="position:absolute; left:${barL.toFixed(2)}%; width:${barW.toFixed(2)}%; height:100%; border-radius:99px; background:${barColor};"></div>` : ""}
        </div>
      </div>
    `;
  }).join("");

  // Bottom mini cards with live ranks
  const allPlayers = LAB.players;
  const computeRank = (getVal, higherBetter = true) => {
    const val = getVal(p);
    if (!Number.isFinite(val)) return "—";
    const vals = allPlayers.map(getVal).filter(v => Number.isFinite(v));
    const sorted = [...vals].sort((a, b) => higherBetter ? b - a : a - b);
    const rank = sorted.indexOf(val) + 1;
    const ordinal = n => {
      const s = ["th", "st", "nd", "rd"], v = n % 100;
      return n + (s[(v - 20) % 10] || s[v] || s[0]);
    };
    return ordinal(rank);
  };

  const gi = gamesInfo(p);
  const gamesStr = `${fmtInt(gi.active)} / ${fmtInt(gi.possible)} (${gi.pct}%)`;
  const routesStr = `${fmtInt(o.routes).replace(/\B(?=(\d{3})+(?!\d))/g, ",")} / ${fmtInt(o.breaks).replace(/\B(?=(\d{3})+(?!\d))/g, ",")}`;
  const targetsStr = ctx.targets > 0 ? `${fmtInt(ctx.targets)} (${Math.round(ctx.targetRate || 0)}%)` : "N/A";
  const catchesStr = ctx.targets > 0 ? `${fmtInt(ctx.catches)} (${Math.round(ctx.catchRate || 0)}%)` : "N/A";
  const yprStr = ctx.targets > 0 && Number.isFinite(car.ypr) ? car.ypr.toFixed(2) : "N/A";

  const bottomMiniCards = [
    { label: "GAMES", val: gamesStr, rank: computeRank(x => x.career.gamesActive), title: "Games active out of 17 regular-season games × seasons since draft year (through 2025)" },
    { label: "ROUTES / BREAKS", val: routesStr, rank: computeRank(x => x.open.routes) },
    { label: "TARGETS", val: targetsStr, rank: ctx.targets > 0 ? computeRank(x => x.open.context.targets) : "" },
    { label: "CATCHES", val: catchesStr, rank: ctx.targets > 0 ? computeRank(x => x.open.context.catches) : "" },
    { label: "YARDS / ROUTE", val: yprStr, rank: ctx.targets > 0 ? computeRank(x => x.career.ypr) : "" },
  ].map(t => `
    <div class="brushed-glass-light" style="border-radius:12px; overflow:hidden;"${t.title ? ` title="${esc(t.title)}"` : ""}>
      <div style="background:rgba(255,255,255,0.05); border-bottom:1px solid var(--hairline); padding:4px 10px; font-size:10px; font-weight:800; letter-spacing:0.07em; color:var(--text-sub); white-space:nowrap;">
        ${t.label}
      </div>
      <div style="padding:6px 10px; display:flex; justify-content:space-between; align-items:baseline; gap:6px;">
        <strong style="font-size:14.5px; font-weight:800; color:#fff; white-space:nowrap;">${t.val}</strong>
        <span style="font-size:18px; font-weight:900; color:var(--orange); line-height:1;">${t.rank}</span>
      </div>
    </div>
  `).join("");

  // Trace sparkline SVG.
  // Data traces store [downfield, lateral] in a 0–100 box. Draw the route from above with
  // downfield at the top (bottom-left → top-right), whether the play runs toward +x or −x.
  const traceSvg = (trace, color) => {
    if (!trace || !trace.pts || trace.pts.length < 2) {
      return `<svg width="100%" height="56" viewBox="0 0 110 60"><text x="55" y="33" text-anchor="middle" fill="#94a3b8" font-size="11">no trace</text></svg>`;
    }
    const pts = trace.pts;
    const edge = Math.max(1, Math.min(3, Math.floor(pts.length / 2)));
    let head = 0, tail = 0;
    for (let i = 0; i < edge; i++) { head += pts[i][0]; tail += pts[pts.length - 1 - i][0]; }
    const downfieldUp = tail >= head;
    const raw = pts.map(([down, lat]) => [lat, downfieldUp ? 100 - down : down]);
    let minU = Infinity, minV = Infinity, maxU = -Infinity, maxV = -Infinity;
    for (const [u, v] of raw) { minU = Math.min(minU, u); minV = Math.min(minV, v); maxU = Math.max(maxU, u); maxV = Math.max(maxV, v); }
    const W = 110, H = 60, padX = 12, padTop = 9, padBottom = 12;
    const sc = Math.min((W - padX * 2) / Math.max(0.001, maxU - minU), (H - padTop - padBottom) / Math.max(0.001, maxV - minV));
    const u0 = padX + (W - padX * 2 - (maxU - minU) * sc) / 2;
    const v0 = padTop + (H - padTop - padBottom - (maxV - minV) * sc) / 2;
    const xy = raw.map(([u, v]) => [u0 + (u - minU) * sc, v0 + (v - minV) * sc]);
    const d = xy.map(([x, y], i) => `${i === 0 ? "M" : "L"}${x.toFixed(1)} ${y.toFixed(1)}`).join(" ");
    const apexIdx = Math.max(0, Math.min(pts.length - 1, Math.round((trace.breakFrac ?? 0.5) * (pts.length - 1))));
    const [sx0, sy0] = xy[0];
    const [ax, ay] = xy[apexIdx];
    return `<svg width="100%" height="56" viewBox="0 0 ${W} ${H}" role="img" aria-label="Route trace; white dot marks detected break apex">
      <line x1="8" y1="14" x2="102" y2="14" stroke="rgba(255,255,255,0.06)" stroke-dasharray="2 3"/>
      <line x1="8" y1="30" x2="102" y2="30" stroke="rgba(255,255,255,0.06)" stroke-dasharray="2 3"/>
      <line x1="8" y1="50" x2="102" y2="50" stroke="rgba(255,255,255,0.14)"/>
      <path d="${d}" fill="none" stroke="${color}" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/>
      <circle cx="${sx0.toFixed(1)}" cy="${sy0.toFixed(1)}" r="2.6" fill="#94a3b8"/>
      <circle cx="${ax.toFixed(1)}" cy="${ay.toFixed(1)}" r="7" fill="${color}" opacity="0.25"/>
      <circle cx="${ax.toFixed(1)}" cy="${ay.toFixed(1)}" r="3.5" fill="#fff"/>
    </svg>`;
  };

  const routeCode = String((openTrace && openTrace.route) || "").trim().toUpperCase();
  const routeLabel = routeCode ? routeCode.charAt(0) + routeCode.slice(1).toLowerCase() : "Live";

  const honorText = car.cup ? `· ${car.honors.text}` : '';
  const draftMeta = `${p.draftYear} Draft #${draftPickText(p)}`;
  const compareControl = insideCompare ? `<label class="compare-toggle"><input class="compare-checkbox" type="checkbox" data-compare-checkbox data-player-id="${p.id}" ${state.compareIds.includes(String(p.id)) ? "checked" : ""} onclick="event.stopPropagation()"><span>Compare</span></label>` : "";
  return `<div class="player-card-content${insideCompare ? " compare-player-card brushed-glass-card" : ""}">
    <!-- Hero Header -->
    <div style="display:flex; justify-content:space-between; align-items:stretch; flex-wrap:wrap; gap:20px; padding-bottom:12px; border-bottom:1px solid var(--hairline);">
      <div style="min-width:0;">

        <div style="font-size:38px; font-weight:900; line-height:1.05; letter-spacing:-0.015em; margin:4px 0 6px;">${esc(p.name)}</div>

        <div style="font-size:14px; color:var(--text-sub); font-weight:400;" class="tabular"><span style="color:var(--orange);">${draftMeta}</span> | <span style="color:#fff;">${esc(p.college)}</span> | ${heightText(p.heightIn)} \u00b7 ${fmtInt(p.weightLb)} lbs</div>
        </div>
      <div style="display:flex; gap:12px; align-items:center;">
        ${compareControl}
        <div class="brushed-glass-light" style="width:142px; height:100px; border-radius:14px; padding:10px 16px; display:flex; flex-direction:column; justify-content:center; align-items:center; text-align:center;">
          <div style="font-size:10.5px; color:var(--text-sub); text-transform:uppercase; font-weight:600; letter-spacing:0.06em;">FIELD IDX</div>
          <div style="font-size:30px; font-weight:900; color:#fff; margin:2px 0;" class="tabular">${Number.isFinite(perf.score) ? perf.score.toFixed(1) : "N/A"}</div>
          <div class="player-card-stars stars-slate">${starsHTML(perf.stars ?? 0, "stars-slate", 5)}</div>
        </div>
        <div class="brushed-glass-light" style="width:142px; height:100px; border-radius:14px; padding:10px 16px; display:flex; flex-direction:column; justify-content:center; align-items:center; text-align:center;">
          <div style="font-size:10.5px; color:var(--text-sub); text-transform:uppercase; font-weight:600; letter-spacing:0.06em;">Career Index</div>
          <div style="font-size:30px; font-weight:900; color:#fff; margin:2px 0;" class="tabular">${car.index.toFixed(1)}</div>
          <div class="player-card-stars stars-orange">${starsHTML(car.stars, "stars-orange", 5)}</div>
        </div>
      </div>
    </div>

    <!-- Middle Analytics -->
    <div style="display:grid; grid-template-columns:0.95fr 1.35fr; gap:22px; padding:10px 0 6px;">
      <div style="display:flex; flex-direction:column; justify-content:space-between; align-items:center; text-align:center; padding-right:12px;">
        <div class="section-kicker" style="align-self:flex-start; font-weight:500;">Movement Index Comparison</div>
        <div style="display:grid; grid-template-columns:repeat(3, 1fr); width:100%; margin:10px 0 4px;" class="tabular">
          <div>
            <span style="display:block; font-size:10.5px; font-weight:700; color:var(--slate); letter-spacing:0.06em; margin-bottom:2px;">COMBINE</span>
            <strong style="font-size:25px; font-weight:900; color:#fff;">${cScore.toFixed(0)}</strong>
          </div>
          <div>
            <span style="display:block; font-size:10.5px; font-weight:700; color:var(--orange); letter-spacing:0.06em; margin-bottom:2px;">IN-GAME</span>
            <strong style="font-size:25px; font-weight:900; color:#fff;">${oScore.toFixed(0)}</strong>
          </div>
          <div>
            <span style="display:block; font-size:9.5px; font-weight:700; color:var(--text-sub); letter-spacing:0.03em; margin-bottom:3px; white-space:nowrap;">GAP</span>
            <strong style="font-size:25px; font-weight:900; color:${gapColor};">${gapTxt}</strong>
          </div>
        </div>
        <svg width="240" height="240" viewBox="0 0 240 240" style="margin:2px 0;">
          <title>Signed movement index change = score gap divided by Combine index; both indices use a shared pooled percentile reference</title>
          <circle cx="120" cy="120" r="${rOuter}" fill="none" stroke="rgba(255,255,255,0.08)" stroke-width="13"/>
          <circle cx="120" cy="120" r="${rOuter}" fill="none" stroke="#f97316" stroke-width="13" stroke-linecap="round"
            stroke-dasharray="${cOuter}" stroke-dashoffset="${offOuter}" transform="rotate(-90 120 120)"/>
          <circle cx="120" cy="120" r="${rInner}" fill="none" stroke="rgba(255,255,255,0.08)" stroke-width="13"/>
          <circle cx="120" cy="120" r="${rInner}" fill="none" stroke="#94a3b8" stroke-width="13" stroke-linecap="round"
            stroke-dasharray="${cInner}" stroke-dashoffset="${offInner}" transform="rotate(-90 120 120)"/>
          <text x="120" y="117" text-anchor="middle" fill="#fff" font-size="27" font-weight="900">${changeTxt}</text>
          <text x="120" y="137" text-anchor="middle" fill="#94a3b8" font-size="9.5" font-weight="600" letter-spacing="0.5">GAP%</text>
        </svg>
      </div>
      <div>
        <div style="margin-bottom:24px;">
          <div style="margin-bottom:8px;">
            <span class="section-kicker" style="font-weight:500;">Route Shapes · Detected Break Apex</span>
          </div>
          <div style="display:grid; grid-template-columns:repeat(3, 1fr); gap:10px; text-align:center; font-size:11px; color:var(--text-sub);">
            <div style="text-align:center;">
              ${traceSvg(slant, "var(--slate)", "Slant")}
              <div style="font-weight:600; color:#fff; margin-top:2px;">Slant <span style="color:var(--slate);">45°</span></div>
            </div>
            <div style="text-align:center;">
              ${traceSvg(dagger, "var(--slate)", "Dagger")}
              <div style="font-weight:600; color:#fff; margin-top:2px;">Dagger <span style="color:var(--slate);">90°</span></div>
            </div>
            <div style="text-align:center;">
              ${traceSvg(openTrace, "var(--orange)")}
              <div style="font-weight:600; color:var(--orange); margin-top:2px;">In-Game Live · ${esc(routeLabel)}</div>
            </div>
          </div>
        </div>
        <div>
          ${metricRows}
        </div>
      </div>
    </div>

    <div style="padding-top:8px;" class="tabular">
      <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:10px;">
        <span class="section-kicker" style="font-weight:500;">Season Volume &amp; Efficiency</span>
        <span style="font-size:11px; font-weight:600; letter-spacing:0.08em; text-transform:uppercase; color:var(--orange);">Rank Among 75 WRs</span>
      </div>
      <div style="display:grid; grid-template-columns:repeat(5, 1fr); gap:10px;">
        ${bottomMiniCards}
      </div>
    </div>
  </div>`;
};

const renderCard = p => {
  document.getElementById("scoutBody").innerHTML = buildCardHTML(p, false);
  const modalCompareSlot = document.getElementById("modalCompareSlot");
  if (modalCompareSlot) modalCompareSlot.innerHTML = `<label class="compare-toggle modal-compare-toggle"><input id="modalCompareCheckbox" class="compare-checkbox" data-compare-checkbox type="checkbox"><span>Compare</span></label>`;
  document.getElementById("scoutModal").classList.add("open");
  syncModalCompareCheckbox();
};

const openCard = id => {
  state.cardId = String(id);
  state.cardOpen = true;
  const p = BY_ID.get(String(id));
  if (!p) return;
  renderCard(p);
  syncHash();
};

const closeModal = (keepHash = true) => {
  state.cardOpen = false;
  document.getElementById("scoutModal").classList.remove("open");
  const modalCompareSlot = document.getElementById("modalCompareSlot");
  if (modalCompareSlot) modalCompareSlot.innerHTML = "";
  if (keepHash) syncHash();
};

const stepCard = dir => {
  const order = cardOrder();
  const idx = order.findIndex(x => String(x.id) === String(state.cardId));
  const next = (idx + dir + order.length) % order.length;
  openCard(order[next].id);
};

// ---------------------------------- misc ----------------------------------
const syncHash = () => {
  const h = state.cardOpen && state.cardId ? `#card/${state.cardId}` : `#${state.view}`;
  if (location.hash !== h) history.replaceState(null, "", h);
};

const applyHash = () => {
  const raw = String(location.hash || "").replace(/^#/, "");
  if (!raw) return false;
  const [view, arg] = raw.split("/");
  if (view === "card") {
    const id = arg && BY_ID.has(String(arg)) ? String(arg) : (state.cardId || (LAB.players[0] && String(LAB.players[0].id)));
    if (!id) return false;
    switchTab("grid", null);
    openCard(id);
    return true;
  }
  if (["grid", "compare", "limits", "methods"].includes(view)) {
    closeModal(false);
    switchTab(view, document.querySelector(`[data-view="${view}"]`) || null);
    return true;
  }
  return false;
};

// ---------------------------------- init ----------------------------------
document.addEventListener("DOMContentLoaded", () => {
  document.querySelectorAll(".nav-tab").forEach(btn => {
    btn.addEventListener("click", () => switchTab(btn.dataset.view, btn));
  });
  window.addEventListener("hashchange", () => { if (!applyHash()) switchTab("grid", null); });
  document.addEventListener("keydown", e => { if (e.key === "Escape" && state.cardOpen) closeModal(); });
  bindGridControls();
  document.getElementById("scoutModal").querySelector(".scout-topbar").querySelectorAll(".btn-glass")[0].addEventListener("click", closeModal);
  loadLab().catch(err => { console.error(err); document.getElementById("pillList").innerHTML = `<div style="padding:20px;color:var(--text-sub);">Failed to load data: ${err.message}</div>`; });
});
