/* AOB Observatory: a static viewer for AssetOpsBench scenarios, data, runs, metrics and traces.
   Reads JSON from ./data/ (made by `python cli.py export-site`). No server, no tracking. */
"use strict";

const ARCH_COLORS = {single_domain: "#257de0", single_all: "#f47230", agents_as_tool: "#00b894", plan_execute: "#f2a600"};
const ARCH_LABEL = {single_domain: "Single agent (domain tools)", single_all: "Single agent (all tools)",
  agents_as_tool: "Agents-as-Tool (paper)", plan_execute: "Plan-Execute (paper)"};
const ARCH_ORDER = ["single_domain", "single_all", "agents_as_tool", "plan_execute"];
const EXTRA = ["#8a63d2", "#e5484d", "#6b7280", "#0ea5b7"];
const COVER = {full: "Data public", partial: "Partly public", missing: "Not public"};
const JUDGE = [["judge_task_completion", "Task completion"], ["judge_data_retrieval_accuracy", "Data retrieval"],
  ["judge_generalized_result_verification", "Result verification"], ["judge_agent_sequence_correct", "Agent sequence"],
  ["judge_clarity_and_justification", "Clarity"], ["judge_hallucinations", "Hallucination (lower is better)"]];

const S = {meta: null, scenarios: null, datasets: null, index: null, runs: {}};
const $ = (q, el = document) => el.querySelector(q);
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({"&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"}[c]));
const pct = v => v == null || isNaN(v) ? "–" : `${(100 * v).toFixed(0)}%`;
const fmt = (v, d = 1) => v == null || isNaN(v) ? "–" : Number(v).toLocaleString(undefined, {maximumFractionDigits: d});
const mean = a => { const b = a.filter(x => x != null && !isNaN(x)); return b.length ? b.reduce((s, x) => s + Number(x), 0) / b.length : null; };
const groupBy = (a, f) => a.reduce((m, x) => { const k = f(x); (m[k] = m[k] || []).push(x); return m; }, {});
const uniq = a => [...new Set(a)];
const comb = (n, k) => { if (k < 0 || k > n) return 0; let r = 1; for (let i = 1; i <= k; i++) r = r * (n - k + i) / i; return r; };
const archColor = a => ARCH_COLORS[a] || EXTRA[Math.abs([...String(a)].reduce((h, c) => h + c.charCodeAt(0), 0)) % EXTRA.length];
const sortArch = a => a.slice().sort((x, y) => (ARCH_ORDER.indexOf(x) + 99 * (ARCH_ORDER.indexOf(x) < 0)) - (ARCH_ORDER.indexOf(y) + 99 * (ARCH_ORDER.indexOf(y) < 0)));

async function getJSON(p) { const r = await fetch(p, {cache: "no-cache"}); if (!r.ok) throw new Error(`${p}: ${r.status}`); return r.json(); }
async function load(key, path) { if (!S[key]) S[key] = await getJSON(path); return S[key]; }
async function loadRun(id) { if (!S.runs[id]) S.runs[id] = await getJSON(`data/runs/${encodeURIComponent(id)}.json`); return S.runs[id]; }

/* ---------------------------------------------------------------- charts */
function dark() { return window.matchMedia && matchMedia("(prefers-color-scheme: dark)").matches; }
function baseLayout(extra = {}) {
  const ink = dark() ? "#e8e6e1" : "#1f2328", grid = dark() ? "#2e3236" : "#ececec";
  return Object.assign({
    paper_bgcolor: "rgba(0,0,0,0)", plot_bgcolor: "rgba(0,0,0,0)", font: {family: "system-ui, sans-serif", size: 12, color: ink},
    margin: {t: 10, r: 10, b: 40, l: 50}, hoverlabel: {font: {size: 12}}, legend: {orientation: "h", y: -0.2},
    xaxis: {gridcolor: grid, zerolinecolor: grid, automargin: true}, yaxis: {gridcolor: grid, zerolinecolor: grid, automargin: true},
    bargap: 0.25, bargroupgap: 0.08,
  }, extra);
}
function plot(el, traces, layout = {}, h = 320) {
  if (typeof el === "string") el = document.getElementById(el);
  if (!el) return;
  el.style.minHeight = h + "px";
  Plotly.newPlot(el, traces, baseLayout(Object.assign({height: h}, layout)), {displaylogo: false, responsive: true,
    modeBarButtonsToRemove: ["lasso2d", "select2d", "autoScale2d"]});
}
const barMarker = c => ({color: c, line: {color: dark() ? "#1d2023" : "#ffffff", width: 2}});
function panel(id, title, cap = "", h = 320) {
  return `<div class="panel"><h3>${esc(title)}</h3>${cap ? `<div class="cap">${cap}</div>` : ""}<div id="${id}" class="chart" style="min-height:${h}px"></div></div>`;
}
function kpi(v, l, title = "") { return `<div class="kpi" title="${esc(title)}"><div class="v">${v}</div><div class="l">${esc(l)}</div></div>`; }

/* ---------------------------------------------------------------- metrics (mirror aob_lab/evaluation/metrics.py) */
function passHatK(rows, k) {
  const v = [];
  for (const g of Object.values(groupBy(rows, r => r.scenario_id))) {
    const n = g.length, c = g.filter(r => r.accomplished === true).length;
    if (n >= k) v.push(comb(c, k) / comb(n, k));
  }
  return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null;
}
function passAtK(rows, k) {
  const v = [];
  for (const g of Object.values(groupBy(rows, r => r.scenario_id))) {
    const n = g.length, c = g.filter(r => r.accomplished === true).length;
    if (n >= k) v.push(1 - comb(n - c, k) / comb(n, k));
  }
  return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null;
}
const boolMean = (rows, c) => mean(rows.map(r => r[c] == null ? null : (r[c] ? 1 : 0)));

/* ---------------------------------------------------------------- router */
const routes = {home: viewHome, scenarios: viewScenarios, scenario: viewScenario, data: viewData, runs: viewRuns,
  run: viewRun, trace: viewTrace, compare: viewCompare, guide: viewGuide, live: viewLive};
