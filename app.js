/* WR Transfer Lab — focused frontend for the 75-WR cohort (Phase 1). */
(function () {
  "use strict";

  const CLASS_COLORS = { 2023: "#173b63", 2024: "#df7a33", 2025: "#0f766e" };
  const CARD_W = 1200, CARD_H = 880;

  let LAB = null;
  let BY_ID = new Map();
  let METRICS = [];
  let patternsRendered = false;

  const state = {
    view: "grid",
    grid: { search: "", draft: "", stars: "", perfStars: "", sortKey: "career", sortDir: "desc" },
    cardId: null,
    cardOpen: false,
    compareIds: [],
    appYears: { 2023: true, 2024: true, 2025: true },
  };

  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  }
  function fmtNum(v, d = 2) { return Number.isFinite(v) ? Number(v).toFixed(d) : "—"; }
  function fmtInt(v) { return Number.isFinite(v) ? Math.round(v).toLocaleString("en-US") : "—"; }
  function signed(v, d = 1) { const n = Number(v) || 0; return (n > 0 ? "+" : "") + n.toFixed(d); }
  function pctRound(v) { return Number.isFinite(v) ? Math.round(v) : "—"; }
  function ordinal(n) { const s = ["th", "st", "nd", "rd"], v = n % 100; return n + (s[(v - 20) % 10] || s[v] || s[0]); }
  function toast(msg) { const t = $("#toast"); t.textContent = msg; t.classList.remove("hidden"); clearTimeout(toast._t); toast._t = setTimeout(() => t.classList.add("hidden"), 2200); }
  function heightText(inches) {
    if (!Number.isFinite(inches)) return "—";
    const total = Math.round(inches);
    return `${Math.floor(total / 12)}'${total % 12}"`;
  }

  // ---------------------------------- consistency helpers ----------------------------------
  // Consistency is only ranked/labeled when a WR has >= minBreaks in-game breaks;
  // smaller samples return label "Small sample" and score = null (Phase 2b).
  function consReliable(p) { return !!(p.open.consistency && p.open.consistency.reliable); }
  function consShort(p) {
    const c = p.open.consistency;
    if (!c) return "—";
    return c.reliable ? `${Math.round(c.score)} · ${c.label}` : "Small sample";
  }
  function consDetail(p) {
    const c = p.open.consistency;
    if (!c) return "—";
    return c.reliable
      ? `${Math.round(c.score)}% · ${c.label} · ±${c.sd}`
      : `Small sample · ${fmtInt(c.breaks)} breaks (not ranked)`;
  }

  // ---------------------------------- icons ----------------------------------
  function starsHTML(count, big = false, label = "career outcome") {
    return `<span class="stars ${big ? "big" : ""}" title="${count} star${count === 1 ? "" : "s"} ${esc(label)}">` +
      [1, 2, 3].map(i => `<span class="${i <= count ? "on" : "off"}">★</span>`).join("") + `</span>`;
  }
  function cupSvg(size = 16, title = "Honors cup — separate from career-success stars") {
    return `<span class="cup-ico" title="${esc(title)}"><svg width="${size}" height="${size}" viewBox="0 0 28 28" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">` +
      `<path d="M8 4h12v6a6 6 0 0 1-12 0V4z" fill="#c98a1b"/>` +
      `<path d="M8 6H4.5a3.5 3.5 0 0 0 3.5 5M20 6h3.5a3.5 3.5 0 0 1-3.5 5" fill="none" stroke="#c98a1b" stroke-width="2"/>` +
      `<rect x="12.5" y="15" width="3" height="4" fill="#c98a1b"/><rect x="8.5" y="19" width="11" height="3" rx="1.5" fill="#c98a1b"/></svg></span>`;
  }
  function cupInline(p) { return p.career.cup ? cupSvg(15, p.career.honors.text) : ""; }

  // ---------------------------------- init ----------------------------------
  async function init() {
    try {
      const res = await fetch("wr-lab.json");
      if (!res.ok) throw new Error(`API ${res.status}`);
      LAB = await res.json();
    } catch (err) {
      document.querySelector(".app-main").innerHTML = `<div class="panel"><h2>Could not load WR Transfer Lab data</h2><p>${esc(err.message)}. Run <span class="formula">npm run preprocess</span>, then restart the server.</p></div>`;
      return;
    }
    BY_ID = new Map(LAB.players.map(p => [String(p.id), p]));
    METRICS = LAB.meta.metrics;
    state.cardId = LAB.players[0] ? String(LAB.players[0].id) : null;
    state.compareIds = [];
    populateControls();
    bindEvents();
    renderHeader();
    renderGrid();
    updateCompareBadge();
    if (!applyHash()) showView("grid");
  }

  // ---------------------------------- hash routing (#grid, #card/<id>, #patterns, …) ----------------------------------
  const VALID_VIEWS = ["grid", "compare", "patterns", "methods"];
  function hashForState() {
    if (state.cardOpen && state.cardId) return `#card/${state.cardId}`;
    return `#${state.view}`;
  }
  function syncHash() {
    const h = hashForState();
    if (location.hash !== h) history.replaceState(null, "", h);
  }
  function applyHash() {
    const raw = String(location.hash || "").replace(/^#/, "");
    if (!raw) return false;
    const [view, arg] = raw.split("/");
    if (view === "card") {
      const id = arg && BY_ID.has(String(arg)) ? String(arg) : (state.cardId || (LAB.players[0] && String(LAB.players[0].id)));
      if (!id) return false;
      showView("grid", false);
      openCard(id);
      return true;
    }
    if (!VALID_VIEWS.includes(view)) return false;
    closeCard(false);
    showView(view, false);
    return true;
  }

  function populateControls() {
    const meta = LAB.meta;
    $("#cohortMeta").textContent = `${meta.cohortSize} WRs · 2023–25 classes · 0 missing card values · ${meta.coverage.openBreaksTotal.toLocaleString()} in-game breaks`;
    $("#gridCount").textContent = meta.cohortSize;

    const classSel = $("#gridClass");
    Object.keys(meta.draftSplit).sort().forEach(yr => {
      const o = document.createElement("option");
      o.value = yr; o.textContent = `${yr} class (${meta.draftSplit[yr]})`;
      classSel.appendChild(o);
    });

    const sorted = [...LAB.players].sort((a, b) => a.name.localeCompare(b.name));
    const cardSel = $("#cardPlayerSelect");
    const cmpSel = $("#compareAddSelect");
    sorted.forEach(p => {
      const o1 = document.createElement("option");
      o1.value = p.id;
      o1.textContent = `${p.name} · ${p.draftYear} · ${"★".repeat(p.career.stars)}${p.career.cup ? " 🏆" : ""}`;
      cardSel.appendChild(o1);
      const o2 = document.createElement("option");
      o2.value = p.id;
      o2.textContent = `${p.name} (${p.draftYear})`;
      cmpSel.appendChild(o2);
    });
  }

  function renderHeader() {
    document.title = "WR Transfer Lab · NFL Big Data Bowl 2027";
  }

  function bindEvents() {
    $$("#tabs .tab").forEach(btn => btn.addEventListener("click", () => showView(btn.dataset.view)));

    // Grid filters
    $("#gridSearch").addEventListener("input", e => { state.grid.search = e.target.value; renderGrid(); });
    $("#gridClass").addEventListener("change", e => { state.grid.draft = e.target.value; renderGrid(); });
    $("#gridStars").addEventListener("change", e => { state.grid.stars = e.target.value; renderGrid(); });
    const perfSel = $("#gridPerfStars");
    if (perfSel) perfSel.addEventListener("change", e => { state.grid.perfStars = e.target.value; renderGrid(); });
    $("#gridReset").addEventListener("click", () => {
      state.grid = { ...state.grid, search: "", draft: "", stars: "", perfStars: "", sortKey: "career", sortDir: "desc" };
      $("#gridSearch").value = ""; $("#gridClass").value = ""; $("#gridStars").value = "";
      if (perfSel) perfSel.value = "";
      renderGrid();
    });
    $$(".quick-sorts .chip-btn").forEach(btn => btn.addEventListener("click", () => {
      const k = btn.dataset.sort;
      state.grid.sortKey = k; state.grid.sortDir = "desc";
      renderGrid();
    }));
    $("#gridTable thead").addEventListener("click", e => {
      const th = e.target.closest("th.sortable");
      if (!th) return;
      const key = th.dataset.sort;
      if (state.grid.sortKey === key) state.grid.sortDir = state.grid.sortDir === "desc" ? "asc" : "desc";
      else { state.grid.sortKey = key; state.grid.sortDir = key === "name" || key === "draftYear" ? "asc" : "desc"; }
      renderGrid();
    });
    $("#gridBody").addEventListener("click", e => {
      if (e.target.closest("input")) return;
      const tr = e.target.closest("tr[data-id]");
      if (tr) openCard(tr.dataset.id);
    });
    $("#gridBody").addEventListener("change", e => {
      const cb = e.target.closest("input.cmp-box");
      if (!cb) return;
      const id = cb.dataset.id;
      if (cb.checked) {
        if (!state.compareIds.includes(id) && state.compareIds.length < 4) state.compareIds.push(id);
      } else {
        state.compareIds = state.compareIds.filter(x => x !== id);
      }
      renderGrid();
      updateCompareBadge();
    });

    // Card popup controls
    $("#cardPlayerSelect").addEventListener("change", e => { state.cardId = e.target.value; renderCard(); });
    $("#cardPrev").addEventListener("click", () => stepCard(-1));
    $("#cardNext").addEventListener("click", () => stepCard(1));
    $("#cardDownload").addEventListener("click", downloadCardPng);
    $("#cardCompareAdd").addEventListener("click", () => toggleCompare(state.cardId));
    $$("[data-card-close]").forEach(el => el.addEventListener("click", () => closeCard()));
    document.addEventListener("keydown", e => {
      if (e.key === "Escape" && state.cardOpen) closeCard();
    });

    // Relative Index Ratio-by-games controls
    const yearWrap = $("#appGamesYears");
    if (yearWrap) yearWrap.addEventListener("click", e => {
      const btn = e.target.closest("button[data-year]");
      if (!btn) return;
      const y = btn.dataset.year;
      if (y === "all") {
        state.appYears = { 2023: true, 2024: true, 2025: true };
      } else {
        state.appYears[y] = !state.appYears[y];
        if (!Object.values(state.appYears).some(Boolean)) {
          state.appYears[y] = true;
          toast("Keep at least one draft class visible");
        }
      }
      renderAppGamesCharts();
    });
    const jump = $("#jumpAppGames");
    if (jump) jump.addEventListener("click", () => {
      const target = $("#appGamesPanel");
      if (target) target.scrollIntoView({ behavior: "smooth", block: "start" });
    });

    // Compare controls
    $("#compareAddSelect").addEventListener("change", e => {
      const id = e.target.value;
      if (id) { addCompare(id); e.target.value = ""; }
    });
    $("#compareClear").addEventListener("click", () => { state.compareIds = []; updateCompareBadge(); renderCompare(); renderGrid(); });
    $("#comparePills").addEventListener("click", e => {
      const btn = e.target.closest("button.remove");
      if (btn) removeCompare(btn.dataset.id);
    });
    $("#compareHost").addEventListener("click", e => {
      const rm = e.target.closest("[data-remove]");
      if (rm) { removeCompare(rm.dataset.remove); return; }
      const add = e.target.closest("[data-quick-add]");
      if (add) { addCompare(add.dataset.quickAdd); return; }
      const open = e.target.closest("[data-open-player]");
      if (open) openCard(open.dataset.openPlayer);
    });
    // Pattern & methods clickable players -> card popup
    document.addEventListener("click", e => {
      const el = e.target.closest("[data-open-player]");
      if (el && !el.closest("#compareHost") && !el.closest("#cardModal")) openCard(el.dataset.openPlayer);
    });
    window.addEventListener("hashchange", () => applyHash());
  }

  function showView(view, sync = true) {
    if (state.cardOpen) closeCard(false);
    state.view = view;
    $$("#tabs .tab").forEach(b => b.classList.toggle("active", b.dataset.view === view));
    $$(".view").forEach(v => v.classList.toggle("hidden", v.id !== "view-" + view));
    if (view === "compare") renderCompare();
    if (view === "patterns") renderPatterns();
    if (view === "methods") renderMethods();
    if (sync) syncHash();
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  // ---------------------------------- grid ----------------------------------
  const SORT_GETTERS = {
    name: p => p.name.toLowerCase(),
    draftYear: p => p.draftYear,
    closed: p => p.closed.score,
    open: p => p.open.score,
    gap: p => p.relativeRankShift,
    app: p => p.relativeIndexRatio,
    breaks: p => p.open.routes ? p.open.breaks / p.open.routes : null,
    games: p => p.career.gamesActive,
    gamesSel: p => p.career.gamesSelectedPct,
    tgt: p => p.open.context.targets ? p.open.context.targetRate : null,
    catch: p => p.open.context.targets ? p.open.context.catchRate : null,
    ypr: p => p.career.ypr,
    career: p => p.career.index,
    perf: p => p.performance.score,
    perfStars: p => p.performance.stars,
  };

  function getGridPlayers() {
    const g = state.grid;
    let list = [...LAB.players];
    const q = g.search.trim().toLowerCase();
    if (q) list = list.filter(p => p.name.toLowerCase().includes(q));
    if (g.draft) list = list.filter(p => String(p.draftYear) === g.draft);
    if (g.stars) list = list.filter(p => String(p.career.stars) === g.stars);
    if (g.perfStars) list = list.filter(p => String(p.performance.stars) === g.perfStars);
    const get = SORT_GETTERS[g.sortKey] || SORT_GETTERS.career;
    const dir = g.sortDir === "asc" ? 1 : -1;
    list.sort((a, b) => {
      const va = get(a), vb = get(b);
      if (typeof va === "string") return va.localeCompare(vb) * dir || a.name.localeCompare(b.name);
      if (va == null && vb == null) return a.name.localeCompare(b.name);
      if (va == null) return 1;
      if (vb == null) return -1;
      return ((va - vb) * dir) || a.name.localeCompare(b.name);
    });
    return list;
  }

  function renderGrid() {
    const list = getGridPlayers();
    const g = state.grid;
    $$("#gridTable thead th.sortable").forEach(th => {
      const active = th.dataset.sort === g.sortKey;
      th.classList.toggle("sorted", active);
      const ind = th.querySelector(".sort-ind");
      if (ind) ind.textContent = active ? (g.sortDir === "asc" ? "▲" : "▼") : "";
    });
    $$(".quick-sorts .chip-btn").forEach(b => b.classList.toggle("active", b.dataset.sort === g.sortKey));
    $("#gridCount").textContent = list.length === LAB.players.length ? LAB.players.length : `${list.length}/${LAB.players.length}`;

    const body = $("#gridBody");
    if (!list.length) {
      body.innerHTML = `<tr><td colspan="14" class="empty-row">No WRs match these filters.</td></tr>`;
      return;
    }
    const maxCmpReached = state.compareIds.length >= 4;
    body.innerHTML = list.map(p => {
      const checked = state.compareIds.includes(String(p.id));
      const disabled = !checked && maxCmpReached;
      const stars = starsHTML(p.career.stars);
      const cup = cupInline(p);
      const team = p.career.teamStar ? `<span class="team-star-pill" title="3 stars + honors cup = Team Star">TEAM STAR</span>` : "";
      const gapCls = p.relativeRankShift >= 0 ? "gap-pos" : "gap-neg";
      const breakPct = p.open.routes ? Math.round(p.open.breaks / p.open.routes * 100) : "—";
      const tgtRate = Number.isFinite(p.open.context.targetRate) ? Math.round(p.open.context.targetRate) : "—";
      const catchDisp = p.open.context.targets === 0 ? "—" : (Number.isFinite(p.open.context.catchRate) ? Math.round(p.open.context.catchRate) + "%" : "—");
      const ypr = Number.isFinite(p.career.ypr) ? p.career.ypr.toFixed(2) : "—";
      const ratioNote = `in-game ${p.open.score.toFixed(0)} ÷ closed ${p.closed.score.toFixed(0)} index × 100 · 100% = equal numerical scores · descriptive diagnostic only`;
      return `<tr data-id="${p.id}" class="${checked ? "selected" : ""}">
        <td class="col-cmp"><input type="checkbox" class="cmp-box" data-id="${p.id}" ${checked ? "checked" : ""} ${disabled ? "disabled" : ""} title="Select for compare"></td>
        <td>
          <div class="wr-name">${esc(p.name)} ${cup} ${team}</div>
          <div class="wr-sub">${stars} <span class="rank-note">· ${p.career.classRank} of ${p.career.classSize} in ${p.draftYear} class</span></div>
        </td>
        <td class="num">${p.draftYear}<div class="rank-note">${esc(p.college)}</div></td>
        <td>
          <div class="cell-bar"><span class="val">${p.closed.score.toFixed(0)}</span><div class="bar-track"><div class="bar-fill closed" style="width:${Math.max(0, Math.min(100, p.closed.score))}%"></div></div></div>
        </td>
        <td>
          <div class="cell-bar"><span class="val">${p.open.score.toFixed(0)}</span><div class="bar-track"><div class="bar-fill open" style="width:${Math.max(0, Math.min(100, p.open.score))}%"></div></div></div>
        </td>
        <td class="num ${gapCls}">${signed(p.relativeRankShift, 1)}</td>
        <td class="num" title="${esc(ratioNote)}"><b>${p.relativeIndexRatio.toFixed(0)}%</b><div class="rank-note">${esc(ratioNote)}</div></td>
        <td class="num" title="Breaks ÷ routes">${fmtInt(p.open.routes)} / ${fmtInt(p.open.breaks)} <span class="rank-note">· ${breakPct}%</span></td>
        <td class="num" title="Games selected % = games active ÷ (17 × seasons since draft year)">${fmtInt(p.career.gamesActive)} <span class="rank-note">· ${Math.round(p.career.gamesSelectedPct)}%</span></td>
        <td class="num" title="Target rate = targets ÷ routes (target frequency per route, not catch efficiency)">${fmtInt(p.open.context.targets)} <span class="rank-note">· ${p.open.context.targets}/${p.open.routes} routes = ${tgtRate}%</span></td>
        <td class="num" title="Catch rate = catches ÷ targets">${fmtInt(p.open.context.catches)} <span class="rank-note">· ${p.open.context.targets === 0 ? "0 targets" : (p.open.context.catches + "/" + p.open.context.targets + " targets = " + catchDisp)}</span></td>
        <td class="num" title="Yards per route run (career receiving yards ÷ tracked routes)">${ypr}</td>
        <td>
          <div class="career-cell"><span class="career-index perf-index">${p.performance.score.toFixed(1)}</span><span>${starsHTML(p.performance.stars, false, "field rate")}</span></div>
          <div class="rank-note">#${p.performance.rank} of 75 · rate index</div>
        </td>
        <td>
          <div class="career-cell"><span class="career-index">${p.career.index.toFixed(1)}</span><span>${starsHTML(p.career.stars)}</span></div>
          <div class="rank-note">#${p.career.classRank} in ${p.draftYear}</div>
        </td>
      </tr>`;
    }).join("");
  }

  function updateCompareBadge() {
    $("#compareCount").textContent = state.compareIds.length;
    $("#compareHint").textContent = state.compareIds.length >= 4 ? "4 selected — max reached." : "Choose 2–4 WRs. Max 4.";
    const cardBtn = $("#cardCompareAdd");
    if (cardBtn && state.cardId) {
      const has = state.compareIds.includes(state.cardId);
      cardBtn.textContent = has ? "Remove from Compare" : "Add to Compare";
    }
  }

  // ---------------------------------- card navigation ----------------------------------
  function cardOrder() {
    const list = getGridPlayers();
    return list.length ? list : [...LAB.players].sort((a, b) => b.career.index - a.career.index);
  }
  function openCard(id) {
    if (!BY_ID.has(String(id))) return;
    state.cardId = String(id);
    state.cardOpen = true;
    $("#cardModal").classList.remove("hidden");
    document.body.classList.add("modal-open");
    renderCard();
  }
  function closeCard(sync = true) {
    if (!state.cardOpen) return;
    state.cardOpen = false;
    const modal = $("#cardModal");
    if (modal) modal.classList.add("hidden");
    document.body.classList.remove("modal-open");
    if (sync) syncHash();
  }
  function stepCard(delta) {
    const order = cardOrder();
    if (!order.length) return;
    let idx = order.findIndex(p => String(p.id) === String(state.cardId));
    if (idx < 0) idx = 0;
    idx = (idx + delta + order.length) % order.length;
    state.cardId = String(order[idx].id);
    renderCard();
  }
  function toggleCompare(id) {
    id = String(id);
    if (state.compareIds.includes(id)) state.compareIds = state.compareIds.filter(x => x !== id);
    else if (state.compareIds.length < 4) state.compareIds.push(id);
    else { toast("Compare holds up to 4 WRs"); return; }
    updateCompareBadge();
    renderGrid();
    if (state.view === "compare") renderCompare();
    toast(state.compareIds.includes(id) ? "Added to compare" : "Removed from compare");
  }

  // ---------------------------------- SVG primitives ----------------------------------
  function svgStar(cx, cy, r, fill) {
    const pts = [];
    for (let i = 0; i < 10; i++) {
      const ang = -Math.PI / 2 + i * Math.PI / 5;
      const rr = i % 2 === 0 ? r : r * 0.45;
      pts.push(`${(cx + rr * Math.cos(ang)).toFixed(1)},${(cy + rr * Math.sin(ang)).toFixed(1)}`);
    }
    return `<polygon points="${pts.join(" ")}" fill="${fill}"/>`;
  }
  function svgStarsRow(x, y, r, gap, count, filled = "#f0b23a", empty = "#d8d0bf") {
    let out = "";
    for (let i = 0; i < 3; i++) out += svgStar(x + i * (r * 2 + gap), y, r, i < count ? filled : empty);
    return out;
  }
  function svgCup(x, y, scale = 1, color = "#f0b23a") {
    return `<g transform="translate(${x},${y}) scale(${scale})">` +
      `<path d="M8 4 h12 v6 a6 6 0 0 1 -12 0 z" fill="${color}"/>` +
      `<path d="M8 6 H4.5 a3.5 3.5 0 0 0 3.5 5 M20 6 h3.5 a3.5 3.5 0 0 1 -3.5 5" fill="none" stroke="${color}" stroke-width="2"/>` +
      `<rect x="12.5" y="15" width="3" height="4" fill="${color}"/>` +
      `<rect x="8.5" y="19" width="11" height="3" rx="1.5" fill="${color}"/></g>`;
  }
  function traceSvg(trace, x, y, w, h, color) {
    if (!trace || !trace.pts || !trace.pts.length) return "";
    const pad = 7;
    const pts = trace.pts.map(([px, py]) => [x + pad + (px / 100) * (w - 2 * pad), y + pad + (py / 100) * (h - 2 * pad)]);
    const d = pts.map((pt, i) => `${i ? "L" : "M"}${pt[0].toFixed(1)},${pt[1].toFixed(1)}`).join(" ");
    const idx = Math.max(0, Math.min(pts.length - 1, Math.round((trace.breakFrac ?? 0.5) * (pts.length - 1))));
    const bp = pts[idx];
    return `<path d="${d}" fill="none" stroke="${color}" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/>` +
      `<circle cx="${pts[0][0].toFixed(1)}" cy="${pts[0][1].toFixed(1)}" r="2.6" fill="#9aa5b1"/>` +
      `<circle cx="${bp[0].toFixed(1)}" cy="${bp[1].toFixed(1)}" r="4.2" fill="#fffdf8" stroke="${color}" stroke-width="2.2"/>` +
      `<circle cx="${bp[0].toFixed(1)}" cy="${bp[1].toFixed(1)}" r="1.4" fill="${color}"/>`;
  }
  const METRIC_UNIT = { entrySpeed: "yd/s", brakingPct: "% lost", retentionPct: "%", exitAccel: "yd/s²", cutTime: "s" };
  function metricRaw(m, v) { return `${fmtNum(v, m.digits)} ${METRIC_UNIT[m.key] || ""}`.trim(); }
  function honorShort(h) {
    const parts = [];
    if (h.ap1) parts.push(`AP1 ×${h.ap1}`);
    if (h.ap2) parts.push(`AP2 ×${h.ap2}`);
    if (h.proBowl) parts.push(`PB ×${h.proBowl}`);
    return parts.join(" · ");
  }

  // ---------------------------------- Player Transfer Card (inline SVG, PNG-exportable) ----------------------------------
  function buildPlayerCardSVG(p) {
    const F = `'Segoe UI', Arial, sans-serif`;
    const c = p.closed, o = p.open, car = p.career, ctx = o.context;
    const cScore = c.score, oScore = o.score;
    const cInt = Math.round(cScore), oInt = Math.round(oScore);
    const appInt = Math.round(p.relativeIndexRatio);
    const cons = o.consistency;
    const nameFont = p.name.length > 21 ? 29 : p.name.length > 17 ? 33 : 37;
    const metaLine = `WR · ${p.draftYear} Draft · ${p.college} · ${heightText(p.heightIn)} · ${p.weightLb ? Math.round(p.weightLb) + " lb" : "—"}`;
    const shiftDir = p.relativeRankShift >= 0 ? "higher" : "lower";
    const shiftLine = `Relative Rank Shift: in-game index ${Math.abs(p.relativeRankShift).toFixed(1)} pts ${shiftDir} than closed-skill index (cohort percentiles on both sides)`;
    const honorLine = car.cup ? `Cup honors: ${honorShort(car.honors)}  ·  ${car.honors.text}` : "";
    const honorShortText = car.cup ? honorShort(car.honors) : "none";

    // traces
    const slant = c.traces.find(t => t.drill === "SLANT_ROUTE_LEFT");
    const dagger = c.traces.find(t => t.drill === "DAGGER_ROUTE_LEFT");
    const openTrace = o.trace;

    // bars
    let s = "";
    s += `<svg id="playerCardSvg" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${CARD_W} ${CARD_H}" width="${CARD_W}" height="${CARD_H}" font-family="${F}" role="img" aria-label="${esc(p.name)} Player Transfer Card">`;
    s += `<rect x="0" y="0" width="${CARD_W}" height="${CARD_H}" fill="#f2ede2"/>`;
    s += `<rect x="18" y="18" width="1164" height="844" rx="24" fill="#fffdf8" stroke="#d8cfbd" stroke-width="1.5"/>`;
    s += `<rect x="18" y="18" width="760" height="7" rx="3.5" fill="#173b63"/>`;
    s += `<rect x="778" y="18" width="404" height="7" rx="3.5" fill="#df7a33"/>`;

    // Header left
    s += `<text x="54" y="54" font-size="11" font-weight="700" letter-spacing="1.8" fill="#8a7d68">WR TRANSFER LAB  ·  NFL BIG DATA BOWL 2027  ·  PLAYER TRANSFER CARD</text>`;
    s += `<text x="54" y="104" font-size="${nameFont}" font-weight="800" fill="#10233f">${esc(p.name)}</text>`;
    s += `<text x="54" y="130" font-size="13.5" fill="#5b6472">${esc(metaLine)}</text>`;
    s += `<text x="54" y="150" font-size="11" fill="#6b7280">${esc(shiftLine)}</text>`;
    if (car.cup) s += `<text x="54" y="168" font-size="11" font-weight="600" fill="#8a5a10">${esc(honorLine)}</text>`;
    s += `<line x1="54" y1="186" x2="1146" y2="186" stroke="#e6dfd1" stroke-width="1.5"/>`;

    // Two rating panels top-right: career outcome (volume + efficiency) and field performance (rates only)
    const perf = p.performance;
    s += `<rect x="800" y="42" width="352" height="138" rx="16" fill="#10233f"/>`;
    s += `<text x="818" y="59" font-size="8.5" font-weight="700" letter-spacing="1.2" fill="#f0b23a">STUDY-DEFINED CAREER INDEX</text>`;
    s += svgStarsRow(830, 82, 8.2, 3.2, car.stars, "#f0b23a", "#33465e");
    if (car.cup) s += svgCup(940, 70, 0.78, "#f0b23a");
    if (car.teamStar) {
      s += `<rect x="1042" y="48" width="92" height="16" rx="8" fill="#f0b23a"/>`;
      s += `<text x="1088" y="59.5" text-anchor="middle" font-size="7.3" font-weight="800" letter-spacing="0.5" fill="#10233f">TEAM STAR</text>`;
    }
    s += `<text x="1134" y="89" text-anchor="end" font-size="27" font-weight="800" fill="#ffffff">${car.index.toFixed(1)}</text>`;
    s += `<text x="1134" y="101" text-anchor="end" font-size="7.8" fill="#9fb0c5">INDEX / 100 · #${car.classRank} of ${car.classSize} in ${p.draftYear}</text>`;
    s += `<line x1="818" y1="108" x2="1134" y2="108" stroke="#263b56" stroke-width="1"/>`;
    s += `<text x="818" y="123" font-size="8.5" font-weight="700" letter-spacing="1.2" fill="#f0b23a">FIELD RATE INDEX</text>`;
    s += svgStarsRow(830, 146, 8.2, 3.2, perf.stars, "#f0b23a", "#33465e");
    s += `<text x="1134" y="153" text-anchor="end" font-size="27" font-weight="800" fill="#ffffff">${perf.score.toFixed(1)}</text>`;
    s += `<text x="1134" y="123" text-anchor="end" font-size="7.8" fill="#9fb0c5">RATE INDEX / 100 · #${perf.rank} of 75</text>`;
    s += `<text x="818" y="167" font-size="7.6" fill="#9fb0c5">YPR · target rate · catch rate · EPA per target — no volume</text>`;
    s += `<text x="1134" y="167" text-anchor="end" font-size="7.6" fill="#9fb0c5">Cup = separate honors</text>`;

    // Top-left: closed vs in-game bars panel
    s += `<rect x="48" y="196" width="734" height="208" rx="16" fill="#f7f3ea" stroke="#e3dccd" stroke-width="1.2"/>`;
    s += `<text x="70" y="221" font-size="10.5" font-weight="700" letter-spacing="1.4" fill="#7b6f5c">CLOSED-SKILL vs IN-GAME INDEX</text>`;
    // row 1 closed
    s += `<text x="70" y="254" font-size="14" font-weight="800" fill="#10233f">CLOSED-SKILL (COMBINE)</text>`;
    s += `<text x="70" y="271" font-size="10.5" fill="#6b7280">Scripted SLANT + DAGGER · ${c.breaks} break${c.breaks === 1 ? "" : "s"} · cohort percentile</text>`;
    s += `<rect x="300" y="238" width="400" height="30" rx="15" fill="#e8e1d4"/>`;
    s += `<rect x="300" y="238" width="${(400 * Math.max(0, Math.min(100, cScore)) / 100).toFixed(1)}" height="30" rx="15" fill="#173b63"/>`;
    s += `<text x="714" y="262" font-size="27" font-weight="800" fill="#173b63">${cInt}</text>`;
    s += `<text x="714" y="277" font-size="8.5" font-weight="700" letter-spacing="0.8" fill="#7b8794">PERCENTILE</text>`;
    // row 2 open
    s += `<text x="70" y="312" font-size="14" font-weight="800" fill="#10233f">IN-GAME (REGULAR SEASON)</text>`;
    s += `<text x="70" y="329" font-size="10.5" fill="#6b7280">Reactive regular-season route breaks · ${fmtInt(o.breaks)} breaks / ${fmtInt(o.routes)} routes · cohort percentile</text>`;
    s += `<rect x="300" y="296" width="400" height="30" rx="15" fill="#e8e1d4"/>`;
    s += `<rect x="300" y="296" width="${(400 * Math.max(0, Math.min(100, oScore)) / 100).toFixed(1)}" height="30" rx="15" fill="#df7a33"/>`;
    s += `<text x="714" y="320" font-size="27" font-weight="800" fill="#bf5b19">${oInt}</text>`;
    s += `<text x="714" y="335" font-size="8.5" font-weight="700" letter-spacing="0.8" fill="#7b8794">PERCENTILE</text>`;
    // chips row
    s += `<rect x="70" y="346" width="214" height="46" rx="10" fill="#fffdf8" stroke="#e3dccd"/>`;
    s += `<text x="82" y="362" font-size="8.5" font-weight="700" letter-spacing="0.9" fill="#7b6f5c">RELATIVE INDEX RATIO (%)</text>`;
    s += `<text x="82" y="381" font-size="20" font-weight="800" fill="#10233f">${appInt}%</text>`;
    s += `<text x="164" y="381" font-size="8.5" fill="#6b7280">in-game ÷ closed × 100</text>`;
    s += `<rect x="294" y="346" width="164" height="46" rx="10" fill="#fffdf8" stroke="#e3dccd"/>`;
    s += `<text x="306" y="362" font-size="8.5" font-weight="700" letter-spacing="0.9" fill="#7b6f5c">RELATIVE RANK SHIFT (pts)</text>`;
    s += `<text x="306" y="381" font-size="20" font-weight="800" fill="${p.relativeRankShift >= 0 ? "#15803d" : "#b45309"}">${signed(p.relativeRankShift, 0)} pts</text>`;
    s += `<rect x="468" y="346" width="292" height="46" rx="10" fill="#fffdf8" stroke="#e3dccd"/>`;
    s += `<text x="480" y="362" font-size="8.5" font-weight="700" letter-spacing="0.9" fill="#7b6f5c">RATIO CAVEAT</text>`;
    s += `<text x="480" y="381" font-size="13" font-weight="800" fill="#10233f">100% = equal scores</text>`;
    s += `<text x="650" y="381" font-size="9.5" fill="#6b7280">descriptive diagnostic, not transfer</text>`;

    // Top-right: route shapes
    s += `<rect x="798" y="196" width="354" height="208" rx="16" fill="#f7f3ea" stroke="#e3dccd" stroke-width="1.2"/>`;
    s += `<text x="818" y="221" font-size="10.5" font-weight="700" letter-spacing="1.4" fill="#7b6f5c">ROUTE SHAPES  ·  ○ = DETECTED BREAK</text>`;
    const mapX = [812, 920, 1028], mapW = 98, mapY = 232, mapH = 96;
    mapX.forEach(mx => { s += `<rect x="${mx}" y="${mapY}" width="${mapW}" height="${mapH}" rx="9" fill="#fffdf8" stroke="#e3dccd"/>`; });
    s += traceSvg(slant, mapX[0], mapY, mapW, mapH, "#173b63");
    s += traceSvg(dagger, mapX[1], mapY, mapW, mapH, "#173b63");
    s += traceSvg(openTrace, mapX[2], mapY, mapW, mapH, "#df7a33");
    s += `<text x="${mapX[0] + mapW / 2}" y="346" text-anchor="middle" font-size="9.5" font-weight="700" fill="#173b63">SLANT · Combine</text>`;
    s += `<text x="${mapX[1] + mapW / 2}" y="346" text-anchor="middle" font-size="9.5" font-weight="700" fill="#173b63">DAGGER · Combine</text>`;
    s += `<text x="${mapX[2] + mapW / 2}" y="346" text-anchor="middle" font-size="9.5" font-weight="700" fill="#bf5b19">${esc(openTrace ? openTrace.route : "IN-GAME")} · in-game</text>`;
    s += `<text x="${mapX[0] + mapW / 2}" y="361" text-anchor="middle" font-size="9" fill="#7b8794">scripted</text>`;
    s += `<text x="${mapX[1] + mapW / 2}" y="361" text-anchor="middle" font-size="9" fill="#7b8794">scripted</text>`;
    s += `<text x="${mapX[2] + mapW / 2}" y="361" text-anchor="middle" font-size="9" fill="#7b8794">median break play</text>`;
    s += `<text x="${mapX[0] + mapW / 2}" y="381" text-anchor="middle" font-size="8.5" fill="#8a8172">${slant ? "drill attempt" : "no trace"}</text>`;
    s += `<text x="${mapX[1] + mapW / 2}" y="381" text-anchor="middle" font-size="8.5" fill="#8a8172">${dagger ? "drill attempt" : "no trace"}</text>`;
    s += `<text x="${mapX[2] + mapW / 2}" y="381" text-anchor="middle" font-size="8.5" fill="#8a8172">${openTrace && openTrace.sep != null ? `sep ${openTrace.sep} yd` : "route trace"}</text>`;

    // Middle-left: metric comparison table
    s += `<rect x="48" y="418" width="734" height="280" rx="16" fill="#f7f3ea" stroke="#e3dccd" stroke-width="1.2"/>`;
    s += `<text x="70" y="444" font-size="10.5" font-weight="700" letter-spacing="1.4" fill="#7b6f5c">SAME 5 METRICS, BOTH SIDES</text>`;
    s += `<text x="762" y="444" text-anchor="end" font-size="9" fill="#8a8172">Raw median value · oriented cohort percentile bar (0% = lowest of 75; longer = better). Raw values and percentiles are distinct.</text>`;
    s += `<text x="70" y="466" font-size="8.5" font-weight="700" letter-spacing="0.8" fill="#8a8172">METRIC</text>`;
    s += `<text x="255" y="466" font-size="8.5" font-weight="700" letter-spacing="0.8" fill="#173b63">CLOSED-SKILL · SCRIPTED</text>`;
    s += `<text x="505" y="466" font-size="8.5" font-weight="700" letter-spacing="0.8" fill="#bf5b19">IN-GAME · MEDIAN</text>`;
    METRICS.forEach((m, i) => {
      const y0 = 472 + i * 37;
      const cm = c.metrics[m.key], om = o.metrics[m.key];
      s += `<text x="70" y="${y0 + 15}" font-size="12.5" font-weight="700" fill="#2f3a49">${esc(m.label)}</text>`;
      s += `<text x="70" y="${y0 + 29}" font-size="9" fill="#8a8172">${m.higherBetter ? "higher is better" : "lower is better"}</text>`;
      // closed
      s += `<text x="255" y="${y0 + 14}" font-size="11.5" font-weight="700" fill="#173b63">${metricRaw(m, cm.raw)}</text>`;
      s += `<text x="485" y="${y0 + 14}" text-anchor="end" font-size="10" fill="#6b7280">${pctRound(cm.goodPct)}%</text>`;
      s += `<rect x="255" y="${y0 + 21}" width="230" height="10" rx="5" fill="#e8e1d4"/>`;
      s += `<rect x="255" y="${y0 + 21}" width="${(230 * Math.max(0, Math.min(100, cm.goodPct)) / 100).toFixed(1)}" height="10" rx="5" fill="#173b63"/>`;
      // open
      s += `<text x="505" y="${y0 + 14}" font-size="11.5" font-weight="700" fill="#bf5b19">${metricRaw(m, om.raw)}</text>`;
      s += `<text x="735" y="${y0 + 14}" text-anchor="end" font-size="10" fill="#6b7280">${pctRound(om.goodPct)}%</text>`;
      s += `<rect x="505" y="${y0 + 21}" width="230" height="10" rx="5" fill="#e8e1d4"/>`;
      s += `<rect x="505" y="${y0 + 21}" width="${(230 * Math.max(0, Math.min(100, om.goodPct)) / 100).toFixed(1)}" height="10" rx="5" fill="#df7a33"/>`;
    });
    s += `<text x="70" y="669" font-size="8.8" fill="#8a8172">Oriented percentiles flip "lower is better" metrics (braking load, cut time); 0% = lowest of 75 WRs.</text>`;
    s += `<text x="70" y="682" font-size="8.8" fill="#8a8172">Raw values and percentiles are separate: a raw number can look high yet rank last of 75 (e.g., 89.0% retention → 0% bar).</text>`;

    // Middle-right: career breakdown panel
    s += `<rect x="798" y="418" width="354" height="280" rx="16" fill="#f7f3ea" stroke="#e3dccd" stroke-width="1.2"/>`;
    s += `<text x="818" y="444" font-size="10.5" font-weight="700" letter-spacing="1.4" fill="#7b6f5c">CAREER OUTCOME BREAKDOWN</text>`;
    s += `<text x="818" y="460" font-size="9.5" fill="#8a8172">components ranked within ${p.draftYear} draft class (n=${car.classSize})</text>`;
    const compRows = [
      { label: "Offensive snaps · 35%", val: `${fmtInt(car.snaps)} snaps · ${pctRound(car.components.snapsPct)}%`, pct: car.components.snapsPct },
      { label: "Receiving yards · 30%", val: `${fmtInt(car.recYards)} yds · ${pctRound(car.components.recYardsPct)}%`, pct: car.components.recYardsPct },
      { label: "Yards per route · 20%", val: `${fmtNum(car.ypr, 2)} YPR · ${pctRound(car.components.yprPct)}%`, pct: car.components.yprPct },
      { label: "Games active / started · 15%", val: `${car.gamesActive}G / ${car.gamesStarted}GS · ${pctRound(car.components.gamesPct)}%`, pct: car.components.gamesPct },
    ];
    compRows.forEach((r, i) => {
      const y0 = 474 + i * 43;
      s += `<text x="818" y="${y0 + 12}" font-size="10" font-weight="700" fill="#4b5563">${r.label}</text>`;
      s += `<text x="1134" y="${y0 + 12}" text-anchor="end" font-size="9.5" fill="#173b63">${r.val}</text>`;
      s += `<rect x="818" y="${y0 + 18}" width="316" height="8" rx="4" fill="#e8e1d4"/>`;
      s += `<rect x="818" y="${y0 + 18}" width="${(316 * Math.max(0, Math.min(100, r.pct)) / 100).toFixed(1)}" height="8" rx="4" fill="#173b63"/>`;
    });
    s += `<text x="818" y="654" font-size="10" fill="#374151">Rec: ${fmtInt(car.recYards)} yds · ${fmtInt(car.targets)} tgt · ${fmtInt(car.catches)} rec · YAC ${fmtInt(car.yac)}</text>`;
    s += `<text x="818" y="671" font-size="10" fill="${car.cup ? "#8a5a10" : "#8a8172"}">Cup honors: ${esc(honorShortText)}</text>`;
    s += `<text x="818" y="687" font-size="8.6" fill="#8a8172">Outcome index = 35/30/20/15 weighted class percentiles · volume + efficiency</text>`;

    // Context chips
    const chips = [
      ["GAMES SELECTED", `${fmtInt(car.gamesActive)} / ${fmtInt(car.possibleGames)} · ${Math.round(car.gamesSelectedPct)}%`],
      ["MEDIAN SEPARATION", `${fmtNum(ctx.separation, 2)} yd`],
      ["MEDIAN CUSHION", `${fmtNum(ctx.cushion, 2)} yd`],
      ["ROUTES / BREAKS", `${fmtInt(o.routes)} / ${fmtInt(o.breaks)}`],
      ["TARGETS / CATCHES", `${fmtInt(ctx.targets)} / ${fmtInt(ctx.catches)}`],
      ["CATCH RATE", `${fmtNum(ctx.catchRate, 1)}% · ${fmtInt(ctx.catches)} / ${fmtInt(ctx.targets)} targets`],
      ["TARGET RATE", `${fmtNum(ctx.targetRate, 1)}% · ${fmtInt(ctx.targets)} / ${fmtInt(o.routes)} routes`],
      ["MAN / ZONE ROUTES", `${pctRound(ctx.manShare)}% / ${pctRound(ctx.zoneShare)}%`],
    ];
    chips.forEach(([k, v], i) => {
      const x = 54 + i * 156;
      s += `<rect x="${x}" y="712" width="148" height="52" rx="10" fill="#f7f3ea" stroke="#e3dccd"/>`;
      s += `<text x="${x + 9}" y="729" font-size="7.8" font-weight="700" letter-spacing="0.7" fill="#7b6f5c">${k}</text>`;
      s += `<text x="${x + 9}" y="749" font-size="12.3" font-weight="800" fill="#10233f">${v}</text>`;
    });

    // Footer
    s += `<line x1="54" y1="780" x2="1146" y2="780" stroke="#e6dfd1" stroke-width="1.2"/>`;
    s += `<text x="54" y="798" font-size="9.2" fill="#7b6f5c">Cohort: ${LAB.meta.cohortSize} WRs with ≥25 distinct REG tracked route plays (preseason excluded; postseason separate context, not combined) · Combine scripted SLANT_ROUTE_LEFT + DAGGER_ROUTE_LEFT vs REG in-game routes · same break detector &amp; definitions both sides.</text>`;
    s += `<text x="54" y="814" font-size="9.2" fill="#7b6f5c">Bars are 0–100 cohort percentiles · Relative Index Ratio = in-game index ÷ closed-skill index × 100 (100% = equal numerical scores; descriptive diagnostic, not transfer/applied ability) · Consistency ranked only with 30+ breaks · Games selected = games active ÷ (17 × seasons since draft).</text>`;
    s += `<text x="54" y="834" font-size="9" font-weight="600" fill="#8a7d68">Study-defined Career Index = 35/30/20/15 class percentiles (volume + efficiency) · custom index, not an official NFL outcome · Field Rate Index = equal-weight YPR / target rate / catch rate / EPA per target rates · Cup = separate honors; ★★★ + cup = TEAM STAR.</text>`;
    s += `</svg>`;
    return s;
  }

  function renderCard() {
    if (!state.cardId && LAB.players[0]) state.cardId = String(LAB.players[0].id);
    const p = BY_ID.get(String(state.cardId));
    if (!p) return;
    $("#cardPlayerSelect").value = String(p.id);
    const order = cardOrder();
    const idx = order.findIndex(x => String(x.id) === String(p.id));
    $("#cardRankNote").textContent = `Viewing ${idx >= 0 ? idx + 1 : "?"} of ${order.length} in current grid order · ${p.draftYear} class · Career Index ${p.career.stars}★ · Field Rate ${p.performance.stars}★ · selected ${Math.round(p.career.gamesSelectedPct)}%`;
    $("#cardHost").innerHTML = `<div class="card-shell">${buildPlayerCardSVG(p)}</div>`;
    if (state.cardOpen) syncHash();
    updateCompareBadge();
  }

  async function downloadCardPng() {
    const p = BY_ID.get(String(state.cardId));
    const svg = document.querySelector("#playerCardSvg");
    if (!p || !svg) return;
    try {
      const clone = svg.cloneNode(true);
      clone.setAttribute("xmlns", "http://www.w3.org/2000/svg");
      const xml = new XMLSerializer().serializeToString(clone);
      const blob = new Blob([xml], { type: "image/svg+xml;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const img = new Image();
      img.onload = () => {
        const scale = 2;
        const canvas = document.createElement("canvas");
        canvas.width = CARD_W * scale;
        canvas.height = CARD_H * scale;
        const ctx = canvas.getContext("2d");
        ctx.fillStyle = "#f2ede2";
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        URL.revokeObjectURL(url);
        canvas.toBlob(b => {
          if (!b) { toast("PNG export failed"); return; }
          const a = document.createElement("a");
          const aUrl = URL.createObjectURL(b);
          a.href = aUrl;
          a.download = `${p.name.replace(/[^a-z0-9]+/gi, "_")}_WR_Transfer_Card.png`;
          document.body.appendChild(a);
          a.click();
          a.remove();
          setTimeout(() => URL.revokeObjectURL(aUrl), 2500);
          toast(`Downloaded PNG for ${p.name}`);
        }, "image/png");
      };
      img.onerror = () => { URL.revokeObjectURL(url); toast("Could not export PNG — use a browser screenshot instead"); };
      img.src = url;
    } catch (err) {
      toast("PNG export failed: " + err.message);
    }
  }

  // ---------------------------------- compare view ----------------------------------
  function addCompare(id) {
    id = String(id);
    if (!BY_ID.has(id)) return;
    if (state.compareIds.includes(id)) { toast("Already in compare"); return; }
    if (state.compareIds.length >= 4) { toast("Compare holds up to 4 WRs"); return; }
    state.compareIds.push(id);
    updateCompareBadge();
    renderCompare();
    renderGrid();
  }
  function removeCompare(id) {
    id = String(id);
    state.compareIds = state.compareIds.filter(x => x !== id);
    updateCompareBadge();
    renderCompare();
    renderGrid();
  }

  function compactBars(p) {
    const c = p.closed.score, o = p.open.score;
    const cw = Math.max(0, Math.min(100, c)), ow = Math.max(0, Math.min(100, o));
    return `
      <div class="cmp-bigbars">
        <div class="cmp-bigbar-row">
          <div class="cmp-bigbar-label">Closed</div>
          <div class="cmp-bigbar-track"><div class="cmp-bigbar-fill closed" style="width:${cw}%"></div></div>
          <div class="cmp-bigbar-val">${c.toFixed(0)}</div>
        </div>
        <div class="cmp-bigbar-row">
          <div class="cmp-bigbar-label">In-game</div>
          <div class="cmp-bigbar-track"><div class="cmp-bigbar-fill open" style="width:${ow}%"></div></div>
          <div class="cmp-bigbar-val">${o.toFixed(0)}</div>
        </div>
      </div>
      <div class="cmp-chips">
        <div class="cmp-chip"><div class="k">Relative Index Ratio</div><div class="v">${p.relativeIndexRatio.toFixed(0)}%</div></div>
        <div class="cmp-chip"><div class="k">Relative Rank Shift</div><div class="v">${signed(p.relativeRankShift, 0)}</div></div>
        <div class="cmp-chip"><div class="k">Consistency</div><div class="v">${consShort(p)}</div></div>
      </div>`;
  }

  function compareMetricRows(p) {
    return METRICS.map(m => {
      const cm = p.closed.metrics[m.key], om = p.open.metrics[m.key];
      const cw = Math.max(0, Math.min(100, cm.goodPct)), ow = Math.max(0, Math.min(100, om.goodPct));
      const cTitle = `Closed ${metricRaw(m, cm.raw)} · ${pctRound(cm.goodPct)}% oriented percentile`;
      const oTitle = `In-game median ${metricRaw(m, om.raw)} · ${pctRound(om.goodPct)}% oriented percentile`;
      return `<div class="cmp-metric-row">
        <div class="mname">${esc(m.label)}</div>
        <div class="cmp-mini" title="${esc(cTitle)}"><span class="txt cmp-closed">${pctRound(cm.goodPct)}%</span><span class="track"><span class="fill" style="width:${cw}%;background:#173b63"></span></span></div>
        <div class="cmp-mini" title="${esc(oTitle)}"><span class="txt cmp-open">${pctRound(om.goodPct)}%</span><span class="track"><span class="fill" style="width:${ow}%;background:#df7a33"></span></span></div>
      </div>`;
    }).join("");
  }

  function renderCompare() {
    const ids = state.compareIds.filter(id => BY_ID.has(String(id)));
    state.compareIds = ids;
    const pills = $("#comparePills");
    pills.innerHTML = ids.map(id => {
      const p = BY_ID.get(String(id));
      return `<span class="cmp-pill">${esc(p.name)} ${p.career.cup ? "🏆" : ""} <button type="button" class="remove" data-id="${p.id}" title="Remove">×</button></span>`;
    }).join("");

    const host = $("#compareHost");
    if (!ids.length) {
      const suggestions = [];
      for (const p of LAB.players.slice(0, 3)) if (!suggestions.some(x => x.id === p.id)) suggestions.push(p);
      for (const p of LAB.players.filter(x => x.career.cup)) {
        if (suggestions.length >= 4) break;
        if (!suggestions.some(x => x.id === p.id)) suggestions.push(p);
      }
      host.innerHTML = `<div class="compare-empty">
        <b>Select 2–4 WRs to compare.</b><br>Use the dropdown above, tick “Compare” boxes in the WR Grid, or start with one of these:
        <div class="quick-add-row">${suggestions.map(p => `<button type="button" class="btn-ghost" data-quick-add="${p.id}">${esc(p.name)} · ${p.draftYear} · ${p.career.stars}★${p.career.cup ? " 🏆" : ""}</button>`).join("")}</div>
      </div>`;
      return;
    }
    if (ids.length === 1) {
      const p = BY_ID.get(ids[0]);
      host.innerHTML = `<div class="compare-empty"><b>${esc(p.name)} selected.</b> Add at least one more WR to compare.</div>`;
      return;
    }
    const players = ids.map(id => BY_ID.get(String(id)));
    const cards = players.map(p => {
      const stars = starsHTML(p.career.stars, true);
      const perfStars = starsHTML(p.performance.stars, true, "field rate");
      const cup = cupInline(p);
      const team = p.career.teamStar ? `<span class="team-star-pill" title="3 stars + cup = Team Star">TEAM STAR</span>` : "";
      return `<div class="cmp-card" data-open-player="${p.id}">
        <button type="button" class="cmp-remove-btn" data-remove="${p.id}" title="Remove from compare">×</button>
        <div class="cmp-card-head">
          <div>
            <div class="cmp-card-name">${esc(p.name)} ${cup}</div>
            <div class="cmp-card-meta">${p.draftYear} · ${esc(p.college)} · ${p.career.gamesActive}G · ${Math.round(p.career.gamesSelectedPct)}% selected</div>
            <div class="cmp-card-meta">${fmtInt(p.open.routes)} routes / ${fmtInt(p.open.breaks)} breaks</div>
            <div style="margin-top:4px">${stars} ${team}</div>
          </div>
          <div class="cmp-card-career">
            <div class="lbl">Study-defined Career Index</div>
            <div class="idx">${p.career.index.toFixed(1)}</div>
            <div class="rank-note">#${p.career.classRank} of ${p.career.classSize} · ${p.career.stars}★</div>
            <div class="lbl" style="margin-top:6px">Field Rate Index</div>
            <div class="idx perf-idx">${p.performance.score.toFixed(1)}</div>
            <div class="rank-note">#${p.performance.rank} of 75 · ${p.performance.stars}★</div>
          </div>
        </div>
        ${compactBars(p)}
        <div class="cmp-metrics">${compareMetricRows(p)}</div>
      </div>`;
    }).join("");

    const metricRows = METRICS.map(m => {
      const cells = players.map(p => {
        const cm = p.closed.metrics[m.key], om = p.open.metrics[m.key];
        return `<td><span class="cmp-closed">${metricRaw(m, cm.raw)} · ${pctRound(cm.goodPct)}%</span> <span class="cmp-arrow">→</span> <span class="cmp-open">${metricRaw(m, om.raw)} · ${pctRound(om.goodPct)}%</span></td>`;
      }).join("");
      return `<tr><td class="metric-label">${esc(m.label)}</td>${cells}</tr>`;
    }).join("");

    const table = `<div class="panel" style="margin-bottom:0;overflow:auto">
      <h2>Side-by-side detail</h2>
      <p class="panel-sub"><span class="cmp-closed"><b>Blue = closed-skill Combine</b></span> · <span class="cmp-open"><b>orange = in-game median</b></span>. For each metric: raw median · oriented percentile (%), so higher percentile is always better even when lower raw is better. <b>Relative Index Ratio (%) = in-game index ÷ closed-skill index × 100; 100% means the two scores are numerically equal — a descriptive diagnostic only, not transfer or applied ability. Relative Rank Shift (pts) = in-game index − closed-skill index; each side is a cohort percentile.</b></p>
      <table class="cmp-table">
        <thead><tr><th>Metric</th>${players.map(p => `<th>${esc(p.name)}</th>`).join("")}</tr></thead>
        <tbody>
          <tr><td class="metric-label">Study-defined Career Index / cup</td>${players.map(p => `<td>${starsHTML(p.career.stars)} ${p.career.cup ? cupSvg(15, p.career.honors.text) + " " + esc(p.career.honors.text) : "—"}</td>`).join("")}</tr>
          <tr><td class="metric-label">Closed-skill index</td>${players.map(p => `<td><div class="cmp-cell-bar"><span class="cmp-val cmp-closed">${p.closed.score.toFixed(0)}</span><div class="cmp-track"><div class="cmp-fill closed" style="width:${Math.max(0, Math.min(100, p.closed.score))}%"></div></div></div></td>`).join("")}</tr>
          <tr><td class="metric-label">In-game execution index</td>${players.map(p => `<td><div class="cmp-cell-bar"><span class="cmp-val cmp-open">${p.open.score.toFixed(0)}</span><div class="cmp-track"><div class="cmp-fill open" style="width:${Math.max(0, Math.min(100, p.open.score))}%"></div></div></div></td>`).join("")}</tr>
          <tr><td class="metric-label">Relative Index Ratio / Relative Rank Shift</td>${players.map(p => `<td><b>${p.relativeIndexRatio.toFixed(1)}%</b> · ${signed(p.relativeRankShift, 1)} pts <span class="rank-note">in-game ÷ closed × 100; 100% = equal scores</span></td>`).join("")}</tr>
          <tr><td class="metric-label">Consistency</td>${players.map(p => `<td>${consDetail(p)}</td>`).join("")}</tr>
          <tr><td class="metric-label">Best / low in-game %</td>${players.map(p => `<td>${p.open.bestPct.toFixed(0)} / ${p.open.lowPct.toFixed(0)}</td>`).join("")}</tr>
          <tr><td class="metric-label">Study-defined Career Index</td>${players.map(p => `<td><b>${p.career.index.toFixed(1)}</b> · ${p.career.stars}★ <span class="rank-note">#${p.career.classRank} of ${p.career.classSize} in ${p.draftYear}</span></td>`).join("")}</tr>
          <tr><td class="metric-label">Field Rate Index</td>${players.map(p => `<td><b class="perf-index-text">${p.performance.score.toFixed(1)}</b> · ${p.performance.stars}★ <span class="rank-note">#${p.performance.rank} of 75 · rate-only</span></td>`).join("")}</tr>
          <tr><td class="metric-label">Games selected %</td>${players.map(p => `<td><b>${p.career.gamesActive} / ${p.career.possibleGames} · ${p.career.gamesSelectedPct.toFixed(1)}%</b> <span class="rank-note">17 games × ${p.career.seasonsObserved} season${p.career.seasonsObserved === 1 ? "" : "s"}</span></td>`).join("")}</tr>
          ${metricRows}
          <tr><td class="metric-label">Career snaps / games</td>${players.map(p => `<td>${fmtInt(p.career.snaps)} / ${p.career.gamesActive}G ${p.career.gamesStarted}GS</td>`).join("")}</tr>
          <tr><td class="metric-label">Receiving / YPR</td>${players.map(p => `<td>${fmtInt(p.career.recYards)} yds · ${fmtNum(p.career.ypr, 2)} YPR</td>`).join("")}</tr>
          <tr><td class="metric-label">Routes / breaks</td>${players.map(p => `<td>${fmtInt(p.open.routes)} / ${fmtInt(p.open.breaks)}</td>`).join("")}</tr>
        </tbody>
      </table>
    </div>`;

    host.innerHTML = `<div class="compare-grid">${cards}</div>${table}`;
  }

  // ---------------------------------- pattern view ----------------------------------
  function rankArray(arr) {
    const idx = arr.map((v, i) => [v, i]).sort((a, b) => a[0] - b[0]);
    const r = new Array(arr.length);
    for (let i = 0; i < idx.length;) {
      let j = i;
      while (j + 1 < idx.length && idx[j + 1][0] === idx[i][0]) j++;
      const avg = (i + j) / 2 + 1;
      for (let k = i; k <= j; k++) r[idx[k][1]] = avg;
      i = j + 1;
    }
    return r;
  }
  function pearson(a, b) {
    const n = a.length;
    if (n < 2) return 0;
    const ma = a.reduce((x, y) => x + y, 0) / n, mb = b.reduce((x, y) => x + y, 0) / n;
    let num = 0, da = 0, db = 0;
    for (let i = 0; i < n; i++) { const x = a[i] - ma, y = b[i] - mb; num += x * y; da += x * x; db += y * y; }
    return (da === 0 || db === 0) ? 0 : num / Math.sqrt(da * db);
  }
  function spearman(a, b) { return pearson(rankArray(a), rankArray(b)); }
  function fisherCI(r, n) {
    if (n < 4 || Math.abs(r) >= 0.9999) return [r, r];
    const z = Math.atanh(r), se = 1 / Math.sqrt(n - 3);
    return [Math.tanh(z - 1.96 * se), Math.tanh(z + 1.96 * se)];
  }
  function strengthWord(r) {
    const a = Math.abs(r);
    if (a < 0.15) return "very weak";
    if (a < 0.3) return "weak";
    if (a < 0.5) return "modest";
    if (a < 0.7) return "moderate";
    return "strong";
  }
  const CORR_DEFS = [
    { key: "closed", label: "Closed-skill Combine index", short: "Closed-skill index", get: p => p.closed.score },
    { key: "open", label: "In-game execution index (median)", short: "In-game index", get: p => p.open.score },
    { key: "relativeIndexRatio", label: "Relative Index Ratio (in-game ÷ closed × 100)", short: "Relative Index Ratio", get: p => p.relativeIndexRatio, xMax: 260, xStep: 50 },
    { key: "cons", label: "Consistency percentile (30+ breaks)", short: "Consistency", get: p => consReliable(p) ? p.open.consistency.score : null },
    { key: "best", label: "Best in-game break percentile", short: "Best in-game break", get: p => p.open.bestPct },
    { key: "low", label: "Low in-game break percentile", short: "Low in-game break", get: p => p.open.lowPct },
  ];

  function computeCorrelations() {
    return CORR_DEFS.map(def => {
      const pts = LAB.players.filter(p => Number.isFinite(def.get(p)));
      const n = pts.length;
      const x = pts.map(def.get);
      const y = pts.map(p => p.career.index);
      const rho = spearman(x, y);
      const ci = fisherCI(rho, n);
      return { ...def, rho, ci, n };
    });
  }

  function scatterCard(def, corr) {
    const W = 420, H = 300, ml = 46, mr = 16, mt = 18, mb = 42;
    const pw = W - ml - mr, ph = H - mt - mb;
    const xMax = def.xMax || 100;
    const xStep = def.xStep || (xMax > 100 ? 50 : xMax > 20 ? 25 : 5);
    const pts = LAB.players
      .map(p => ({ p, x: def.get(p), y: p.career.index }))
      .filter(q => Number.isFinite(q.x) && Number.isFinite(q.y));
    const xS = v => ml + (Math.max(0, Math.min(xMax, v)) / xMax) * pw;
    const yS = v => mt + (1 - Math.max(0, Math.min(100, v)) / 100) * ph;
    // linear fit
    const xs = pts.map(q => q.x), ys = pts.map(q => q.y);
    const mx = xs.reduce((a, b) => a + b, 0) / xs.length, my = ys.reduce((a, b) => a + b, 0) / ys.length;
    let num = 0, den = 0;
    for (let i = 0; i < xs.length; i++) { num += (xs[i] - mx) * (ys[i] - my); den += (xs[i] - mx) * (xs[i] - mx); }
    const slope = den ? num / den : 0, intercept = my - slope * mx;
    const clipId = `clip-${def.key}`;
    let s = `<svg viewBox="0 0 ${W} ${H}" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="${esc(def.title)}">`;
    s += `<defs><clipPath id="${clipId}"><rect x="${ml}" y="${mt}" width="${pw}" height="${ph}"/></clipPath></defs>`;
    s += `<rect x="${ml}" y="${mt}" width="${pw}" height="${ph}" fill="#fffdf8" stroke="#e3dccd"/>`;
    for (let t = 0; t <= 100; t += 25) {
      const y = yS(t);
      s += `<line x1="${ml}" y1="${y.toFixed(1)}" x2="${ml + pw}" y2="${y.toFixed(1)}" stroke="#eee8da"/>`;
      s += `<text x="${ml - 7}" y="${(y + 3).toFixed(1)}" text-anchor="end" font-size="9" fill="#8a8172">${t}</text>`;
    }
    for (let t = 0; t <= xMax; t += xStep) {
      const x = xS(t);
      s += `<line x1="${x.toFixed(1)}" y1="${mt}" x2="${x.toFixed(1)}" y2="${mt + ph}" stroke="#eee8da"/>`;
      s += `<text x="${x.toFixed(1)}" y="${mt + ph + 15}" text-anchor="middle" font-size="9" fill="#8a8172">${t}</text>`;
    }
    const lx1 = 0, lx2 = xMax;
    const ly1 = intercept + slope * lx1, ly2 = intercept + slope * lx2;
    s += `<g clip-path="url(#${clipId})"><line x1="${xS(lx1).toFixed(1)}" y1="${yS(ly1).toFixed(1)}" x2="${xS(lx2).toFixed(1)}" y2="${yS(ly2).toFixed(1)}" stroke="#7b8794" stroke-width="1.6" stroke-dasharray="5 4"/></g>`;
    // points
    const col = (def.key === "closed") ? "#173b63" : (def.key === "ypr") ? "#0f766e" : "#6b7280";
    for (const q of pts) {
      const cupRing = q.p.career.cup ? `<circle cx="${xS(q.x).toFixed(1)}" cy="${yS(q.y).toFixed(1)}" r="5.6" fill="none" stroke="#c98a1b" stroke-width="1.8"/>` : "";
      s += `<g><title>${esc(q.p.name)} · ${esc(q.p.draftYear)} · x ${q.x.toFixed(2)} · y ${q.y.toFixed(1)}</title>${cupRing}<circle cx="${xS(q.x).toFixed(1)}" cy="${yS(q.y).toFixed(1)}" r="3.2" fill="${col}" fill-opacity="0.82" stroke="#fffdf8" stroke-width="1"/></g>`;
    }
    // point labels: honors + top career + one extreme, with simple collision avoidance
    const labelIds = new Set();
    LAB.players.filter(p => p.career.cup).forEach(p => labelIds.add(String(p.id)));
    [...LAB.players].sort((a, b) => b.career.index - a.career.index).slice(0, 2).forEach(p => labelIds.add(String(p.id)));
    [...pts].sort((a, b) => Math.abs(b.x - mx) - Math.abs(a.x - mx)).slice(0, 1).forEach(q => labelIds.add(String(q.p.id)));
    const labelCandidates = pts
      .filter(q => labelIds.has(String(q.p.id)))
      .sort((a, b) => (Number(!!b.p.career.cup) - Number(!!a.p.career.cup)) || (b.p.career.index - a.p.career.index));
    const placedLabels = [];
    const overlaps = r => placedLabels.some(o => !(r.x2 < o.x1 || r.x1 > o.x2 || r.y2 < o.y1 || r.y1 > o.y2));
    for (const q of labelCandidates) {
      const cx = xS(q.x), cy = yS(q.y);
      const anchor = q.x > xMax * 0.68 ? "end" : "start";
      const dx = anchor === "end" ? -7 : 7;
      const surname = q.p.name.split(" ").slice(-1)[0];
      const lw = surname.length * 4.9 + 5;
      const tx = cx + dx;
      const box = { x1: anchor === "end" ? tx - lw : tx, x2: anchor === "end" ? tx : tx + lw, y1: cy - 15, y2: cy - 4 };
      if (overlaps(box)) continue;
      placedLabels.push(box);
      s += `<text x="${tx.toFixed(1)}" y="${(cy - 6).toFixed(1)}" text-anchor="${anchor}" font-size="8.3" font-weight="600" fill="#374151" paint-order="stroke" stroke="#fffdf8" stroke-width="2.6" stroke-linejoin="round">${esc(surname)}</text>`;
    }
    s += `<text x="${ml + pw / 2}" y="${H - 7}" text-anchor="middle" font-size="9.5" font-weight="600" fill="#6b7280">${esc(def.xLabel)}</text>`;
    s += `<text x="12" y="${(mt + ph / 2).toFixed(1)}" transform="rotate(-90 12 ${(mt + ph / 2).toFixed(1)})" text-anchor="middle" font-size="8.8" font-weight="600" fill="#6b7280">Study-defined Career Index (0–100)</text>`;
    s += `</svg>`;
    return s;
  }

  function colorDotLegend(extra = "") {
    const years = [[2023, "#173b63", "Navy"], [2024, "#df7a33", "Orange"], [2025, "#0f766e", "Teal"]]
      .map(([y, c, nm]) => `<span class="dl-item"><span class="dl-dot" style="background:${c}"></span>${nm} = ${y}</span>`).join("");
    return `<div class="dot-legend" role="note" aria-label="Scatter chart legend">
      ${years}
      <span class="dl-item"><span class="dl-ring"></span>Gold ring = honors cup</span>
      <span class="dl-item"><span class="dl-line"></span>Dashed line = linear fit</span>
      ${extra ? `<span class="dl-note">${extra}</span>` : ""}
    </div>`;
  }

  function buildScatterGrid(corrs) {
    const byKey = new Map(corrs.map(c => [c.key, c]));
    const defs = [
      { key: "closed", title: "Closed-skill Combine index → Study-defined Career Index", xLabel: "Closed-skill Combine index (percentile)", get: p => p.closed.score, xMax: 100, xStep: 25 },
      { key: "open", title: "In-game execution index → Study-defined Career Index", xLabel: "In-game execution index (percentile)", get: p => p.open.score, xMax: 100, xStep: 25 },
      { key: "best", title: "Best in-game break → Study-defined Career Index", xLabel: "Best in-game break percentile (high break within a WR)", get: p => p.open.bestPct, xMax: 100, xStep: 25 },
      { key: "cons", title: "Consistency → Study-defined Career Index", xLabel: "Consistency percentile (30+ breaks; higher = more repeatable)", get: p => consReliable(p) ? p.open.consistency.score : null, xMax: 100, xStep: 25 },
    ];
    return defs.map(def => {
      const corr = byKey.get(def.key);
      const sub = `Spearman ρ = ${signed(corr.rho, 2)} · approx 95% CI ${corr.ci[0].toFixed(2)} to ${corr.ci[1].toFixed(2)} · N=${corr.n}`;
      return `<div class="scatter-card"><h3>${esc(def.title)}</h3><div class="sub">${sub}</div>${scatterCard(def, corr)}<div class="note">Each dot = one WR.</div></div>`;
    }).join("");
  }

  function quadrantSvg() {
    const W = 760, H = 500, ml = 54, mr = 16, mt = 18, mb = 48;
    const pw = W - ml - mr, ph = H - mt - mb;
    const xS = v => ml + (v / 100) * pw;
    const yS = v => mt + (1 - v / 100) * ph;
    let s = `<svg viewBox="0 0 ${W} ${H}" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="Closed-skill vs in-game execution quadrant chart">`;
    s += `<rect x="${ml}" y="${mt}" width="${pw}" height="${ph}" fill="#fffdf8" stroke="#e3dccd"/>`;
    for (let t = 0; t <= 100; t += 25) {
      const y = yS(t), x = xS(t);
      s += `<line x1="${ml}" y1="${y.toFixed(1)}" x2="${ml + pw}" y2="${y.toFixed(1)}" stroke="#eee8da"/>`;
      s += `<line x1="${x.toFixed(1)}" y1="${mt}" x2="${x.toFixed(1)}" y2="${mt + ph}" stroke="#eee8da"/>`;
      s += `<text x="${ml - 8}" y="${(y + 3).toFixed(1)}" text-anchor="end" font-size="9.5" fill="#8a8172">${t}</text>`;
      s += `<text x="${x.toFixed(1)}" y="${mt + ph + 16}" text-anchor="middle" font-size="9.5" fill="#8a8172">${t}</text>`;
    }
    // diagonal
    s += `<line x1="${xS(0)}" y1="${yS(0)}" x2="${xS(100)}" y2="${yS(100)}" stroke="#9aa5b1" stroke-width="1.5" stroke-dasharray="6 5"/>`;
    // quadrant labels
    s += `<text x="${ml + 12}" y="${mt + 24}" font-size="11" font-weight="800" letter-spacing="1" fill="#0f766e">IN-GAME ABOVE CLOSED-SKILL</text>`;
    s += `<text x="${ml + pw - 12}" y="${mt + 24}" text-anchor="end" font-size="11" font-weight="800" letter-spacing="1" fill="#173b63">ALIGNED HIGH</text>`;
    s += `<text x="${ml + 12}" y="${mt + ph - 12}" font-size="11" font-weight="800" letter-spacing="1" fill="#9a8f7c">ALIGNED LOW</text>`;
    s += `<text x="${ml + pw - 12}" y="${mt + ph - 12}" text-anchor="end" font-size="11" font-weight="800" letter-spacing="1" fill="#bf5b19">CLOSED-SKILL ABOVE IN-GAME</text>`;
    // points
    const labelIds = new Set();
    LAB.players.filter(p => p.career.cup).forEach(p => labelIds.add(String(p.id)));
    [...LAB.players].sort((a, b) => Math.abs(b.relativeRankShift) - Math.abs(a.relativeRankShift)).slice(0, 5).forEach(p => labelIds.add(String(p.id)));
    for (const p of LAB.players) {
      const cx = xS(p.closed.score), cy = yS(p.open.score);
      const r = 3.2 + (p.career.index / 100) * 5.4;
      const col = CLASS_COLORS[p.draftYear] || "#555";
      const title = `${p.name} · ${p.draftYear} · Closed ${p.closed.score.toFixed(0)} · In-game ${p.open.score.toFixed(0)} · Relative Rank Shift ${signed(p.relativeRankShift, 0)} pts · Career Index ${p.career.index.toFixed(1)} (${p.career.stars}★${p.career.cup ? " + cup" : ""})`;
      s += `<g><title>${esc(title)}</title>`;
      if (p.career.cup) s += `<circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="${(r + 2.8).toFixed(1)}" fill="none" stroke="#c98a1b" stroke-width="2"/>`;
      s += `<circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="${r.toFixed(1)}" fill="${col}" fill-opacity="0.8" stroke="#fffdf8" stroke-width="1.2"/>`;
      s += `</g>`;
    }
    for (const p of LAB.players) {
      if (!labelIds.has(String(p.id))) continue;
      const cx = xS(p.closed.score), cy = yS(p.open.score);
      const anchor = p.closed.score > 68 ? "end" : "start";
      const dx = anchor === "end" ? -9 : 9;
      const surname = p.name.split(" ").slice(-1)[0];
      s += `<text x="${(cx + dx).toFixed(1)}" y="${(cy - 7).toFixed(1)}" text-anchor="${anchor}" font-size="9.2" font-weight="700" fill="#374151" paint-order="stroke" stroke="#fffdf8" stroke-width="2.8" stroke-linejoin="round">${esc(surname)}</text>`;
    }
    s += `<text x="${ml + pw / 2}" y="${H - 9}" text-anchor="middle" font-size="10.5" font-weight="600" fill="#5b6472">Closed-skill Combine index (percentile)</text>`;
    s += `<text x="14" y="${mt + ph / 2}" font-size="10.5" font-weight="600" fill="#5b6472" transform="rotate(-90 14 ${mt + ph / 2})" text-anchor="middle">In-game execution index (percentile)</text>`;
    s += `</svg>`;
    return s;
  }

  // ---------------------------------- What Translates signal definitions ----------------------------------
  // Spearman ρ vs Study-defined Career Index, computed from the loaded data. Grouped per Section 1 of the brief.
  const SIGNAL_DEFS = [
    { g: "clear", label: "Targets", get: p => p.open.context.targets, dir: "receiving targets (REG season)" },
    { g: "clear", label: "Target rate (targets ÷ routes)", get: p => p.open.context.targetRate, dir: "target frequency per route" },
    { g: "clear", label: "Yards per route", get: p => p.career.ypr, dir: "receiving yards ÷ tracked routes" },
    { g: "some", label: "EPA per target", get: p => p.career.epaPerTarget, dir: "expected points added per target" },
    { g: "some", label: "NGS final score", get: p => p.combineScores.final, dir: "NGS final combined score" },
    { g: "some", label: "NGS college production", get: p => p.combineScores.collegeProduction, dir: "NGS college production score" },
    { g: "some", label: "YAC per catch", get: p => p.career.catches > 0 ? p.career.yac / p.career.catches : null, dir: "yards after catch ÷ catches" },
    { g: "some", label: "Catch rate (%)", get: p => p.open.context.catchRate, dir: "catches ÷ targets" },
    { g: "none", label: "NGS athleticism score", get: p => p.combineScores.athleticism, dir: "NGS athleticism score" },
    { g: "none", label: "Closed-skill Combine index", get: p => p.closed.score, dir: "scripted break index (0–100 percentile)" },
    { g: "none", label: "Best in-game break percentile", get: p => p.open.bestPct, dir: "best break composite (0–100)" },
    { g: "none", label: "Low in-game break percentile", get: p => p.open.lowPct, dir: "low break composite (0–100)" },
    { g: "none", label: "Consistency (30+ breaks)", get: p => consReliable(p) ? p.open.consistency.score : null, dir: "break-to-break consistency; N = WRs with 30+ breaks" },
    { g: "none", label: "Separation at pass forward", get: p => p.open.context.separation, dir: "separation at pass forward (yd)" },
    { g: "none", label: "In-game execution index", get: p => p.open.score, dir: "in-game break index (0–100 percentile)" },
    { g: "none", label: "Cushion", get: p => p.open.context.cushion, dir: "cushion at snap (yd)" },
  ];

  function computeSignalCorrelations() {
    return SIGNAL_DEFS.map(def => {
      const pts = LAB.players.filter(p => Number.isFinite(def.get(p)));
      const n = pts.length;
      const x = pts.map(def.get);
      const y = pts.map(p => p.career.index);
      const rho = n >= 2 ? spearman(x, y) : 0;
      const ci = fisherCI(rho, n);
      return { ...def, rho, ci, n };
    });
  }

  function signalGroupTag(r) {
    const a = Math.abs(r);
    if (a >= 0.5) return "Strong";
    if (a >= 0.3) return "Moderate";
    return "Weak or none";
  }
  function signalGroupColor(g) { return g === "clear" ? "#173b63" : g === "some" ? "#df7a33" : "#b8ae9c"; }

  function miniBarHtml(value, cls) {
    const w = Math.max(0, Math.min(100, Number(value) || 0));
    const v = Number.isFinite(value) ? Number(value).toFixed(0) : "—";
    return `<span class="val">${v}</span><div class="bar-track sm"><div class="bar-fill ${cls}" style="width:${w}%"></div></div>`;
  }

  function medianOf(arr) {
    const a = [...arr].sort((x, y) => x - y);
    const m = a.length >> 1;
    return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2;
  }

  // Relative Index Ratio presented as its own descriptive diagnostic: in-game index ÷ closed-skill index × 100.
  // 100% means the two composite scores are numerically equal — not transfer or applied ability.
  function renderRatioCallout() {
    const host = $("#appRateCallout");
    if (!host) return;
    const players = LAB.players.filter(p => Number.isFinite(p.relativeIndexRatio));
    const vals = players.map(p => p.relativeIndexRatio);
    const mean = vals.reduce((s, v) => s + v, 0) / vals.length;
    const median = medianOf(vals);
    const above = vals.filter(v => v >= 100).length;
    const sorted = [...players].sort((a, b) => b.relativeIndexRatio - a.relativeIndexRatio);
    const top = sorted.slice(0, 5);
    const low = sorted.slice(-5).reverse();
    const row = p => `<div class="ov-row" data-open-player="${p.id}" title="Open ${esc(p.name)}'s Player Card">
      <span class="ov-nm">${esc(p.name)}</span>
      <span class="ov-scores">closed ${p.closed.score.toFixed(0)} · in-game ${p.open.score.toFixed(0)}</span>
      <b class="ov-val">${p.relativeIndexRatio.toFixed(0)}%</b>
    </div>`;
    const list = (title, arr, cls) => `<div class="ov-list ${cls}">
      <div class="ov-list-head"><span>${esc(title)}</span><span>closed → in-game index</span></div>
      ${arr.map(row).join("")}
    </div>`;
    const rhoTargets = spearman(vals, players.map(p => p.open.context.targets));
    const totalClosed = players.reduce((a, p) => a + p.closed.breaks, 0);
    const totalOpen = players.reduce((a, p) => a + p.open.breaks, 0);
    host.innerHTML = `
      <div class="ov-tiles">
        <div class="ov-tile"><div class="k">Median Relative Index Ratio</div><div class="v">${median.toFixed(1)}%</div><div class="s">mean ${mean.toFixed(1)}% · range ${Math.min(...vals).toFixed(0)}–${Math.max(...vals).toFixed(0)}%</div></div>
        <div class="ov-tile"><div class="k">At or above 100%</div><div class="v">${above} / ${vals.length}</div><div class="s">in-game index ≥ closed-skill index (equal numerical scores)</div></div>
        <div class="ov-tile"><div class="k">Highest ratio</div><div class="v">${top[0].relativeIndexRatio.toFixed(0)}%</div><div class="s">${esc(top[0].name)} · closed ${top[0].closed.score.toFixed(0)} → in-game ${top[0].open.score.toFixed(0)}</div></div>
        <div class="ov-tile"><div class="k">Lowest ratio</div><div class="v">${low[0].relativeIndexRatio.toFixed(0)}%</div><div class="s">${esc(low[0].name)} · closed ${low[0].closed.score.toFixed(0)} → in-game ${low[0].open.score.toFixed(0)}</div></div>
      </div>
      <div class="ov-lists">
        ${list("Highest ratios — in-game index above closed-skill index", top, "high")}
        ${list("Lowest ratios — in-game index below closed-skill index", low, "low")}
      </div>
      <div class="ov-kicker"><b>Definition & caveat.</b> Relative Index Ratio = in-game index ÷ closed-skill index × 100. Both sides are cohort-relative composite scores (0–100 percentiles). 100% means the two scores are numerically equal — it does not mean physical ability was fully applied in games. The ratio is sensitive to a low Combine index and can become large; it does not measure physical improvement, ability transfer, or why a player performs as they do. Treat it as a descriptive diagnostic only. Evidence volume differs greatly by side: ${totalClosed} Combine breaks total (1–3 per player) vs ${totalOpen} in-game breaks total across the cohort — a few scripted breaks provide far less evidence than the in-game break counts. ρ(ratio, targets) = ${signed(rhoTargets, 2)} (association only). <span class="internal-tag">Descriptive diagnostic only</span></div>`;
  }

  // Relative Index Ratio by career games active (REG season). Draft-year colors + toggles,
  // game-volume bands, and a single 100% reference line. Band counts and draft-class mix are
  // derived from the loaded data; nothing is hard-coded.
  function renderAppGamesCharts() {
    const scatterHost = $("#appGamesScatter");
    const noteHost = $("#appGamesNote");
    const yearHost = $("#appGamesYears");
    if (!scatterHost) return;
    const allPlayers = LAB.players.filter(p => Number.isFinite(p.relativeIndexRatio) && Number.isFinite(p.career.gamesActive));
    const years = [2023, 2024, 2025];
    const activeYears = years.filter(y => state.appYears[y]);
    const players = allPlayers.filter(p => state.appYears[p.draftYear]);
    const mean = arr => arr.reduce((s, v) => s + v, 0) / Math.max(1, arr.length);

    if (yearHost) {
      const allOn = activeYears.length === years.length;
      const countY = y => allPlayers.filter(p => p.draftYear === y).length;
      yearHost.innerHTML = `<button type="button" class="year-toggle ${allOn ? "active" : ""}" data-year="all" aria-pressed="${allOn}">All years · n=${allPlayers.length}</button>` +
        years.map(y => {
          const on = !!state.appYears[y];
          const col = CLASS_COLORS[y];
          const band = allPlayers.filter(p => p.draftYear === y && p.career.gamesActive > 40).length;
          return `<button type="button" class="year-toggle ${on ? "active" : ""}" data-year="${y}" aria-pressed="${on}" style="--yt-c:${col}">
            <span class="dl-dot" style="background:${col}"></span>${y} class · n=${countY(y)} ${band > 0 ? `<span style="font-size:10px">· ${band} &gt;40G</span>` : ''}${on ? "" : ' <span class="yt-off">(hidden)</span>'}
          </button>`;
        }).join("");
    }
    if (!players.length) {
      scatterHost.innerHTML = "";
      if (noteHost) noteHost.textContent = "No draft classes selected.";
      return;
    }

    const yMax = Math.max(250, Math.ceil(Math.max(...players.map(p => p.relativeIndexRatio)) / 50) * 50);
    const W = 940, H = 370, ml = 56, mr = 190, mt = 38, mb = 50;
    const pw = W - ml - mr, ph = H - mt - mb;
    const xMax = 52;
    const xS = g => ml + (Math.max(0, Math.min(xMax, g)) / xMax) * pw;
    const yS = v => mt + (1 - Math.max(0, Math.min(yMax, v)) / yMax) * ph;
    const bandDefs = [
      { label: "<20 games", bg: "#e8f3f1", color: "#0f766e", test: g => g < 20, x1: 0, x2: 20 },
      { label: "20–40 games", bg: "#f1ecdf", color: "#7b7264", test: g => g >= 20 && g <= 40, x1: 20, x2: 40 },
      { label: ">40 games", bg: "#fbf1e7", color: "#a85519", test: g => g > 40, x1: 40, x2: xMax },
    ];
    const jitterX = p => {
      const key = `${p.id}-${p.name}`;
      let h = 2166136261;
      for (let i = 0; i < key.length; i++) { h ^= key.charCodeAt(i); h = Math.imul(h, 16777619); }
      return ((((h >>> 0) % 1000) / 1000) - 0.5) * 2.4;
    };
    const px = p => xS(p.career.gamesActive + jitterX(p));
    const py = p => yS(p.relativeIndexRatio);

    let s = `<svg viewBox="0 0 ${W} ${H}" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="Relative Index Ratio by career games active with a 100 percent reference line, colored by draft year">`;
    // band shading + labels (band counts and class mix derived from data)
    for (const b of bandDefs) {
      const bx = xS(b.x1), bw = xS(b.x2) - bx;
      const pts = players.filter(p => b.test(p.career.gamesActive));
      const byYear = {};
      for (const p of pts) byYear[p.draftYear] = (byYear[p.draftYear] || 0) + 1;
      const mix = Object.entries(byYear).map(([y, n]) => `${y}: ${n}`).join(", ");
      s += `<rect x="${bx.toFixed(1)}" y="${mt}" width="${bw.toFixed(1)}" height="${ph}" fill="${b.bg}"/>`;
      s += `<text x="${(bx + bw / 2).toFixed(1)}" y="${mt - 10}" text-anchor="middle" font-size="10" font-weight="800" fill="${b.color}">${esc(b.label)} · n=${pts.length} (${mix || "none"})</text>`;
    }
    const y100 = yS(100);
    // y grid
    for (let t = 0; t <= yMax; t += 50) {
      const y = yS(t);
      s += `<line x1="${ml}" y1="${y.toFixed(1)}" x2="${ml + pw}" y2="${y.toFixed(1)}" stroke="#dcd5c7" stroke-dasharray="${t === 0 ? "" : "3 4"}"/>`;
      s += `<text x="${ml - 8}" y="${(y + 3).toFixed(1)}" text-anchor="end" font-size="9.5" fill="#8a8172">${t}%</text>`;
    }
    for (let t = 0; t <= 50; t += 10) {
      const x = xS(t);
      s += `<line x1="${x.toFixed(1)}" y1="${mt}" x2="${x.toFixed(1)}" y2="${mt + ph}" stroke="#e4ddcf" opacity="0.8"/>`;
      s += `<text x="${x.toFixed(1)}" y="${mt + ph + 17}" text-anchor="middle" font-size="9.5" fill="#8a8172">${t}</text>`;
    }
    // band separators
    s += `<line x1="${xS(20).toFixed(1)}" y1="${mt}" x2="${xS(20).toFixed(1)}" y2="${mt + ph}" stroke="#8a8172" stroke-width="1.4" stroke-dasharray="5 4"/>`;
    s += `<line x1="${xS(40).toFixed(1)}" y1="${mt}" x2="${xS(40).toFixed(1)}" y2="${mt + ph}" stroke="#8a8172" stroke-width="1.4" stroke-dasharray="5 4"/>`;
    // single reference line: 100% = equal numerical index scores (no 80% line, no normal range)
    s += `<line x1="${ml}" y1="${y100.toFixed(1)}" x2="${ml + pw}" y2="${y100.toFixed(1)}" stroke="#173b63" stroke-width="2"/>`;
    // points
    for (const p of players) {
      const cx = px(p), cy = py(p);
      const col = CLASS_COLORS[p.draftYear] || "#555";
      const title = `${p.name} · ${p.draftYear} · ${p.career.gamesActive}G (${p.career.gamesSelectedPct.toFixed(0)}% selected) · Relative Index Ratio ${p.relativeIndexRatio.toFixed(1)}%`;
      s += `<g><title>${esc(title)}</title>`;
      if (p.career.cup) s += `<circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="6.4" fill="none" stroke="#c98a1b" stroke-width="1.6"/>`;
      s += `<circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="4" fill="${col}" fill-opacity="0.84" stroke="#fffdf8" stroke-width="1"/>`;
      s += `</g>`;
    }
    // label the highest and lowest ratio points
    const extremes = [];
    if (players.length) {
      const hi = players.reduce((a, b) => b.relativeIndexRatio > a.relativeIndexRatio ? b : a);
      const lo = players.reduce((a, b) => b.relativeIndexRatio < a.relativeIndexRatio ? b : a);
      extremes.push(hi, lo);
    }
    const placed = [];
    const overlaps = r => placed.some(o => !(r.x2 < o.x1 || r.x1 > o.x2 || r.y2 < o.y1 || r.y1 > o.y2));
    for (const p of extremes) {
      const cx = px(p), cy = py(p);
      const surname = p.name.split(" ").slice(-1)[0];
      const lw = surname.length * 4.9 + 6;
      let placedOne = false;
      for (const [dx, dy, anchor] of [[8, -6, "start"], [-8, -6, "end"], [8, 13, "start"], [-8, 13, "end"]]) {
        const tx = cx + dx;
        const box = { x1: anchor === "end" ? tx - lw : tx, x2: anchor === "end" ? tx : tx + lw, y1: cy + dy - 9, y2: cy + dy + 3 };
        if (box.x1 < ml + 2 || box.x2 > ml + pw - 2 || box.y1 < mt + 2 || box.y2 > mt + ph - 2) continue;
        if (overlaps(box)) continue;
        placed.push(box);
        s += `<text x="${tx.toFixed(1)}" y="${(cy + dy).toFixed(1)}" text-anchor="${anchor}" font-size="8.8" font-weight="700" fill="#374151" paint-order="stroke" stroke="#fffdf8" stroke-width="2.8" stroke-linejoin="round">${esc(surname)}</text>`;
        placedOne = true;
        break;
      }
    }
    // reference-line label in the right margin
    const lx = ml + pw + 9;
    s += `<text x="${lx}" y="${(y100 + 3).toFixed(1)}" font-size="9.6" font-weight="800" fill="#173b63">100% · equal numerical index scores</text>`;
    // axes
    s += `<text x="${ml + pw / 2}" y="${H - 8}" text-anchor="middle" font-size="10.5" font-weight="600" fill="#5b6472">Career games active (regular season)</text>`;
    s += `<text x="16" y="${(mt + ph / 2).toFixed(1)}" font-size="10.5" font-weight="600" fill="#5b6472" transform="rotate(-90 16 ${(mt + ph / 2).toFixed(1)})" text-anchor="middle">Relative Index Ratio (%) · in-game ÷ closed × 100</text>`;
    s += `<line x1="${ml}" y1="${mt}" x2="${ml}" y2="${mt + ph}" stroke="#b8ae9c"/>`;
    s += `<line x1="${ml}" y1="${mt + ph}" x2="${ml + pw}" y2="${mt + ph}" stroke="#b8ae9c"/>`;
    s += `</svg>`;
    scatterHost.innerHTML = `<div class="appgames-svg">${s}</div>`;

    // Dynamic note: band counts + class mix + approximate Fisher-z correlations
    const bStats = bandDefs.map(b => {
      const pts = players.filter(p => b.test(p.career.gamesActive));
      const byYear = {};
      for (const p of pts) byYear[p.draftYear] = (byYear[p.draftYear] || 0) + 1;
      return { label: b.label, n: pts.length, above100: pts.filter(p => p.relativeIndexRatio > 100).length, mean: mean(pts.map(p => p.relativeIndexRatio)), byYear };
    });
    const gtBand = bStats[2];
    const over40All = allPlayers.filter(p => p.career.gamesActive > 40);
    const over40ByYear = {};
    for (const p of over40All) over40ByYear[p.draftYear] = (over40ByYear[p.draftYear] || 0) + 1;
    const over40Mix = Object.entries(over40ByYear).map(([y, n]) => `${y}: ${n}`).join(", ");
    const over40All2023 = over40All.length > 0 && Object.keys(over40ByYear).length === 1 && over40ByYear[2023];
    const rhoGamesVis = spearman(players.map(p => p.relativeIndexRatio), players.map(p => p.career.gamesActive));
    const rhoGamesAll = spearman(allPlayers.map(p => p.relativeIndexRatio), allPlayers.map(p => p.career.gamesActive));
    const yearLabel = activeYears.length === years.length ? "all classes" : `${activeYears.join(", ")} only`;
    const bandLine = b => `${esc(b.label)} n=${b.n} (${Object.entries(b.byYear).map(([y, n]) => `${y}:${n}`).join(",")}) · ${b.above100} above 100%`;
    if (noteHost) noteHost.innerHTML = `
      <span><b>Showing ${esc(yearLabel)}</b> (${players.length} of ${allPlayers.length} WRs). Bands: ${bStats.map(bandLine).join(" · ")}.</span>
      <span>${over40All.length} WRs have &gt;40 games (${over40Mix}); ${over40All2023 ? "all from the 2023 class" : "mixed classes"}. Band membership is confounded with draft year and time observed.</span>
      <span>Spearman ρ(ratio, games active) visible = ${rhoGamesVis.toFixed(2)}, full cohort = ${rhoGamesAll.toFixed(2)} — these are sample statistics; the Fisher-z 95% CI is approximate. These describe observed rank associations in this sample; a sample size alone does not prove a pattern is present or absent.</span>
      <span>Dots are jittered horizontally ±1.2 games to reduce overlap; hover for exact values. Gold ring = honors cup. The 100% line means the two index scores are numerically equal; there is no 80% line or "normal range" for this ratio.</span>`;
  }

  function renderPatterns() {
    const corrs = computeSignalCorrelations();
    const n = LAB.players.length;
    const cupPlayers = LAB.players.filter(p => p.career.cup);
    const clearGroup = corrs.filter(c => c.g === "clear");
    const someGroup = corrs.filter(c => c.g === "some");
    const noneGroup = corrs.filter(c => c.g === "none");

    const groupTitle = { clear: "Largest observed association", some: "Smaller observed association", none: "Weak association in this sample" };
    const groupIntro = { clear: "│ρ│ ≥ 0.50 · descriptive strength band, not proof", some: "0.30–0.49 · descriptive strength band", none: "< 0.30 · weak association in this sample" };

    const renderGroup = (arr, key) => {
      const color = signalGroupColor(key);
      return `<div class="signal-group ${key}"><div class="signal-group-head"><span class="signal-group-title">${esc(groupTitle[key])}</span><span class="signal-group-count">${esc(groupIntro[key])} · ${arr.length} associations</span></div><div class="signal-rows">${arr.map(c => {
        const tag = signalGroupTag(c.rho);
        const w = Math.round(Math.abs(c.rho) * 100);
        const ciStr = `CI ${c.ci[0].toFixed(2)}…${c.ci[1].toFixed(2)} · N=${c.n}`;
        const label = c.label;
        return `<div class="signal-row" title="${esc(c.label)} · ${esc(ciStr)}">
          <div class="signal-main"><div class="signal-label">${esc(label)}</div><div class="signal-dir">${esc(c.dir)}</div></div>
          <div class="signal-bar-wrap"><div class="signal-bar" style="width:${w}%;background:${color}" title="${esc(c.label)} · ${esc(ciStr)}"></div></div>
          <div class="signal-tag" title="${esc(ciStr)}">${esc(tag)}</div>
          <div class="signal-r">ρ = ${signed(c.rho, 2)}</div>
        </div>`;
      }).join("")}</div></div>`;
    };

    // A. Short finding
    const clearNames = clearGroup.map(c => c.label).join(", ");
    const noneNames = noneGroup.map(c => c.label).join(", ");
    const ratioVals = LAB.players.map(p => p.relativeIndexRatio).filter(Number.isFinite);
    const ratioMedian = ratioVals.length ? [...ratioVals].sort((a, b) => a - b)[Math.floor(ratioVals.length / 2)] : 0;
    const ratioAt100 = ratioVals.filter(v => v >= 100).length;
    $("#verdictBanner").innerHTML = `
      <div class="verdict-body">
        <div class="verdict-line"><b>Short finding:</b> In this ${LAB.players.length}-WR cohort, the movement indices show weak association with the Study-defined Career Index. ${esc(noneNames)} are essentially flat. The relative index ratio varies (median ${ratioMedian.toFixed(1)}%; ${ratioAt100} of ${LAB.players.length} at or above 100%) but does not explain why players differ.</div>
        <div class="verdict-line"><b>Largest observed association (opportunity & production):</b> ${esc(clearNames)} — these line up with the Study-defined Career Index in this cohort. Read as "who gets the ball and what they do with it associates with the index", not a crystal ball: several of these ingredients also feed the index itself.</div>
        <div class="verdict-caveat"><b>Caveat:</b> the Study-defined Career Index contains snaps, receiving yards, yards per route, and games active/started, so correlations involving those ingredients are partly built into the outcome and are not independent validation. Spearman's ρ measures association between rankings, not causation. Available data do not explain why players' careers diverge — injury, health, decision-making, adaptation, coaching, role, opportunity, and personal circumstances are absent and treated as missing data, not proven explanations.</div>
      </div>`;

    // B. Associations with career index
    $("#signalGroups").innerHTML = renderGroup(clearGroup, "clear") + renderGroup(someGroup, "some") + renderGroup(noneGroup, "none");
    renderRatioCallout();
    renderAppGamesCharts();

    // C. Advanced statistics (collapsed) — full statistics and detail panels
    const advCorrs = computeCorrelations();
    const advRows = advCorrs.map(c => {
      const isRatio = c.key === "relativeIndexRatio";
      const tag = isRatio ? "Descriptive diagnostic" : signalGroupTag(c.rho);
      return `<tr><td>${esc(c.label)}${isRatio ? ' <span class="internal-tag">Descriptive diagnostic only</span>' : ""}</td><td class="num">${signed(c.rho, 2)}</td><td class="num">${c.ci[0].toFixed(2)} … ${c.ci[1].toFixed(2)}</td><td class="num">${c.n}</td><td>${esc(tag)}</td></tr>`;
    }).join("");
    const draftPts = LAB.players.filter(p => Number.isFinite(p.draftRound));
    const draftRho = spearman(draftPts.map(p => p.draftRound), draftPts.map(p => p.career.index));
    const draftCi = fisherCI(draftRho, draftPts.length);
    const draftRow = `<tr><td>Draft round (earlier pick = better) <span class="internal-tag">SELECTION</span></td><td class="num">${signed(draftRho, 2)}</td><td class="num">${draftCi[0].toFixed(2)} … ${draftCi[1].toFixed(2)}</td><td class="num">${draftPts.length}</td><td>Selection</td></tr>`;

    // D. Two pictures: YPR scatter vs closed Combine scatter (moved to Advanced)
    const yprDef = { key: "ypr", title: "Yards per route → Study-defined Career Index", xLabel: "Yards per route", get: p => p.career.ypr, xMax: 3.5, xStep: 0.5 };
    const closedDef = { key: "closed", title: "Closed-skill Combine index → Study-defined Career Index", xLabel: "Closed-skill Combine index", get: p => p.closed.score, xMax: 100, xStep: 25 };
    const yprCorr = corrs.find(c => c.label === "Yards per route");
    const closedCorr = corrs.find(c => c.label === "Closed-skill Combine index");
    const yprNote = yprCorr ? `Spearman ρ = ${signed(yprCorr.rho, 2)} · approx 95% CI ${yprCorr.ci[0].toFixed(2)} to ${yprCorr.ci[1].toFixed(2)} · N=${yprCorr.n}` : "";
    const closedNote = closedCorr ? `Spearman ρ = ${signed(closedCorr.rho, 2)} · approx 95% CI ${closedCorr.ci[0].toFixed(2)} to ${closedCorr.ci[1].toFixed(2)} · N=${closedCorr.n}` : "";
    const twoScatterHtml = `<div class="scatter-pair"><div class="scatter-card"><h3>${esc(yprDef.title)}</h3><div class="sub">${esc(yprNote)} · association, not causation</div>${scatterCard(yprDef, yprCorr)}</div><div class="scatter-card"><h3>${esc(closedDef.title)}</h3><div class="sub">${esc(closedNote)} · association, not causation</div>${scatterCard(closedDef, closedCorr)}</div></div>${colorDotLegend("Each dot is one WR. Same outcome axis; ρ describes the observed rank association in this sample, not a causal effect.")}`;

    // E. Top third vs bottom third — values computed from the current data (moved to Advanced)
    const avgIdx = arr => arr.reduce((s, p) => s + p.career.index, 0) / Math.max(1, arr.length);
    const THIRDS_SPECS = [
      { label: "Yards per route", get: p => p.career.ypr },
      { label: "Target rate (targets ÷ routes)", get: p => p.open.context.targetRate },
      { label: "EPA per target", get: p => p.career.epaPerTarget },
      { label: "NGS final score", get: p => p.combineScores.final },
      { label: "Closed-skill Combine index", get: p => p.closed.score },
      { label: "Separation at pass forward", get: p => p.open.context.separation },
      { label: "In-game execution index", get: p => p.open.score },
      { label: "Consistency (30+ breaks)", get: p => consReliable(p) ? p.open.consistency.score : null },
    ];
    const thirdsFor = (get) => {
      const pts = LAB.players.filter(p => Number.isFinite(get(p)));
      if (pts.length < 3) return null;
      const s = [...pts].sort((a, b) => get(b) - get(a));
      const k = Math.floor(s.length / 3);
      const top = s.slice(0, k), bot = s.slice(-k);
      const topAvg = avgIdx(top), botAvg = avgIdx(bot);
      return { label: null, best: topAvg, worst: botAvg, gap: topAvg - botAvg };
    };
    const thirdsRows = THIRDS_SPECS.map(spec => {
      const r = thirdsFor(spec.get);
      return r ? { ...r, label: spec.label } : null;
    }).filter(Boolean);
    thirdsRows.sort((a, b) => b.gap - a.gap);
    const ratioSorted = [...LAB.players].sort((a, b) => b.relativeIndexRatio - a.relativeIndexRatio);
    const ratioK = Math.floor(ratioSorted.length / 3);
    const ratioRow = {
      label: "Relative Index Ratio (context — not a career-outcome signal)",
      best: avgIdx(ratioSorted.slice(0, ratioK)),
      worst: avgIdx(ratioSorted.slice(-ratioK)),
      gap: avgIdx(ratioSorted.slice(0, ratioK)) - avgIdx(ratioSorted.slice(-ratioK)),
    };
    const thirdsRow = (t, cls = "") => {
      const gapCls = t.gap >= 0 ? "gap-pos" : "gap-neg";
      const gapSign = t.gap >= 0 ? "+" : "";
      return `<div class="thirds-row ${cls}">
        <div class="thirds-label">${esc(t.label)}${t.tag || ""}</div>
        <div class="thirds-plots">
          <div class="thirds-line">
            <span class="thirds-role">Top third</span>
            <div class="thirds-track"><div class="thirds-bar best" style="width:${Math.max(0, Math.min(100, t.best))}%"></div></div>
            <span class="thirds-val best-v">${t.best.toFixed(1)}</span>
          </div>
          <div class="thirds-line">
            <span class="thirds-role">Bottom third</span>
            <div class="thirds-track"><div class="thirds-bar worst" style="width:${Math.max(0, Math.min(100, t.worst))}%"></div></div>
            <span class="thirds-val worst-v">${t.worst.toFixed(1)}</span>
          </div>
        </div>
        <div class="thirds-gap-wrap">
          <div class="thirds-gap-k">Top − bottom (pts)</div>
          <div class="thirds-gap ${gapCls}">${gapSign}${t.gap.toFixed(1)}</div>
        </div>
      </div>`;
    };
    const thirdsHtml = `<div class="panel"><h3 style="margin-top:0">Top third vs bottom third by association</h3>
      <p class="panel-sub">Each row splits the cohort into thirds by one association and shows each group's average Study-defined Career Index (0–100), computed from the current data. The top − bottom difference is descriptive only; several production ingredients also feed the Career Index itself, so strong rows read as "who gets the ball succeeds", not independent validation.</p>
      <div class="thirds-head"><span>Association</span><span>Average Study-defined Career Index (0–100) · <b class="th-top">top third</b> first, <b class="th-bot">bottom third</b> second · thirds formed on each association</span><span>Top − bottom (pts)</span></div>
      <div class="thirds-list">${thirdsRows.map(t => thirdsRow(t)).join("") + thirdsRow(ratioRow, "context")}</div></div>`;

    // F. Honors cup case studies (moved to Advanced)
    const honorsHtml = `<div class="panel"><h3 style="margin-top:0">Honors cup case studies — separate from the star rating</h3>
      <p class="panel-sub">Only 4 of ${LAB.players.length} WRs carry a cup. Cup marks honors/team context and is never folded into either the Study-defined Career Index or Field Rate Index stars. <b>★★★ + cup = TEAM STAR.</b></p>
      <div class="honors-grid">${cupPlayers.map(p => {
        const team = p.career.teamStar ? `<span class="team-star-pill">TEAM STAR</span>` : "";
        const cw = Math.max(0, Math.min(100, p.closed.score));
        const ow = Math.max(0, Math.min(100, p.open.score));
        return `<div class="honor-card" data-open-player="${p.id}">
          <div class="top">
            <div><div class="nm">${esc(p.name)} ${cupSvg(17, p.career.honors.text)}</div><div class="rank-note">${p.draftYear} class · #${p.career.classRank} of ${p.career.classSize}</div></div>
            <div style="text-align:right">${starsHTML(p.career.stars)}<br>${team}</div>
          </div>
          <div class="honor-text">Cup honors: ${esc(p.career.honors.text)}</div>
          <div class="honor-bars">
            <div class="honor-bar-row"><span class="hblabel">Closed</span><div class="hbtrack"><div class="hbfill closed" style="width:${cw}%"></div></div><span class="hbval">${p.closed.score.toFixed(0)}</span></div>
            <div class="honor-bar-row"><span class="hblabel">In-game</span><div class="hbtrack"><div class="hbfill open" style="width:${ow}%"></div></div><span class="hbval">${p.open.score.toFixed(0)}</span></div>
          </div>
          <div class="stats" style="grid-template-columns:repeat(5,1fr)">
            <div class="st"><div class="k">Study-defined Career Index</div><div class="v">${p.career.index.toFixed(0)}</div></div>
            <div class="st"><div class="k">Closed-skill index</div><div class="v">${p.closed.score.toFixed(0)}</div></div>
            <div class="st"><div class="k">In-game index</div><div class="v">${p.open.score.toFixed(0)}</div></div>
            <div class="st"><div class="k">Relative Index Ratio</div><div class="v">${p.relativeIndexRatio.toFixed(0)}%</div></div>
            <div class="st"><div class="k">Consist.</div><div class="v">${consReliable(p) ? p.open.consistency.score.toFixed(0) : "—"}</div></div>
          </div>
        </div>`;
      }).join("")}</div></div>`;

    // G. Top 10 (moved to Advanced)
    const top10 = [...LAB.players].sort((a, b) => b.career.index - a.career.index).slice(0, 10);
    const top10Html = `<div class="panel"><h3 style="margin-top:0">Top 10 by Study-defined Career Index</h3>
      <div style="overflow:auto"><table class="data-table"><thead><tr>
        <th>#</th><th>WR</th><th>Class</th><th>Stars / Cup</th><th>Closed-Skill Index</th><th>In-Game Index</th><th>Targets</th><th>Target rate (tgt ÷ routes)</th><th>YPR</th><th>Study-defined Career Index</th>
        </tr></thead><tbody>${top10.map((p, i) => {
        const cw = Math.max(0, Math.min(100, p.closed.score));
        const ow = Math.max(0, Math.min(100, p.open.score));
        const targets = fmtInt(p.open.context.targets);
        const routes = fmtInt(p.open.routes);
        const tgtRate = Number.isFinite(p.open.context.targetRate) ? Math.round(p.open.context.targetRate) + "%" : "—";
        const ypr = Number.isFinite(p.career.ypr) ? p.career.ypr.toFixed(2) : "—";
        return `<tr data-open-player="${p.id}">
          <td>${i + 1}</td>
          <td><b>${esc(p.name)}</b> ${p.career.teamStar ? '<span class="team-star-pill">TEAM STAR</span>' : ""}</td>
          <td>${p.draftYear}</td>
          <td>${starsHTML(p.career.stars)} ${cupInline(p)}</td>
          <td><div class="cell-bar t10-bar"><span class="val">${p.closed.score.toFixed(0)}</span><div class="bar-track" style="width:72px"><div class="bar-fill closed" style="width:${cw}%"></div></div></div></td>
          <td><div class="cell-bar t10-bar"><span class="val">${p.open.score.toFixed(0)}</span><div class="bar-track" style="width:72px"><div class="bar-fill open" style="width:${ow}%"></div></div></div></td>
          <td class="num">${targets} <span class="rank-note">· ${targets}/${routes} routes</span></td>
          <td class="num">${tgtRate}</td>
          <td class="num">${ypr}</td>
          <td><b>${p.career.index.toFixed(1)}</b></td>
        </tr>`;
      }).join("")}</tbody></table></div></div>`;

    // H. Advanced block
    const highCap = [...LAB.players].sort((a, b) => (b.closed.score - b.open.score) - (a.closed.score - a.open.score)).slice(0, 5);
    const gameOver = [...LAB.players].sort((a, b) => (b.open.score - b.closed.score) - (a.open.score - a.closed.score)).slice(0, 5);
    const nameList = arr => arr.map(p => `<span data-open-player="${p.id}">${esc(p.name)}</span>`).join(" · ");
    $("#advancedHost").innerHTML = `
      <div class="panel" style="margin-bottom:10px">
        <h3 style="margin-top:0">Full association table</h3>
        <p class="panel-sub">Spearman ρ vs Study-defined Career Index, with approximate 95% Fisher-z CI and N. ρ describes an observed rank association in this sample, not causation.</p>
        <table class="data-table">
          <thead><tr><th>Association</th><th>ρ</th><th>95% CI</th><th>N</th><th>Strength</th></tr></thead>
          <tbody>${advRows}${draftRow}</tbody>
        </table>
        <p class="panel-sub" style="margin-top:8px;"><b>Draft round is selection context only:</b> earlier picks succeed more partly because NFL teams draft prospects they already project to be valuable — pre-draft information, not a skill-transfer finding. It is removed from the main association grouping, verdict and advanced tables.</p>
        <div class="panel-sub" style="margin-top:8px;"><b>Combine measurements with incomplete coverage (advanced only, descriptive context):</b> ${LAB.meta.combineCorrs.map(c => `${esc(c.label)} ρ ${signed(c.rho, 2)} (approx CI ${c.ci[0].toFixed(2)} to ${c.ci[1].toFixed(2)}) · n=${c.n}`).join(" · ")}. Several measurements are missing for many WRs, so these are not comparable to the full-coverage route-break associations.</div>
        <p class="panel-sub"><b>Reading ρ:</b> Spearman rank correlation runs from −1 to +1; it measures whether two rankings move together, not causation. Strength bands (descriptive, not proof): largest observed association │ρ│ ≥ 0.50, smaller observed association 0.30–0.49, weak association in this sample &lt; 0.30. The Relative Index Ratio is a descriptive diagnostic (in-game index ÷ closed-skill index × 100; 100% = equal numerical scores), not a career-outcome signal or evidence of transfer.</p>
      </div>
      ${twoScatterHtml}
      <div class="panel"><h3 style="margin-top:0">Four-scatter grid (advanced)</h3>${colorDotLegend("Each dot = one WR.")}<div class="scatter-grid" id="scatterGridAdvanced">${buildScatterGrid(advCorrs)}</div></div>
      <div class="panel"><h3 style="margin-top:0">Capability vs application — quadrant (advanced)</h3>
        ${colorDotLegend("Bubble size = Study-defined Career Index; diagonal = equal index scores.")}
        <div class="quadrant-layout" style="margin-top:8px"><div id="quadrantChartAdvanced" class="quadrant-chart">${quadrantSvg()}</div><div id="quadrantLegendAdvanced" class="quadrant-side"></div></div>
      </div>
      ${thirdsHtml}
      ${honorsHtml}
      ${top10Html}`;
    patternsRendered = true;
  }

  // ---------------------------------- methods view ----------------------------------
  function renderMethods() {
    const m = LAB.meta, cov = m.coverage, d = m.detector;
    const splitText = Object.entries(m.draftSplit).sort(([a], [b]) => a.localeCompare(b)).map(([year, count]) => year + ': ' + count).join(' · ');
    const weights = m.careerWeights;
    const careerWeights = [weights.snapsPct, weights.recYardsPct, weights.yprPct, weights.gamesPct].map(v => Math.round(v * 100)).join('/');
    const metricDefs = [
      ['Entry speed', 'Speed entering the turn'],
      ['Braking load', 'Percent of entry speed lost'],
      ['Speed retention', 'Exit speed ÷ entry speed'],
      ['Exit acceleration', 'Speed recovery after the trough'],
      ['Cut time', 'Turn onset to heading stabilization'],
    ];
    const metricList = metricDefs.map(([name, definition]) => '<li><b>' + name + ':</b> ' + definition + '</li>').join('');
    const rateDefs = [
      ['Yards per route', 'receiving yards ÷ routes'],
      ['Target rate', 'targets ÷ routes'],
      ['Catch rate', 'catches ÷ targets'],
      ['EPA per target', 'EPA ÷ targets'],
    ];
    const rateList = rateDefs.map(([name, definition]) => '<li>' + name + ' (' + definition + ')</li>').join('');
    const sourceNames = ['combine_tracking.csv', 'game_tracking_2023/2024/2025.csv', 'player_play.csv', 'player_career_successes.csv', 'games.csv'];
    const sourceText = sourceNames.map(name => '<span class="formula">' + esc(name) + '</span>').join(' · ');

    $('#methodsHost').innerHTML = [
      '<div class="method-grid methods-compact">',
      '<section class="method-card">',
      '<h3>Sample</h3>',
      '<p><b>' + m.cohortSize + ' WRs</b> from ' + esc(splitText) + ' draft classes. Each has Combine tracking for SLANT_ROUTE_LEFT and DAGGER_ROUTE_LEFT plus NFL route context.</p>',
      '<p>Regular season is the primary game sample. Preseason is excluded; postseason stays separate. The game files contribute ' + cov.matchedRoutePlays.toLocaleString() + ' tracked route-player plays and ' + cov.framesUsed.toLocaleString() + ' frames.</p>',
      '<p><b>Detected breaks per player:</b> ' + cov.closedBreaksMin + '–' + cov.closedBreaksMax + ' at the Combine and ' + cov.openBreaksMin + '–' + cov.openBreaksMax + ' in games.</p>',
      '</section>',
      '<section class="method-card">',
      '<h3>Movement measure</h3>',
      '<p>A break is detected when heading changes at least ' + d.minTurnDeg + '° while entry speed is at least ' + d.minEntrySpeed + ' yd/s. Speed is smoothed over ' + d.speedSmoothFrames + ' frames; at most one primary break is kept per attempt.</p>',
      '<details class="method-detail"><summary>Five metrics</summary><ul>' + metricList + '</ul></details>',
      '<p class="method-note">The same detector is applied to scripted drills and reactive routes. That keeps the calculation consistent; it does not make the tasks equivalent.</p>',
      '</section>',
      '<section class="method-card">',
      '<h3>Scores and limits</h3>',
      '<ul>',
      '<li><b>Combine and in-game indices:</b> each averages five oriented metric percentiles within its own cohort distribution.</li>',
      '<li><b>Relative Index Ratio:</b> in-game ÷ Combine × 100. 100% means equal numerical scores only; it is not a percent of ability transferred.</li>',
      '<li><b>Relative Rank Shift:</b> in-game index − Combine index, in percentile points.</li>',
      '<li><b>Study-defined Career Index:</b> ' + careerWeights + ' weighted class-percentile components (snaps / receiving yards / yards per route / games active and started). Its star cutoffs are study-defined labels.</li>',
      '<li><b>Field Rate Index:</b> equal-weight cohort percentiles for the four rates below; it describes opportunity and production rates, not a validated player grade.</li>',
      rateList,
      '</ul>',
      '<p class="method-note">This is an exploratory, selected cohort with different observation windows. It shows associations, not causes. Injury, role, coaching, decision-making, and personal context are not measured.</p>',
      '<details class="method-detail"><summary>Source files</summary><p>' + sourceText + '</p></details>',
      '</section>',
      '</div>'
    ].join('');
  }
  init();
})();