async function route() {
  const parts = (location.hash.replace(/^#\/?/, "") || "").split("/").map(decodeURIComponent);
  const name = parts[0] || "home";
  document.querySelectorAll(".subnav a[data-r]").forEach(a => a.classList.toggle("on", a.dataset.r === name ||
    (name === "run" && a.dataset.r === "runs") || (name === "trace" && a.dataset.r === "runs") || (name === "scenario" && a.dataset.r === "scenarios")));
  const v = $("#view");
  v.innerHTML = `<p class="meta">Loading…</p>`;
  try { await (routes[name] || viewHome)(v, ...parts.slice(1)); }
  catch (e) { v.innerHTML = `<div class="note">Could not load this page: ${esc(e.message)}</div>`; console.error(e); }
  window.scrollTo(0, 0);
}
window.addEventListener("hashchange", route);
window.addEventListener("DOMContentLoaded", async () => {
  try {
    S.meta = await getJSON("data/meta.json");
    $("#gen").textContent = `data exported ${S.meta.generated}`;
    if (S.meta.live_url) $("#livebtn").href = S.meta.live_url, $("#livebtn").target = "_blank";
  } catch (e) { S.meta = {}; }
  route();
});

/* ---------------------------------------------------------------- overview */
async function viewHome(v) {
  const [sc, idx] = await Promise.all([load("scenarios", "data/scenarios.json"), load("index", "data/runs/index.json")]);
  const g = groupBy(sc, s => s.group);
  const real = idx.filter(r => !r.scripted);
  idx.splice(0, idx.length, ...real);
  v.innerHTML = `
  <p class="kicker">AssetOpsBench · open observatory</p>
  <h1>See inside every AI agent run on IBM's industrial maintenance benchmark</h1>
  <p class="lede">IBM's <a href="https://arxiv.org/abs/2506.03828">AssetOpsBench</a> (KDD 2026) tests whether teams of AI agents can do real plant maintenance work:
  read chiller sensors, link failures to sensors, forecast readings and search 11 years of work orders. This site shows the 141 questions, the data the agents use,
  and a full record of every run: each step, each tool call, the time and tokens it took, where it went wrong, and how the judge scored it.</p>
  <div class="kpis">
   ${kpi(sc.length, "scenarios (questions)")}
   ${kpi(Object.keys(g).length, "scenario groups")}
   ${kpi(sc.filter(s => s.data_coverage === "full").length, "answerable from public data")}
   ${kpi(4, "specialist agents")}
   ${kpi(idx.length, "runs published")}
   ${kpi(real.reduce((a, r) => a + r.n_records, 0), "real-model trajectories")}
  </div>
  ${real.length ? "" : `<div class="note">No model runs are published yet. Everything on this site except runs is already real: IBM's 141 scenarios and IBM's released data.
   Runs appear here when a real model (for example Llama 3.1 8B on a Mac, or Llama 3.3 70B on Groq) has been run, judged and published from the app.</div>`}
  <div class="grid2">
   ${panel("h_groups", "The 141 scenarios by group", "Single-agent groups need one specialist; multi-agent questions need agents to work together.", 280)}
   <div class="panel"><h3>How it works</h3>
    <ol class="small">
     <li><b>Run</b>: in the <a href="#/live">live app</a>, pick scenarios, an agent design and a model (free Groq models or a local Ollama model). Every step is traced as it happens.</li>
     <li><b>Judge</b>: an AI judge marks each answer on IBM's six criteria, five times, as in the paper. No-AI checks also count tool errors, repeated calls and drift.</li>
     <li><b>Publish</b>: export the run; this site shows its dashboards and full traces.</li>
    </ol>
    <p class="small muted">The four agents: <b>IoT</b> (sensor data), <b>FMSR</b> (failure modes and the sensors that show them), <b>TSFM</b> (forecasting and anomaly detection with IBM's TinyTimeMixer), <b>WO</b> (work orders).
    Two ways of organising them are compared, as in the paper: <b>Agents-as-Tool</b> (a manager calls specialists step by step) and <b>Plan-Execute</b> (a planner writes the whole plan first).</p>
   </div>
  </div>
  <h2>Published runs</h2>
  ${runCards(idx.slice(0, 6))}
  <p><a href="#/runs">All runs →</a></p>`;
  const groups = ["IoT", "FMSR", "TSFM", "WO", "Multi-agent"].filter(k => g[k]).concat(Object.keys(g).filter(k => !["IoT", "FMSR", "TSFM", "WO", "Multi-agent"].includes(k)));
  const covs = ["full", "partial", "missing"], cc = {full: "#257de0", partial: "#8fb8ea", missing: "#c8ccd2"};
  plot("h_groups", covs.map(c => ({type: "bar", name: COVER[c], x: groups, y: groups.map(k => g[k].filter(s => s.data_coverage === c).length),
    marker: barMarker(cc[c]), hovertemplate: "%{x}: %{y} scenarios<extra>" + COVER[c] + "</extra>"})), {barmode: "stack", yaxis: {title: "scenarios"}}, 280);
}

function runCards(list) {
  if (!list.length) return `<p class="muted">No real model runs published yet.</p>`;
  return `<div class="cardgrid">${list.map(r => `
   <a class="runcard" href="#/run/${encodeURIComponent(r.run_id)}">
    <div class="id">${esc(r.run_id)}</div>
    <div class="small muted">${esc(r.created || "")} · ${r.n_records} trajectories · ${r.n_scenarios} scenarios · ${r.trials || 1} trial(s)</div>
    <div class="small" style="margin-top:6px">${(r.models || []).map(m => `<span class="pill grey">${esc(m)}</span>`).join(" ")}
     ${(r.archs || []).map(a => `<span class="pill" style="background:${archColor(a)}22;color:${archColor(a)}">${esc(a)}</span>`).join(" ")}</div>
    <div style="margin-top:8px">${r.scripted ? `<span class="pill warn">pipeline test, not an AI model</span>` : ""}
     ${r.judged ? `<b>${fmt(r.accomplished_pct, 0)}%</b> <span class="small muted">accomplished</span>` : `<span class="pill grey">not judged</span>`}</div>
   </a>`).join("")}</div>`;
}

/* ---------------------------------------------------------------- scenarios */
async function viewScenarios(v) {
  const sc = await load("scenarios", "data/scenarios.json");
  const groups = uniq(sc.map(s => s.group)), cats = uniq(sc.map(s => s.category).filter(Boolean)).sort();
  v.innerHTML = `<h1>Scenarios</h1>
   <p class="lede">IBM's 141 expert-written questions, unchanged from IBM's GitHub. Each has an <b>expected answer</b> (what a good answer must contain), which the judge uses for marking. Click a row for details and every run that tried it.</p>
   <div class="filters">
    <label>Search<input type="search" id="q" placeholder="e.g. Chiller 6, forecast, work order"></label>
    <label>Group<select id="fg"><option value="">All</option>${groups.map(g => `<option>${esc(g)}</option>`).join("")}</select></label>
    <label>Category<select id="fc"><option value="">All</option>${cats.map(g => `<option>${esc(g)}</option>`).join("")}</select></label>
    <label>Data<select id="fd"><option value="">All</option>${Object.entries(COVER).map(([k, l]) => `<option value="${k}">${l}</option>`).join("")}</select></label>
    <span class="small muted" id="cnt"></span>
   </div>
   <table class="click"><thead><tr><th>ID</th><th>Group</th><th>Category</th><th>Question</th><th>Data</th></tr></thead><tbody id="tb"></tbody></table>`;
  const draw = () => {
    const q = $("#q").value.toLowerCase(), fg = $("#fg").value, fc = $("#fc").value, fd = $("#fd").value;
    const rows = sc.filter(s => (!fg || s.group === fg) && (!fc || s.category === fc) && (!fd || s.data_coverage === fd) &&
      (!q || (s.text + " " + s.characteristic_form + " " + s.id).toLowerCase().includes(q)));
    $("#cnt").textContent = `${rows.length} of ${sc.length}`;
    $("#tb").innerHTML = rows.map(s => `<tr data-id="${s.id}"><td>${s.id}</td><td>${esc(s.group)}</td><td>${esc(s.category || "")}</td>
      <td>${esc(s.text)}</td><td><span class="pill ${s.data_coverage === "full" ? "" : s.data_coverage === "partial" ? "warn" : "grey"}">${COVER[s.data_coverage] || ""}</span></td></tr>`).join("");
  };
  ["q", "fg", "fc", "fd"].forEach(id => $("#" + id).addEventListener("input", draw));
  $("#tb").addEventListener("click", e => { const tr = e.target.closest("tr"); if (tr) location.hash = `#/scenario/${tr.dataset.id}`; });
  draw();
}

async function viewScenario(v, id) {
  const [sc, idx] = await Promise.all([load("scenarios", "data/scenarios.json"), load("index", "data/runs/index.json")]);
  const s = sc.find(x => String(x.id) === String(id));
  if (!s) { v.innerHTML = `<p>Scenario ${esc(id)} not found.</p>`; return; }
  v.innerHTML = `<p class="small"><a href="#/scenarios">← All scenarios</a></p>
   <p class="kicker">Scenario ${s.id} · ${esc(s.group)} · ${esc(s.category || "")}</p>
   <h1>${esc(s.text)}</h1>
   <h3>Expected answer (IBM's answer key)</h3><div class="expected">${esc(s.characteristic_form)}</div>
   <p class="small muted">Data: ${COVER[s.data_coverage] || ""}${s.coverage_note ? " · " + esc(s.coverage_note) : ""}${s.deterministic != null ? ` · deterministic answer: ${s.deterministic ? "yes" : "no"}` : ""}</p>
   <h2>Runs that tried this scenario</h2><div id="tries"><p class="muted">Loading runs…</p></div>`;
  const rows = [];
  for (const r of idx) {
    const d = await loadRun(r.run_id);
    d.records.forEach((rec, i) => { if (String(rec.scenario_id) === String(s.id)) rows.push({run: r.run_id, i, rec}); });
  }
  $("#tries").innerHTML = rows.length ? `<table class="click"><thead><tr><th>Run</th><th>Design</th><th>Model</th><th>Trial</th><th>Status</th><th class="num">Steps</th><th class="num">Seconds</th><th>Judge</th></tr></thead><tbody>
    ${rows.map(x => `<tr onclick="location.hash='#/trace/${encodeURIComponent(x.run)}/${x.i}'"><td>${esc(x.run)}</td><td>${archDot(x.rec.arch)}</td><td>${esc(x.rec.model)}</td><td>${x.rec.trial}</td>
     <td>${statusPill(x.rec.status)}</td><td class="num">${x.rec.n_steps}</td><td class="num">${fmt(x.rec.seconds)}</td><td>${judgePill(x.rec)}</td></tr>`).join("")}</tbody></table>`
    : `<p class="muted">No published run has tried this scenario yet.</p>`;
}
const archDot = a => `<span class="dot" style="background:${archColor(a)}"></span>${esc(ARCH_LABEL[a] || a)}`;
const statusPill = st => `<span class="pill ${st === "finished" ? "" : st === "max_steps" ? "warn" : "bad"}">${esc(st)}</span>`;
const judgePill = r => !r.judge ? `<span class="pill grey">not judged</span>` : r.judge.accomplished ? `<span class="pill">✔ accomplished</span>` : `<span class="pill bad">✖ not accomplished</span>`;

/* ---------------------------------------------------------------- data */
async function viewData(v) {
  const d = await load("datasets", "data/datasets.json");
  const assets = Object.keys(d.iot);
  const wo = d.work_orders;
  v.innerHTML = `<h1>Data the agents use</h1>
   <p class="lede">IBM's released data: chiller sensor readings, ${fmt(wo.rows, 0)} work orders over 11 years, ${fmt(d.events.rows, 0)} maintenance events, ${fmt(d.alerts.rows, 0)} alerts,
   ${fmt(d.anomalies.rows, 0)} anomaly flags, ${d.failure_codes.rows} failure codes and the failure-mode catalogue. Sensor charts are averaged to make the page light.</p>
   <div class="note" style="background:var(--accent-soft);color:var(--accent)">✔ Verified real: all 36 data, scenario and model files used here are byte-for-byte identical to files in IBM's
   <a href="https://github.com/IBM/AssetOpsBench">IBM/AssetOpsBench</a> GitHub history (checked 8 December 2026 by comparing file fingerprints). Nothing is generated or edited.</div>
   <h2>Sensor readings (IoT)</h2>
   <div class="filters">
    <label>Asset<select id="as">${assets.map(a => `<option>${esc(a)}</option>`).join("")}</select></label>
    <label>Sensors (Ctrl/Cmd-click for several)<select id="ss" multiple size="5"></select></label>
    <span class="small muted" id="ainfo"></span>
   </div>
   <div class="panel"><div id="d_iot" class="chart"></div></div>
   <div id="d_stats"></div>
   <h2>Work orders</h2>
   <div class="grid2">${panel("d_woy", "Work orders per year", "Preventive = planned maintenance; corrective = fixing a fault.")}${panel("d_woe", "Work orders by chiller")}</div>
   <div class="grid2">${panel("d_codes", "Most common work-order codes", "", 380)}${panel("d_coll", "Work orders by component group", "", 380)}</div>
   <h2>Events, alerts and anomalies</h2>
   <div class="grid3">${panel("d_ev", "Events by type", "", 260)}${panel("d_al", "Alerts by rule (top 12)", "", 260)}${panel("d_an", "Anomaly flags by measure", "", 260)}</div>
   <h2>Failure modes (FMSR agent's catalogue)</h2>
   <div class="grid2">${Object.entries(d.failure_modes).map(([k, l]) => `<div class="panel"><h3>${esc(k.toUpperCase())}</h3><ul class="small">${l.map(x => `<li>${esc(x)}</li>`).join("")}</ul></div>`).join("")}</div>
   <h2>Failure codes</h2>
   <details><summary class="small">Show all ${d.failure_codes.rows} codes</summary>
   <table><thead><tr><th>Category</th><th>Primary</th><th>Description</th><th>Secondary</th><th>Description</th></tr></thead><tbody>
   ${d.failure_codes.table.map(r => `<tr><td>${esc(r.category)}</td><td>${esc(r.primary_code)}</td><td>${esc(r.primary_code_description)}</td><td>${esc(r.secondary_code)}</td><td>${esc(r.secondary_code_description)}</td></tr>`).join("")}</tbody></table></details>
   <h2>Sample work orders</h2>
   <details><summary class="small">Show 40 rows</summary><div style="overflow:auto"><table><thead><tr>${Object.keys(wo.sample[0] || {}).map(k => `<th>${esc(k)}</th>`).join("")}</tr></thead>
   <tbody>${wo.sample.map(r => `<tr>${Object.values(r).map(x => `<td>${esc(x)}</td>`).join("")}</tr>`).join("")}</tbody></table></div></details>`;

  const drawIot = () => {
    const a = d.iot[$("#as").value];
    const sel = [...$("#ss").selectedOptions].map(o => o.value);
    $("#ainfo").textContent = `${fmt(a.rows, 0)} readings · ${a.start.slice(0, 10)} to ${a.end.slice(0, 10)} · shown as ${a.resample} averages`;
    const pal = ["#257de0", "#f47230", "#00b894", "#f2a600", "#8a63d2", "#e5484d"];
    // one y-axis per chart (never two scales on one chart): first sensor large, the rest as small charts
    const first = sel[0];
    if (first) plot("d_iot", [{type: "scattergl", mode: "lines", name: first, x: a.t, y: a.sensors[first], line: {width: 2, color: pal[0]}}],
      {hovermode: "x unified", yaxis: {title: first}, showlegend: false}, 340);
    const st = a.stats || {};
    $("#d_stats").innerHTML = (sel.length > 1 ? `<div class="grid2" style="margin-top:12px">${sel.slice(1).map((sn, i) => panel("d_iot_" + i, sn, "", 220)).join("")}</div>` : "") +
      `<table style="margin-top:12px"><thead><tr><th>Sensor</th><th class="num">Min</th><th class="num">Mean</th><th class="num">Max</th></tr></thead><tbody>` +
      Object.keys(a.sensors).map(n => `<tr><td>${esc(n)}</td><td class="num">${fmt((st[n] || {}).min, 2)}</td><td class="num">${fmt((st[n] || {}).mean, 2)}</td><td class="num">${fmt((st[n] || {}).max, 2)}</td></tr>`).join("") + `</tbody></table>`;
    sel.slice(1).forEach((sn, i) => plot("d_iot_" + i, [{type: "scattergl", mode: "lines", x: a.t, y: a.sensors[sn], line: {width: 2, color: pal[(i + 1) % pal.length]}}], {hovermode: "x unified", showlegend: false}, 220));
  };
  const fillSensors = () => {
    const a = d.iot[$("#as").value], names = Object.keys(a.sensors);
    $("#ss").innerHTML = names.map((n, i) => `<option ${i < 2 ? "selected" : ""}>${esc(n)}</option>`).join("");
    drawIot();
  };
  $("#as").addEventListener("change", fillSensors); $("#ss").addEventListener("change", drawIot); fillSensors();

  const yrs = wo.by_year_type.filter(r => r.year);
  plot("d_woy", [["preventive", "#257de0"], ["corrective", "#f47230"]].map(([k, c]) => ({type: "bar", name: k, x: yrs.map(r => r.year), y: yrs.map(r => r[k] || 0), marker: barMarker(c)})), {barmode: "stack"});
  const eq = Object.entries(wo.by_equipment);
  plot("d_woe", [{type: "bar", x: eq.map(e => e[1]), y: eq.map(e => e[0]), orientation: "h", marker: barMarker("#257de0"), hovertemplate: "%{y}: %{x}<extra></extra>"}], {yaxis: {autorange: "reversed"}, margin: {l: 90, t: 10, r: 10, b: 30}});
  plot("d_codes", [{type: "bar", x: wo.top_codes.map(r => r.n), y: wo.top_codes.map(r => `${r.primary_code} ${r.primary_code_description}`), orientation: "h", marker: barMarker("#257de0")}], {yaxis: {autorange: "reversed"}, margin: {l: 220, t: 10, r: 10, b: 30}}, 380);
  const co = Object.entries(wo.by_collection);
  plot("d_coll", [{type: "bar", x: co.map(e => e[1]), y: co.map(e => e[0]), orientation: "h", marker: barMarker("#257de0")}], {yaxis: {autorange: "reversed"}, margin: {l: 140, t: 10, r: 10, b: 30}}, 380);
  const ev = Object.entries(d.events.by_group);
  plot("d_ev", [{type: "bar", x: ev.map(e => e[0]), y: ev.map(e => e[1]), marker: barMarker("#257de0")}], {}, 260);
  const al = Object.entries(d.alerts.by_rule).slice(0, 12);
  plot("d_al", [{type: "bar", x: al.map(e => e[0]), y: al.map(e => e[1]), marker: barMarker("#257de0")}], {}, 260);
  const an = Object.entries(d.anomalies.by_kpi);
  plot("d_an", [{type: "bar", x: an.map(e => e[0]), y: an.map(e => e[1]), marker: barMarker("#257de0")}], {}, 260);
}

/* ---------------------------------------------------------------- runs list */
async function viewRuns(v) {
  const idx = await load("index", "data/runs/index.json");
  v.innerHTML = `<h1>Runs</h1><p class="lede">Each run is a batch of agent attempts: scenarios × agent designs × models × trials. Open one for its dashboard and traces.</p>${runCards(idx)}`;
}

/* ---------------------------------------------------------------- run dashboard */
async function viewRun(v, id) {
  const d = await loadRun(id);
  const all = d.rows.map((r, i) => Object.assign({_i: i}, r));
  const models = uniq(all.map(r => r.model)), archs = sortArch(uniq(all.map(r => r.arch))), groups = uniq(all.map(r => r.group));
  v.innerHTML = `<p class="small"><a href="#/runs">← All runs</a></p>
   <p class="kicker">Run dashboard</p><h1 style="word-break:break-all">${esc(id)}</h1>
   <p class="small muted">Created ${esc(d.config.created || "")} · tool calling: ${esc(d.config.tool_mode || "")} · max steps ${esc(d.config.max_steps || "")} · agent temperature ${esc(d.config.agent_temperature ?? "")}</p>
   ${models.some(m => String(m).startsWith("scripted")) ? `<div class="note">This run uses the <b>scripted</b> stand-in, a rule-based fake model used only to test the pipeline. Its scores mean nothing.</div>` : ""}
   <div class="filters">
    <label>Model<select id="fm"><option value="">All</option>${models.map(m => `<option>${esc(m)}</option>`).join("")}</select></label>
    <label>Design<select id="fa"><option value="">All</option>${archs.map(m => `<option value="${m}">${esc(ARCH_LABEL[m] || m)}</option>`).join("")}</select></label>
    <label>Group<select id="fg"><option value="">All</option>${groups.map(m => `<option>${esc(m)}</option>`).join("")}</select></label>
    <label>Data<select id="fd"><option value="">All</option>${Object.entries(COVER).map(([k, l]) => `<option value="${k}">${l}</option>`).join("")}</select></label>
    <button class="b" id="dl">Download CSV</button>
   </div>
   <div class="legend">${archs.map(a => `<span><span class="dot" style="background:${archColor(a)}"></span>${esc(ARCH_LABEL[a] || a)}</span>`).join("")}</div>
   <div id="kp" class="kpis"></div>
   <div class="grid2">${panel("c_judge", "Judge scores by criterion", "Share of runs where the AI judge said yes (IBM's six criteria).")}${panel("c_group", "Accomplished by scenario group")}</div>
   <div class="grid2">${panel("c_time", "Time per trajectory (seconds)")}${panel("c_tok", "Tokens per trajectory")}</div>
   <div class="grid2">${panel("c_sig", "Warning signals (no AI needed)", "Tool errors, repeated identical calls, made-up arguments, errors never recovered from.")}${panel("c_pk", "Reliability over repeated tries", "Pass^k: chance that all k tries succeed. Pass@k: chance at least one does.")}</div>
   <div class="grid2">${panel("c_fm", "Failure modes", "From no-AI rules and the judge's MAST labels.", 340)}${panel("c_drift", "Drift check", "Share of tool calls that used the asset / year named in the question. Lower = the agent drifted.", 340)}</div>
   ${panel("c_heat", "Per-scenario outcome", "Share of tries accomplished, per scenario and set-up. Click a cell to open the trace.", 360)}
   <div class="grid2">${panel("c_tools", "Tool calls", "", 380)}${panel("c_flow", "Which agent called which tool", "", 380)}</div>
   <h2>All trajectories</h2>
   <table class="click"><thead><tr><th>#</th><th>Scenario</th><th>Group</th><th>Design</th><th>Model</th><th>Trial</th><th>Status</th><th class="num">Steps</th><th class="num">Tool errors</th><th class="num">Seconds</th><th class="num">Tokens</th><th>Judge</th></tr></thead><tbody id="tb"></tbody></table>`;

  const draw = () => {
    const fm = $("#fm").value, fa = $("#fa").value, fg = $("#fg").value, fd = $("#fd").value;
    const rows = all.filter(r => (!fm || r.model === fm) && (!fa || r.arch === fa) && (!fg || r.group === fg) && (!fd || r.coverage === fd));
    const recs = rows.map(r => d.records[r._i]);
    const judged = rows.filter(r => r.accomplished != null && d.records[r._i].judge);
    const calls = recs.flatMap(r => r.tool_calls || []);
    const eg = mean(rows.map(r => r.entity_grounding));
    $("#kp").innerHTML = kpi(rows.length, "trajectories") + kpi(uniq(rows.map(r => r.scenario_id)).length, "scenarios") +
      kpi(judged.length ? pct(boolMean(judged, "accomplished")) : "–", "accomplished (judge)") +
      kpi(fmt(mean(rows.map(r => r.n_steps))), "mean steps") + kpi(fmt(mean(rows.map(r => r.seconds))), "mean seconds") +
      kpi(fmt(rows.reduce((a, r) => a + (r.tokens || 0), 0), 0), "tokens") +
      kpi(`${calls.length}`, "tool calls") + kpi(pct(calls.length ? calls.filter(c => !c.ok).length / calls.length : null), "tool error rate") +
      kpi(pct(eg), "entity grounding", "Drift check: 100% means every tool call used the asset/year from the question");
    const byA = groupBy(rows, r => r.arch), aks = sortArch(Object.keys(byA));

    plot("c_judge", aks.map(a => ({type: "bar", name: ARCH_LABEL[a] || a, x: JUDGE.map(j => j[1]), y: JUDGE.map(j => 100 * (boolMean(byA[a].filter(r => d.records[r._i].judge), j[0]) ?? NaN)),
      marker: barMarker(archColor(a)), hovertemplate: "%{x}: %{y:.0f}%<extra>" + a + "</extra>"})), {barmode: "group", yaxis: {range: [0, 105], title: "%"}, showlegend: false});
    const gks = uniq(rows.map(r => r.group));
    plot("c_group", aks.map(a => ({type: "bar", name: a, x: gks, y: gks.map(g => 100 * (boolMean(byA[a].filter(r => r.group === g && d.records[r._i].judge), "accomplished") ?? NaN)),
      marker: barMarker(archColor(a)), hovertemplate: "%{x}: %{y:.0f}%<extra>" + a + "</extra>"})), {barmode: "group", yaxis: {range: [0, 105], title: "% accomplished"}, showlegend: false});
    const box = (key) => aks.map(a => ({type: "box", name: ARCH_LABEL[a] || a, y: byA[a].map(r => r[key]), boxpoints: "all", jitter: 0.4, pointpos: 0,
      marker: {color: archColor(a), size: 7, line: {color: "#fff", width: 1}}, line: {color: archColor(a), width: 2},
      text: byA[a].map(r => `S${r.scenario_id} · t${r.trial}`), hovertemplate: "%{text}: %{y}<extra></extra>"}));
    plot("c_time", box("seconds"), {showlegend: false, xaxis: {showticklabels: false}});
    plot("c_tok", box("tokens"), {showlegend: false, xaxis: {showticklabels: false}});
    const sigs = [["n_tool_errors", "tool errors"], ["n_repeated_calls", "repeated calls"], ["n_hallucinated_args", "made-up arguments"], ["n_unrecovered_errors", "unrecovered errors"]];
    plot("c_sig", aks.map(a => ({type: "bar", name: a, x: sigs.map(s => s[1]), y: sigs.map(s => byA[a].reduce((t, r) => t + (r[s[0]] || 0), 0)), marker: barMarker(archColor(a))})), {barmode: "group", showlegend: false});
    // pass^k
    const pk = [];
    for (const a of aks) for (const m of uniq(byA[a].map(r => r.model))) {
      const g = byA[a].filter(r => r.model === m && d.records[r._i].judge);
      const kmax = Math.min(...Object.values(groupBy(g, r => r.scenario_id)).map(x => x.length));
      if (!g.length || !isFinite(kmax)) continue;
      const ks = [...Array(kmax).keys()].map(i => i + 1);
      pk.push({type: "scatter", mode: "lines+markers", name: `${a} · ${m} · pass^k`, x: ks, y: ks.map(k => 100 * passHatK(g, k)), line: {color: archColor(a), width: 2}, marker: {size: 9}});
      pk.push({type: "scatter", mode: "lines+markers", name: `${a} · ${m} · pass@k`, x: ks, y: ks.map(k => 100 * passAtK(g, k)), line: {color: archColor(a), width: 2, dash: "dot"}, marker: {size: 7}});
    }
    if (pk.length) plot("c_pk", pk, {xaxis: {title: "k (tries)", dtick: 1}, yaxis: {range: [0, 105], title: "%"}, hovermode: "x unified", showlegend: false});
    else $("#c_pk").innerHTML = `<p class="muted small">Needs a judged run.</p>`;
    // failure modes
    const fmc = {};
    recs.forEach(r => {
      ((r.signals || {}).rule_flags || []).forEach(f => { fmc[f] = fmc[f] || {}; fmc[f][r.arch] = (fmc[f][r.arch] || 0) + 1; });
      (r.failure_modes || []).forEach(f => { const k = `${f.code} ${f.name}`; fmc[k] = fmc[k] || {}; fmc[k][r.arch] = (fmc[k][r.arch] || 0) + 1; });
    });
    const fks = Object.keys(fmc).sort((x, y) => Object.values(fmc[y]).reduce((a, b) => a + b, 0) - Object.values(fmc[x]).reduce((a, b) => a + b, 0));
    if (fks.length) plot("c_fm", aks.map(a => ({type: "bar", orientation: "h", name: a, y: fks, x: fks.map(k => fmc[k][a] || 0), marker: barMarker(archColor(a))})),
      {barmode: "group", yaxis: {autorange: "reversed"}, margin: {l: 230, t: 10, r: 10, b: 30}, showlegend: false}, 340);
    else $("#c_fm").innerHTML = `<p class="muted small">No failure modes recorded. Judge the run with "classify failures" on to add MAST labels.</p>`;
    const dr = rows.filter(r => r.entity_grounding != null);
    if (dr.length) plot("c_drift", aks.map(a => ({type: "scatter", mode: "markers", name: a, x: byA[a].filter(r => r.entity_grounding != null).map(r => "S" + r.scenario_id),
      y: byA[a].filter(r => r.entity_grounding != null).map(r => 100 * r.entity_grounding), marker: {size: 11, color: archColor(a), line: {color: "#fff", width: 2}}})),
      {yaxis: {range: [-5, 105], title: "% grounded"}, xaxis: {type: "category"}, showlegend: false}, 340);
    else $("#c_drift").innerHTML = `<p class="muted small">No tool calls with an asset or date to check.</p>`;
    // heatmap
    const cfgs = uniq(rows.map(r => `${r.arch} | ${r.model}`)), sids = uniq(rows.map(r => r.scenario_id)).sort((a, b) => a - b);
    const z = sids.map(s => cfgs.map(c => { const g = rows.filter(r => r.scenario_id === s && `${r.arch} | ${r.model}` === c && d.records[r._i].judge); return g.length ? boolMean(g, "accomplished") : null; }));
    plot("c_heat", [{type: "heatmap", x: cfgs, y: sids.map(s => "S" + s), z, zmin: 0, zmax: 1, colorscale: [[0, dark() ? "#2e3236" : "#f1f1f1"], [1, "#257de0"]],
      xgap: 2, ygap: 2, hovertemplate: "%{y} · %{x}<br>accomplished %{z:.0%}<extra></extra>", colorbar: {title: "share", thickness: 10}}],
      {xaxis: {side: "top"}, margin: {t: 60, l: 60, r: 10, b: 10}}, Math.max(260, 22 * sids.length + 80));
    $("#c_heat").on && $("#c_heat").on("plotly_click", ev => {
      const p = ev.points[0], sid = Number(String(p.y).slice(1)), [a, m] = String(p.x).split(" | ");
      const hit = rows.find(r => r.scenario_id === sid && r.arch === a && r.model === m); if (hit) location.hash = `#/trace/${encodeURIComponent(id)}/${hit._i}`;
    });
    // tools
    const tc = groupBy(calls, c => c.tool), tks = Object.keys(tc).sort((x, y) => tc[y].length - tc[x].length);
    if (tks.length) {
      plot("c_tools", [["ok", "#00b894", c => c.ok && c.error_type !== "repeated_call"], ["repeated", "#f2a600", c => c.error_type === "repeated_call"], ["error", "#e5484d", c => !c.ok]]
        .map(([n, col, f]) => ({type: "bar", orientation: "h", name: n, y: tks, x: tks.map(t => tc[t].filter(f).length), marker: barMarker(col)})),
        {barmode: "stack", yaxis: {autorange: "reversed"}, margin: {l: 200, t: 10, r: 10, b: 30}}, Math.max(300, 22 * tks.length + 60));
      const pairs = {};
      recs.forEach(r => r.steps.forEach(s => { if (s.action) { const k = `${s.agent}→${s.action}`; pairs[k] = (pairs[k] || 0) + 1; } }));
      const nodes = uniq(Object.keys(pairs).flatMap(k => k.split("→"))), ix = Object.fromEntries(nodes.map((n, i) => [n, i]));
      const ent = Object.entries(pairs);
      Plotly.newPlot("c_flow", [{type: "sankey", arrangement: "snap", node: {label: nodes, pad: 12, thickness: 12, color: nodes.map(n => /Agent|Planner|Reviewer|Summariser/.test(n) ? "#257de0" : "#9cc3ee")},
        link: {source: ent.map(e => ix[e[0].split("→")[0]]), target: ent.map(e => ix[e[0].split("→")[1]]), value: ent.map(e => e[1]), color: "rgba(37,125,224,0.22)"}}],
        baseLayout({height: Math.max(300, 22 * nodes.length), margin: {t: 10, l: 10, r: 10, b: 10}}), {displaylogo: false, responsive: true});
    } else { $("#c_tools").innerHTML = $("#c_flow").innerHTML = `<p class="muted small">No tool calls.</p>`; }
    $("#tb").innerHTML = rows.map(r => `<tr onclick="location.hash='#/trace/${encodeURIComponent(id)}/${r._i}'"><td>${r._i}</td><td>S${r.scenario_id}</td><td>${esc(r.group)}</td><td>${archDot(r.arch)}</td>
      <td>${esc(r.model)}</td><td>${r.trial}</td><td>${statusPill(r.status)}</td><td class="num">${r.n_steps}</td><td class="num">${r.n_tool_errors || 0}</td>
      <td class="num">${fmt(r.seconds)}</td><td class="num">${fmt(r.tokens, 0)}</td><td>${judgePill(d.records[r._i])}</td></tr>`).join("");
    $("#dl").onclick = () => downloadCSV(rows, `${id}.csv`);
  };
  ["fm", "fa", "fg", "fd"].forEach(x => $("#" + x).addEventListener("change", draw));
  draw();
}

function downloadCSV(rows, name) {
  const cols = Object.keys(rows[0] || {}).filter(c => c !== "_i");
  const csv = [cols.join(",")].concat(rows.map(r => cols.map(c => JSON.stringify(r[c] ?? "")).join(","))).join("\n");
  const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([csv], {type: "text/csv"})); a.download = name; a.click();
}

/* ---------------------------------------------------------------- trace */
async function viewTrace(v, id, i) {
  const d = await loadRun(id);
  const r = d.records[Number(i)];
  if (!r) { v.innerHTML = `<p>Trajectory not found.</p>`; return; }
  const sc = await load("scenarios", "data/scenarios.json");
  const s = sc.find(x => x.id === r.scenario_id) || {};
  const j = r.judge || {};
  const prev = Number(i) > 0 ? `<a href="#/trace/${encodeURIComponent(id)}/${Number(i) - 1}">← previous</a>` : "";
  const next = Number(i) < d.records.length - 1 ? `<a href="#/trace/${encodeURIComponent(id)}/${Number(i) + 1}">next →</a>` : "";
  v.innerHTML = `<p class="small"><a href="#/run/${encodeURIComponent(id)}">← Run ${esc(id)}</a> · ${prev} ${next}</p>
   <p class="kicker">Trace · scenario ${r.scenario_id} · ${esc(r.group)} · trial ${r.trial}</p>
   <h1>${esc(r.question)}</h1>
   <p>${archDot(r.arch)} · <span class="pill grey">${esc(r.model)}</span> · ${statusPill(r.status)} · ${judgePill(r)} · tool calling: ${esc(r.tool_mode || "")}
    · <a href="#/scenario/${r.scenario_id}">scenario page</a></p>
   ${r.error ? `<div class="note">Error: ${esc(r.error)}</div>` : ""}
   <div class="kpis">${kpi(r.n_steps, "steps")}${kpi(fmt(r.seconds), "seconds")}${kpi(fmt(r.llm_calls, 0), "LLM calls")}${kpi(fmt((r.prompt_tokens || 0) + (r.completion_tokens || 0), 0), "tokens")}
    ${kpi((r.tool_calls || []).length, "tool calls")}${kpi((r.signals || {}).n_tool_errors ?? 0, "tool errors")}${kpi((r.signals || {}).n_repeated_calls ?? 0, "repeated calls")}
    ${kpi(pct((r.entity || {}).entity_grounding), "entity grounding")}</div>
   <div class="grid2">
    <div class="panel"><h3>Final answer</h3><div class="answer">${esc(r.final_answer || "(empty)")}</div></div>
    <div class="panel"><h3>Expected answer (IBM)</h3><div class="expected">${esc(r.characteristic_form || s.characteristic_form || "")}</div>
     ${j.scores ? `<h3 style="margin-top:12px">Judge (${esc(j.judge_model || "")}, ${j.n_judge_runs} runs)</h3>
      <table><tbody>${Object.entries(j.scores).map(([k, val]) => `<tr><td>${esc(k.replace(/_/g, " "))}</td><td class="num">${pct(val)}</td><td>${(k === "hallucinations" ? !(j.majority || {})[k] : (j.majority || {})[k]) ? "✔" : "✖"}</td></tr>`).join("")}</tbody></table>
      ${j.suggestions ? `<p class="small muted">${esc(j.suggestions)}</p>` : ""}` : `<p class="muted small">Not judged yet.</p>`}
    </div>
   </div>
   ${panel("t_tl", "Timeline", "Blue = the model thinking; green = a tool running; red = a tool error. Seconds from the start.", 300)}
   <div class="grid2">${panel("t_tok", "Tokens per step", "Rising bars show the conversation (context) growing.", 240)}
    <div class="panel"><h3>Checks</h3>
     <p class="small"><b>Rule flags:</b> ${((r.signals || {}).rule_flags || []).map(f => `<span class="pill warn">${esc(f)}</span>`).join(" ") || "none"}</p>
     <p class="small"><b>Failure modes (judge):</b> ${(r.failure_modes || []).map(f => `<span class="pill bad" title="${esc(f.evidence || "")}">${esc(f.code)} ${esc(f.name)}</span>`).join(" ") || "none"}</p>
     <p class="small"><b>No-AI fact check:</b> ${(r.code_check || {}).applicable ? (r.code_check.facts || []).map((f, k) => `<span class="pill ${r.code_check.found[k] ? "" : "bad"}">${esc(f)}</span>`).join(" ") : "not applicable"}</p>
     <p class="small"><b>Drift:</b> ${(r.entity || {}).entity_args_checked || 0} asset/date arguments checked, ${(r.entity || {}).entity_args_drifted || 0} pointed somewhere else.</p>
     <button class="b" id="dlj">Download full trace (JSON)</button>
    </div></div>
   <h2>Step by step</h2>
   <p class="small"><button class="b" id="exp">Expand all</button> <button class="b" id="col">Collapse all</button></p>
   <div id="steps"></div>`;

  const steps = r.steps || [];
  const t0 = Math.min(...steps.filter(x => x.ts).map(x => x.ts - (x.llm_seconds || 0)));
  const lanes = steps.map((x, k) => `${k} · ${x.agent || ""}`);
  const bars = {think: {x: [], base: [], y: [], text: []}, tool: {x: [], base: [], y: [], text: []}, err: {x: [], base: [], y: [], text: []}};
  steps.forEach((x, k) => {
    if (!x.ts) return;
    const st = x.ts - (x.llm_seconds || 0) - t0;
    bars.think.x.push(Math.max(x.llm_seconds || 0, 0.02)); bars.think.base.push(st); bars.think.y.push(lanes[k]); bars.think.text.push(x.action || (x.plan != null ? "plan" : x.review != null ? "review" : "answer"));
    if (x.action) { const b = x.ok === false ? bars.err : bars.tool; b.x.push(Math.max(x.tool_seconds || 0, 0.02)); b.base.push(x.ts - t0); b.y.push(lanes[k]); b.text.push(x.action); }
  });
  if (bars.think.x.length) {
    plot("t_tl", [["think", "model thinking", "#257de0"], ["tool", "tool", "#00b894"], ["err", "tool error", "#e5484d"]].map(([k, n, c]) => ({type: "bar", orientation: "h", name: n,
      x: bars[k].x, base: bars[k].base, y: bars[k].y, text: bars[k].text, textposition: "inside", insidetextanchor: "start", marker: {color: c},
      hovertemplate: "%{y}<br>%{text}<br>start %{base:.2f}s · %{x:.2f}s<extra>" + n + "</extra>"})),
      {barmode: "overlay", yaxis: {autorange: "reversed", type: "category"}, xaxis: {title: "seconds"}, margin: {l: 140, t: 10, r: 10, b: 40}}, Math.max(260, 24 * steps.length + 70));
  } else $("#t_tl").innerHTML = `<p class="muted small">No timestamps in this trace.</p>`;
  plot("t_tok", [{type: "bar", x: lanes, y: steps.map(x => x.tokens || 0), marker: barMarker("#257de0"), hovertemplate: "%{x}: %{y} tokens<extra></extra>"}], {xaxis: {type: "category", tickangle: -40}}, 240);

  $("#steps").innerHTML = steps.map((x, k) => {
    const kind = x.action ? `→ <b>${esc(x.action)}</b>` : x.plan != null ? "📝 plan" : x.review != null ? "🔎 review" : "✅ answer";
    const flags = (x.action && x.ok === false ? `<span class="pill bad">tool error${x.error_type ? ": " + esc(x.error_type) : ""}</span>` : "") +
      (x.error_type === "repeated_call" ? `<span class="pill warn">repeated call</span>` : "") +
      (x.recovered_from_text ? `<span class="pill grey">call read from text</span>` : "") + (x.plan_step != null ? `<span class="pill grey">plan step ${x.plan_step}</span>` : "");
    return `<details class="step"><summary><span class="muted">${k}</span><span class="who">${esc(x.agent || "")}</span>${kind}${flags}
      <span class="muted small" style="margin-left:auto">${x.llm_seconds != null ? fmt(x.llm_seconds, 2) + "s" : ""} ${x.tokens ? "· " + x.tokens + " tok" : ""}</span></summary>
      <div class="body">${x.thought ? `<b>Thought</b><pre>${esc(x.thought)}</pre>` : ""}
      ${x.plan != null ? `<b>Plan</b><pre>${esc(JSON.stringify(x.plan, null, 1))}</pre>` : ""}${x.review != null ? `<b>Review</b><pre>${esc(JSON.stringify(x.review, null, 1))}</pre>` : ""}
      ${x.action ? `<b>Arguments</b><pre>${esc(JSON.stringify(x.args, null, 1))}</pre><b>Observation</b><pre>${esc(x.observation)}</pre>` : ""}</div></details>`;
  }).join("");
  $("#exp").onclick = () => document.querySelectorAll("#steps details").forEach(e => e.open = true);
  $("#col").onclick = () => document.querySelectorAll("#steps details").forEach(e => e.open = false);
  $("#dlj").onclick = () => { const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([JSON.stringify(r, null, 1)], {type: "application/json"})); a.download = `trace_${id}_${i}.json`; a.click(); };
}

/* ---------------------------------------------------------------- compare */
async function viewCompare(v) {
  const idx = await load("index", "data/runs/index.json");
  v.innerHTML = `<h1>Compare runs</h1><p class="lede">Pick two or more runs to put their set-ups side by side (each bar is one run × design × model).</p>
   <div class="filters"><label>Runs (Ctrl/Cmd-click)<select id="rs" multiple size="6">${idx.map((r, k) => `<option ${k < 3 ? "selected" : ""}>${esc(r.run_id)}</option>`).join("")}</select></label>
   <label>Measure<select id="ms">
    <option value="accomplished">Accomplished (judge)</option>${JUDGE.map(j => `<option value="${j[0]}">${j[1]}</option>`).join("")}
    <option value="seconds">Mean seconds</option><option value="tokens">Mean tokens</option><option value="n_steps">Mean steps</option>
    <option value="tool_error_rate">Tool error rate</option><option value="entity_grounding">Entity grounding (drift)</option></select></label></div>
   ${panel("cmp", "Comparison", "", 380)}<div id="cmpt"></div>`;
  const draw = async () => {
    const ids = [...$("#rs").selectedOptions].map(o => o.value), m = $("#ms").value;
    const rows = [];
    for (const rid of ids) { const d = await loadRun(rid); d.rows.forEach((r, k) => rows.push(Object.assign({_run: rid, _j: !!d.records[k].judge}, r))); }
    const g = groupBy(rows, r => `${r._run} | ${r.arch} | ${r.model}`);
    const isBool = m === "accomplished" || m.startsWith("judge_");
    const keys = Object.keys(g);
    const val = k => isBool ? 100 * (boolMean(g[k].filter(r => r._j), m) ?? NaN) : (["tool_error_rate", "entity_grounding"].includes(m) ? 100 : 1) * (mean(g[k].map(r => r[m])) ?? NaN);
    plot("cmp", [{type: "bar", x: keys.map(k => k.replace(/ \| /g, "<br>")), y: keys.map(val), marker: barMarker(keys.map(k => archColor(k.split(" | ")[1]))),
      hovertemplate: "%{x}<br>%{y:.1f}<extra></extra>"}], {yaxis: {title: isBool || ["tool_error_rate", "entity_grounding"].includes(m) ? "%" : ""}, margin: {b: 110, t: 10, l: 50, r: 10}}, 380);
    $("#cmpt").innerHTML = `<table><thead><tr><th>Run</th><th>Design</th><th>Model</th><th class="num">Trajectories</th><th class="num">Accomplished</th><th class="num">Mean s</th><th class="num">Mean tokens</th><th class="num">Tool error rate</th><th class="num">Grounding</th></tr></thead><tbody>
     ${keys.map(k => { const x = g[k], [rid, a, mo] = k.split(" | "); return `<tr><td>${esc(rid)}</td><td>${archDot(a)}</td><td>${esc(mo)}</td><td class="num">${x.length}</td>
      <td class="num">${pct(boolMean(x.filter(r => r._j), "accomplished"))}</td><td class="num">${fmt(mean(x.map(r => r.seconds)))}</td><td class="num">${fmt(mean(x.map(r => r.tokens)), 0)}</td>
      <td class="num">${pct(mean(x.map(r => r.tool_error_rate)))}</td><td class="num">${pct(mean(x.map(r => r.entity_grounding)))}</td></tr>`; }).join("")}</tbody></table>`;
  };
  $("#rs").addEventListener("change", draw); $("#ms").addEventListener("change", draw); draw();
}

/* ---------------------------------------------------------------- guide */
async function viewGuide(v) {
  const d = await load("datasets", "data/datasets.json");
  const t = d.taxonomy || {};
  v.innerHTML = `<h1>Metrics guide (plain words)</h1>
  <table><thead><tr><th>Measure</th><th>What it tells you</th><th>Source</th></tr></thead><tbody>
   <tr><td>Accomplished</td><td>The judge says the task was fully done: right steps, right data, right result, nothing made up.</td><td>AssetOpsBench</td></tr>
   <tr><td>Task completion</td><td>Did the agent do every step the task needed?</td><td>AssetOpsBench judge</td></tr>
   <tr><td>Data retrieval</td><td>Did it use the right asset, site, sensor and dates?</td><td>AssetOpsBench judge</td></tr>
   <tr><td>Result verification</td><td>Does the result match IBM's expected answer?</td><td>AssetOpsBench judge</td></tr>
   <tr><td>Agent sequence</td><td>Were the agents and tools used in a sensible order?</td><td>AssetOpsBench judge</td></tr>
   <tr><td>Clarity</td><td>Is the answer clear and backed by evidence?</td><td>AssetOpsBench judge</td></tr>
   <tr><td>Hallucination</td><td>Did the agent claim things it did not do or find? Lower is better.</td><td>AssetOpsBench judge</td></tr>
   <tr><td>Pass^k</td><td>Chance that <b>all</b> k tries of the same question succeed. Shows reliability. The paper reports only one try.</td><td>τ-bench / AssetOpsBench</td></tr>
   <tr><td>Pass@k</td><td>Chance that <b>at least one</b> of k tries succeeds.</td><td>standard</td></tr>
   <tr><td>Tool error rate</td><td>Share of tool calls that failed (bad arguments, missing data, unknown tool).</td><td>rule, no AI</td></tr>
   <tr><td>Repeated calls</td><td>The agent made exactly the same call again (a looping sign).</td><td>rule, no AI</td></tr>
   <tr><td>Unrecovered errors</td><td>A tool failed and the agent never got it to work later.</td><td>rule, no AI</td></tr>
   <tr><td>Entity grounding (drift)</td><td>Share of tool calls that used the asset and year named in the question. Low values mean the agent drifted to other machines or dates.</td><td>extension (this project)</td></tr>
   <tr><td>No-AI fact check</td><td>Does the answer contain the exact facts (counts, codes, model names) from IBM's answer?</td><td>rule, no AI</td></tr>
  </tbody></table>
  <h2>Failure modes (MAST taxonomy + the paper's new modes)</h2>
  <table><thead><tr><th>Code</th><th>Name</th><th>Group</th></tr></thead><tbody>
   ${Object.entries(t.mast || {}).map(([k, n]) => `<tr><td>${k}</td><td>${esc(n)}</td><td>${esc((t.mast_category || {})[k[0]] || "")}</td></tr>`).join("")}
   ${Object.entries(t.emergent || {}).map(([k, n]) => `<tr><td>${k}</td><td>${esc(n)}</td><td>New in AssetOpsBench</td></tr>`).join("")}
  </tbody></table>
  <h2>Judge settings (as in the paper)</h2>
  <p>Agents run at temperature 0. The judge uses IBM's own prompt, at temperature 0.3, five times per answer; a criterion passes when most of the five runs say yes.</p>`;
}

/* ---------------------------------------------------------------- live */
async function viewLive(v) {
  const u = (S.meta || {}).live_url;
  v.innerHTML = `<h1>Run agents live</h1>
   <p class="lede">The live app runs the four agents on IBM's data with free cloud models (Groq). It shows every step as it happens, scores the answers with the judge,
   and exports the run to this site.</p>
   ${u ? `<p><a class="b" style="display:inline-block;padding:10px 18px;background:var(--accent);color:#fff;border-radius:10px;text-decoration:none" href="${esc(u)}" target="_blank">Open the live app ↗</a></p>
   <p class="small muted">The live app may take a minute to wake up if nobody used it recently. It is password protected because it runs on a shared free API key.</p>`
   : `<div class="note">The live app link has not been added yet.</div>`}`;
}
