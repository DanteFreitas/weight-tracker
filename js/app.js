import { CONFIG } from "./config.js";
import {
  FIELDS, MEASURES, FAT_SOURCES, withDerived, toTs, tsToDate, parseNum, fmt, newId, parseCSV, toCSV, hasContent,
  computeTrend, computeStats, weeklySummary, resolveRange, linearFit,
} from "./core.js";
import { Auth, Store } from "./store.js";

const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const DAY = 86400000;
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const fDate = ms => { const d = new Date(ms); return `${String(d.getDate()).padStart(2, "0")} ${MON[d.getMonth()]} ${d.getFullYear()}`; };
const fDateTime = ts => { const d = tsToDate(ts); return `${fDate(d)}, ${ts.slice(11, 16)}`; };
const signed = (n, dp = 1) => n === null || n === undefined ? "–" : (n > 0 ? "+" : n < 0 ? "−" : "±") + Math.abs(n).toFixed(dp);
// green when moving toward the goal, red when moving away, neutral when ~0
function dirClass(ch) {
  if (ch === null || ch === undefined || Math.abs(ch) < 0.05) return "";
  const g = store.settings.goalKg, cur = computeTrend(store.entries, store.settings).at(-1)?.trend;
  const wantDown = !(Number.isFinite(g) && cur !== undefined && g > cur);
  return (ch < 0) === wantDown ? "down" : "up";
}
const LIMITS = { weight: [20, 400], waist: [20, 300], hips: [20, 300], neck: [15, 80], bicepsL: [5, 100], bicepsR: [5, 100], fatGym: [1, 80], fatHome: [1, 80] };
const MEAS_LABEL = { waist: "Waist", hips: "Hips", neck: "Neck", bicepsL: "Biceps L", bicepsR: "Biceps R" };
const MEAS_COLOR = { waist: "--c-s1", hips: "--c-s2", neck: "--c-s5", bicepsL: "--c-s3", bicepsR: "--c-s4" };
const FAT_LABEL = { fatGym: "Gym scale", fatHome: "Home scale", fatTape: "Tape (Navy)" };
const FAT_COLOR = { fatGym: "--c-s1", fatHome: "--c-s2", fatTape: "--c-s3" };

const auth = new Auth();
const store = new Store(auth);
let currentTab = "insert";
let tsTouched = false;
const charts = {};

// ───────────────────────── helpers ─────────────────────────
function toast(msg, ms = 2600) {
  const t = $("#toast"); t.textContent = msg; t.classList.add("show");
  clearTimeout(toast._t); toast._t = setTimeout(() => t.classList.remove("show"), ms);
}
function confirmBox(text, okLabel = "OK") {
  const d = $("#confirmDialog"); $("#confirmText").textContent = text; $("#confirmOk").textContent = okLabel;
  d.returnValue = ""; d.showModal();
  return new Promise(res => d.addEventListener("close", () => res(d.returnValue === "ok"), { once: true }));
}
const cssVar = n => getComputedStyle(document.documentElement).getPropertyValue(n).trim();
const localInputValue = (d = new Date()) => toTs(d).replace(" ", "T");

// ───────────────────────── entry forms ─────────────────────────
function mountFields(form) {
  $(".fields", form).append($("#entryFieldsTpl").content.cloneNode(true));
}
function readForm(form) {
  const f = new FormData(form); const errs = [];
  const tsRaw = f.get("ts");
  const e = { ts: tsRaw ? tsRaw.replace("T", " ").slice(0, 16) : "" };
  if (!/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(e.ts)) errs.push("Please enter a date and time.");
  $$("input", form).forEach(i => i.removeAttribute("aria-invalid"));
  for (const [k, , label] of FIELDS) {
    const raw = (f.get(k) || "").trim();
    const v = parseNum(raw);
    if (raw && v === null) { errs.push(`${label}: not a number.`); form.elements[k].setAttribute("aria-invalid", "true"); continue; }
    if (v !== null && (v < LIMITS[k][0] || v > LIMITS[k][1])) { errs.push(`${label} should be between ${LIMITS[k][0]} and ${LIMITS[k][1]}.`); form.elements[k].setAttribute("aria-invalid", "true"); }
    e[k] = v;
  }
  e.workout = f.get("workout") === "yes";
  e.notes = (f.get("notes") || "").trim();
  if (!errs.length && !hasContent(e)) errs.push("Fill in at least one value.");
  const box = $(".form-error", form); box.hidden = !errs.length; box.textContent = errs.join(" ");
  return errs.length ? null : e;
}
function fillForm(form, e) {
  form.elements.ts.value = e ? e.ts.replace(" ", "T") : localInputValue();
  for (const [k] of FIELDS) form.elements[k].value = e && e[k] !== null && e[k] !== undefined ? String(e[k]) : "";
  form.elements.notes.value = e ? e.notes || "" : "";
  $$("input[name=workout]", form).forEach(r => { r.checked = r.value === (e && e.workout ? "yes" : "no"); });
  $(".form-error", form).hidden = true;
  $$("input", form).forEach(i => i.removeAttribute("aria-invalid"));
}

function setupInsert() {
  const form = $("#entryForm"); mountFields(form); fillForm(form, null);
  form.elements.ts.addEventListener("input", () => { tsTouched = true; });
  form.addEventListener("submit", ev => {
    ev.preventDefault();
    const e = readForm(form); if (!e) return;
    e.id = newId();
    store.add(e);
    tsTouched = false; fillForm(form, null);
    const online = store.mode === "local" || (navigator.onLine && auth.account);
    toast(online ? "Saved ✓" : "Saved on this device ✓ — will sync when online");
  });
  $("#undoBtn").addEventListener("click", () => {
    const e = store.undoLast();
    if (e) toast(`Removed entry of ${fDateTime(e.ts)}`);
  });

  const sf = $("#settingsForm");
  const validators = { heightCm: [100, 250], goalKg: [30, 300], milestoneStep: [0, 20], smoothingPct: [1, 100], gapDays: [1, 365] };
  sf.addEventListener("change", ev => {
    const i = ev.target;
    if (i.name === "sex") { store.setSettings({ sex: i.value }); toast("Setting saved"); return; }
    const v = parseNum(i.value); const [lo, hi] = validators[i.name];
    if (v === null || v < lo || v > hi) { i.setAttribute("aria-invalid", "true"); toast(`Use a value between ${lo} and ${hi}.`); return; }
    i.removeAttribute("aria-invalid");
    store.setSettings({ [i.name]: v }); toast("Setting saved");
  });

  $("#signInBtn").addEventListener("click", () => auth.needsInteraction ? auth.reauth() : auth.signIn());
  $("#signOutBtn").addEventListener("click", async () => {
    if (store.pending.length && !(await confirmBox(`${store.pending.length} change(s) have not synced yet and will stay on this device until you sign in again. Sign out anyway?`, "Sign out"))) return;
    auth.signOut();
  });
  $("#exportBtn").addEventListener("click", () => {
    const blob = new Blob([toCSV(store.entries)], { type: "text/csv" });
    const a = document.createElement("a"); a.href = URL.createObjectURL(blob);
    a.download = `weight-log-${toTs(new Date()).slice(0, 10)}.csv`; document.body.append(a); a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  });
  $("#importFile").addEventListener("change", async ev => {
    const file = ev.target.files[0]; ev.target.value = ""; if (!file) return;
    const { entries, warnings } = parseCSV(await file.text());
    if (!entries.length) { toast(warnings[0] || "No entries found in that file.", 4000); return; }
    const known = new Set(store.entries.map(e => e.id));
    const fresh = entries.filter(e => !known.has(e.id));
    if (!fresh.length) { toast("Everything in that file is already in your log."); return; }
    const ok = await confirmBox(`Import ${fresh.length} entr${fresh.length === 1 ? "y" : "ies"} from "${file.name}"?` +
      (warnings.length ? ` (${warnings.length} row(s) skipped.)` : "") + " Rows without a time are set to 08:00.", "Import");
    if (ok) { store.importEntries(fresh); toast(`Imported ${fresh.length} entries ✓`); }
  });
}

function renderSettings() {
  const sf = $("#settingsForm"); const s = store.settings;
  for (const k of ["heightCm", "goalKg", "milestoneStep", "smoothingPct", "gapDays"]) {
    if (document.activeElement !== sf.elements[k]) sf.elements[k].value = s[k];
  }
  sf.elements.sex.value = s.sex || "male";
  const acc = auth.account;
  $("#signInBtn").hidden = !auth.enabled || (!!acc && !auth.needsInteraction);
  $("#signInBtn").textContent = auth.needsInteraction ? "Sign in again" : "Sign in with Microsoft";
  $("#signOutBtn").hidden = !acc;
  $("#accountLine").textContent = !auth.enabled
    ? "Local-only mode: data is stored in this browser only. Add your Microsoft app ID in js/config.js to sync with OneDrive."
    : acc ? `Signed in as ${acc.username}. Data file: OneDrive › Apps › (this app's folder) › ${CONFIG.dataFile}`
          : "Not signed in. Entries are kept on this device until you sign in.";
  $("#undoBtn").disabled = !store.canUndo();
}

// ───────────────────────── sync pill ─────────────────────────
function renderStatus() {
  const p = $("#syncPill"); const n = store.pending.length; const wait = n ? ` · ${n} waiting` : "";
  const map = {
    local: ["Local only", ""], idle: ["…", ""], syncing: ["Syncing…", ""], synced: ["Synced ✓", "ok"],
    offline: ["Offline" + wait, "warn"], "signed-out": [(auth.needsInteraction ? "Sign in again" : "Sign in") + wait, "action"],
    error: ["Sync error" + wait, "err"],
  };
  const [label, cls] = map[store.status] || ["…", ""];
  p.textContent = label; p.className = "pill " + cls;
  p.title = store.statusDetail || (store.lastSync ? `Last synced ${new Date(store.lastSync).toLocaleString()}` : "");
}
$("#syncPill").addEventListener("click", () => {
  if (store.status === "signed-out") return auth.needsInteraction ? auth.reauth() : auth.signIn();
  if (store.status === "error") toast(store.statusDetail || "Sync failed", 4000);
  if (store.mode === "local") { toast("Local-only mode — see Settings"); return; }
  store.sync();
});

// ───────────────────────── data tab ─────────────────────────
function renderData() {
  const entries = withDerived(store.entries, store.settings);
  const trend = new Map(computeTrend(entries, store.settings).map(p => [p.id, p.trend]));
  const pendingIds = new Set(store.pending.map(o => o.type === "upsert" ? o.entry.id : o.id));
  $("#dataCount").textContent = `(${entries.length})`;
  const head = `<thead><tr><th>Date</th><th>Weight</th><th>Trend</th><th>Change</th><th>Waist</th><th>Hips</th><th>Neck</th><th>Biceps L</th><th>Biceps R</th><th>Fat gym</th><th>Fat home</th><th title="US Navy tape estimate">Fat tape</th><th>Waist/ht</th><th>Workout</th><th>Notes</th><th></th></tr></thead>`;
  let prevW = null; const rows = [];
  for (const e of entries) {
    const ch = e.weight !== null && prevW !== null ? e.weight - prevW : null;
    rows.push(`<tr data-id="${esc(e.id)}">
      <td>${pendingIds.has(e.id) ? '<span class="dot-pending" title="Not synced yet"></span>' : ""}${esc(fDateTime(e.ts))}</td>
      <td><b>${fmt(e.weight)}</b></td><td>${trend.has(e.id) ? fmt(trend.get(e.id), 2) : ""}</td>
      <td class="${dirClass(ch)}">${ch === null ? "" : signed(ch)}</td>
      ${MEASURES.map(m => `<td>${fmt(e[m])}</td>`).join("")}<td>${fmt(e.fatGym)}</td><td>${fmt(e.fatHome)}</td><td class="muted">${fmt(e.fatTape)}</td><td>${fmt(e.whtr, 2)}</td>
      <td>${e.workout === true ? "Yes" : e.workout === false ? "No" : ""}</td><td class="notes">${esc(e.notes)}</td>
      <td class="act"><button class="icon-btn" data-edit="${esc(e.id)}" title="Edit" aria-label="Edit entry">✎</button></td></tr>`);
    if (e.weight !== null) prevW = e.weight;
  }
  $("#dataTable").innerHTML = head + "<tbody>" + (rows.reverse().join("") || `<tr><td colspan="17" class="empty">No entries yet.</td></tr>`) + "</tbody>";
}
let editingId = null;
function setupData() {
  const form = $("#editForm"); mountFields(form);
  $("#dataTable").addEventListener("click", ev => {
    const id = ev.target.closest("[data-edit]")?.dataset.edit; if (!id) return;
    const e = store.entries.find(x => x.id === id); if (!e) return;
    editingId = id; fillForm(form, e); $("#editDialog").showModal();
  });
  form.addEventListener("submit", ev => {
    ev.preventDefault();
    const e = readForm(form); if (!e) return;
    e.id = editingId; store.update(e); $("#editDialog").close(); toast("Entry updated ✓");
  });
  $("#editCancel").addEventListener("click", () => $("#editDialog").close());
  $("#editDelete").addEventListener("click", async () => {
    const e = store.entries.find(x => x.id === editingId); $("#editDialog").close();
    if (e && await confirmBox(`Delete the entry of ${fDateTime(e.ts)}?`, "Delete")) { store.remove(e.id); toast("Entry deleted"); }
  });
}

// ───────────────────────── graph tab ─────────────────────────
function fatTile(f) {
  const parts = FAT_SOURCES.filter(k => f && f[k]).map(k => `${FAT_LABEL[k].split(" ")[0]} ${fmt(f[k].v)}%`);
  if (!parts.length) return statTile("Body fat", "–", "no readings yet");
  const main = FAT_SOURCES.find(k => f[k]);
  return statTile("Body fat", `${fmt(f[main].v)}%`, parts.join(" · "));
}
function statTile(k, v, s = "") { return `<div class="stat"><div class="k">${esc(k)}</div><div class="v">${v}</div><div class="s">${s}</div></div>`; }
function renderStats() {
  const st = computeStats(store.entries, store.settings);
  const set = store.settings;
  if (!st.weighIns) { $("#statsGrid").innerHTML = statTile("Trend weight", "–", "No weigh-ins yet"); return; }
  let proj = "–", projSub = "";
  if (st.projection === "reached") { proj = "Reached 🎯"; }
  else if (st.projection === "off") { proj = "–"; projSub = "not on current trend"; }
  else if (typeof st.projection === "number") { proj = fDate(st.projection); projSub = "projected at current pace"; }
  const tiles = [
    statTile("Trend weight", `${fmt(st.trend)} kg`, `last weigh-in ${fmt(st.latestWeight)} kg · ${fDate(st.latestDate).slice(0, 6)}`),
    statTile("This week", st.weekChange === null ? "–" : `${signed(st.weekChange)} kg`, "trend vs 7 days ago"),
    statTile("Pace", st.pacePerWeek === null ? "–" : `${signed(st.pacePerWeek, 2)} kg/wk`, "last 28 days"),
    statTile("To goal", st.toGoal === undefined ? "–" : Math.abs(st.toGoal) < 0.05 ? "0 kg" : `${fmt(Math.abs(st.toGoal))} kg`, `goal ${fmt(set.goalKg)} kg · ${st.toGoal > 0 ? "to lose" : st.toGoal < 0 ? "to gain" : ""}`),
    statTile("Goal date", proj, projSub),
    statTile("BMI", st.bmi ? fmt(st.bmi) : "–", st.bmiCategory),
    statTile("Since first entry", `${signed(st.sinceStart)} kg`, `from ${fmt(st.firstWeight)} kg · ${fDate(st.firstDate)}`),
    statTile("Lowest / highest", `${fmt(st.lowest.w)} / ${fmt(st.highest.w)}`, `${fDate(st.lowest.t)} / ${fDate(st.highest.t)}`),
    statTile("Waist / height", st.whtr ? fmt(st.whtr.v, 2) : "–", st.whtr ? (st.whtr.v < 0.5 ? "below 0.5 (healthy)" : "0.5 or above") + ` · ${fDate(st.whtr.t).slice(0, 6)}` : "needs a waist measurement"),
    fatTile(st.fat),
    statTile("Workouts", `${st.workoutsWeek} <span class="muted" style="font-size:.9rem">this week</span>`, `${st.workoutsMonth} this month`),
  ];
  $("#statsGrid").innerHTML = tiles.join("");
}

// Draws a small label at the right end of horizontal reference lines (goal, milestones).
const refLabels = {
  id: "refLabels",
  afterDatasetsDraw(chart) {
    const { ctx, chartArea, scales } = chart;
    ctx.save(); ctx.font = "600 11px system-ui, sans-serif"; ctx.textAlign = "right"; ctx.textBaseline = "bottom";
    chart.data.datasets.forEach((ds, i) => {
      if (!ds.refLabel || !chart.isDatasetVisible(i)) return;
      const y = scales.y.getPixelForValue(ds.data[0].y);
      if (y < chartArea.top || y > chartArea.bottom) return;
      ctx.fillStyle = ds.refColor; ctx.fillText(ds.refLabel, chartArea.right - 4, y - 2);
    });
    ctx.restore();
  },
};

function baseOptions(xMin, xMax, unit) {
  const text2 = cssVar("--text-2"), grid = cssVar("--grid");
  const span = (xMax - xMin) / DAY;
  return {
    responsive: true, maintainAspectRatio: false, animation: false, normalized: true,
    interaction: { mode: "nearest", axis: "x", intersect: false },
    scales: {
      x: { type: "time", min: xMin, max: xMax, time: { unit: span > 500 ? "month" : span > 120 ? "month" : span > 40 ? "week" : "day",
             displayFormats: { day: "d MMM", week: "d MMM", month: span > 500 ? "MMM yy" : "MMM" }, tooltipFormat: "d MMM yyyy, HH:mm" },
           grid: { display: false }, border: { color: grid }, ticks: { color: text2, maxRotation: 0, autoSkipPadding: 12 } },
      y: { grid: { color: grid }, border: { display: false }, ticks: { color: text2, callback: v => `${+v.toFixed(1)}${unit}` } },
    },
    plugins: {
      legend: { position: "bottom", labels: { color: text2, usePointStyle: true, boxWidth: 8, boxHeight: 8, filter: it => !it.text.startsWith("_") } },
      tooltip: { filter: it => !it.dataset.label.startsWith("_") && it.dataset.label !== "Goal",
                 callbacks: { label: c => ` ${c.dataset.label}: ${c.parsed.y.toFixed(c.dataset.dp ?? 1)}${unit}` } },
    },
  };
}

function renderWeightChart(entries, [x0, x1]) {
  const s = store.settings;
  const trendAll = computeTrend(entries, s);
  const inRange = trendAll.filter(p => p.t >= x0 && p.t <= x1);
  $("#weightEmpty").hidden = !!inRange.length;
  charts.weight?.destroy(); charts.weight = null;
  if (!inRange.length) return;

  // trend line with breaks between segments; include one point before/after range so it reaches the edges
  const i0 = Math.max(trendAll.indexOf(inRange[0]) - 1, 0), i1 = Math.min(trendAll.indexOf(inRange[inRange.length - 1]) + 1, trendAll.length - 1);
  const tPts = []; let seg = null;
  for (const p of trendAll.slice(i0, i1 + 1)) {
    if (seg !== null && p.segment !== seg) tPts.push({ x: p.t - 1, y: null });
    tPts.push({ x: p.t, y: p.trend }); seg = p.segment;
  }
  const ys = inRange.map(p => p.w).concat(inRange.map(p => p.trend));
  let lo = Math.min(...ys), hi = Math.max(...ys);
  const goal = s.goalKg;
  const showGoal = Number.isFinite(goal) && goal > 0;
  if (showGoal) { lo = Math.min(lo, goal); hi = Math.max(hi, goal); }
  const pad = Math.max((hi - lo) * 0.08, 0.4);

  const datasets = [
    { label: "Weigh-ins", data: inRange.map(p => ({ x: p.t, y: p.w })), showLine: false,
      pointRadius: 4, pointHoverRadius: 6, pointBackgroundColor: cssVar("--c-weighin") + "99", pointBorderColor: cssVar("--surface"), pointBorderWidth: 1, borderColor: cssVar("--c-weighin"), backgroundColor: cssVar("--c-weighin"), order: 3 },
    { label: "Trend", data: tPts, borderColor: cssVar("--c-trend"), backgroundColor: cssVar("--c-trend"), borderWidth: 2.5, pointRadius: 0, pointHoverRadius: 4,
      tension: 0.25, spanGaps: false, dp: 2, order: 1 },
  ];
  if (s.showLinear && inRange.length >= 2) {
    const fit = linearFit(inRange.map(p => ({ x: p.t, y: p.w })));
    if (fit) {
      const a = inRange[0].t, b = inRange[inRange.length - 1].t;
      datasets.push({ label: "Straight trend", data: [{ x: a, y: fit.intercept + fit.slope * a }, { x: b, y: fit.intercept + fit.slope * b }],
        borderColor: cssVar("--c-linear"), backgroundColor: cssVar("--c-linear"), borderWidth: 2, borderDash: [6, 4], pointRadius: 0, pointHoverRadius: 0, order: 2 });
    }
  }
  if (showGoal) {
    datasets.push({ label: "Goal", data: [{ x: x0, y: goal }, { x: x1, y: goal }], borderColor: cssVar("--c-goal"), backgroundColor: cssVar("--c-goal"),
      borderWidth: 2, borderDash: [8, 5], pointRadius: 0, pointHoverRadius: 0, refLabel: `Goal ${fmt(goal)} kg`, refColor: cssVar("--c-goal"), order: 4 });
    // milestones between goal and current trend
    const step = s.milestoneStep; const cur = trendAll[trendAll.length - 1].trend;
    if (step > 0) {
      const dir = cur >= goal ? 1 : -1;
      for (let k = 1; k < 200; k++) {
        const m = goal + dir * step * k;
        if (dir > 0 ? m > cur + 1e-9 : m < cur - 1e-9) break;
        datasets.push({ label: "_m" + k, data: [{ x: x0, y: m }, { x: x1, y: m }], borderColor: cssVar("--c-mile"), borderWidth: 1, borderDash: [2, 4],
          pointRadius: 0, pointHoverRadius: 0, refLabel: `${+m.toFixed(1)}`, refColor: cssVar("--text-2"), order: 5 });
      }
    }
  }
  const opt = baseOptions(x0, x1, " kg");
  opt.scales.y.min = Math.floor((lo - pad) * 2) / 2; opt.scales.y.max = Math.ceil((hi + pad) * 2) / 2;
  opt.scales.y.ticks.callback = v => `${+v.toFixed(1)}`;
  charts.weight = new Chart($("#weightChart"), { type: "line", data: { datasets }, options: opt, plugins: [refLabels] });
}

function renderMeasCharts(entries, [x0, x1]) {
  const s = store.settings; const show = { waist: true, hips: true, neck: true, bicepsL: true, bicepsR: true, ...(s.measShow || {}) };
  const inR = entries.filter(e => { const t = tsToDate(e.ts).getTime(); return t >= x0 && t <= x1; });
  // checkboxes
  $("#measChecks").innerHTML = MEASURES.map(m => `<label class="check"><input type="checkbox" data-meas="${m}" ${show[m] ? "checked" : ""}>
     <span class="sw" style="background:${cssVar(MEAS_COLOR[m])}"></span>${MEAS_LABEL[m]}</label>`).join("");
  const sets = MEASURES.filter(m => show[m]).map(m => ({
    label: MEAS_LABEL[m], data: inR.filter(e => e[m] != null).map(e => ({ x: tsToDate(e.ts).getTime(), y: e[m] })),
    borderColor: cssVar(MEAS_COLOR[m]), backgroundColor: cssVar(MEAS_COLOR[m]), borderWidth: 2, pointRadius: 4, pointHoverRadius: 6,
    pointBorderColor: cssVar("--surface"), pointBorderWidth: 1, tension: 0.2, spanGaps: true,
  })).filter(d => d.data.length);
  charts.meas?.destroy(); charts.meas = null;
  $("#measEmpty").hidden = !!sets.length;
  $("#measChart").parentElement.hidden = !sets.length;
  if (sets.length) charts.meas = new Chart($("#measChart"), { type: "line", data: { datasets: sets }, options: baseOptions(x0, x1, " cm") });

  const der = withDerived(entries, s).filter(e => { const t = tsToDate(e.ts).getTime(); return t >= x0 && t <= x1; });
  const fatSets = FAT_SOURCES.map(k => ({
    label: FAT_LABEL[k], data: der.filter(e => e[k] != null).map(e => ({ x: tsToDate(e.ts).getTime(), y: e[k] })),
    borderColor: cssVar(FAT_COLOR[k]), backgroundColor: cssVar(FAT_COLOR[k]), borderWidth: 2, pointRadius: 4, pointHoverRadius: 6,
    pointBorderColor: cssVar("--surface"), pointBorderWidth: 1, tension: 0.2, spanGaps: true, borderDash: k === "fatTape" ? [5, 4] : [],
  })).filter(d => d.data.length);
  charts.fat?.destroy(); charts.fat = null;
  $("#fatEmpty").hidden = !!fatSets.length; $("#fatChart").parentElement.hidden = !fatSets.length;
  if (fatSets.length) {
    const o = baseOptions(x0, x1, "%"); o.plugins.legend.display = fatSets.length > 1;
    charts.fat = new Chart($("#fatChart"), { type: "line", data: { datasets: fatSets }, options: o });
  }
}

function renderWeekly(entries, [x0, x1]) {
  const weeks = weeklySummary(withDerived(entries, store.settings)).filter(w => { const t = new Date(w.week + "T00:00").getTime(); return t + 7 * DAY > x0 && t <= x1; });
  const head = `<thead><tr><th>Week of</th><th>Avg weight</th><th>Change</th><th>Weigh-ins</th><th>Workouts</th><th>Waist</th><th>Hips</th><th>Neck</th><th>Biceps L</th><th>Biceps R</th><th>Fat gym</th><th>Fat home</th><th>Fat tape</th></tr></thead>`;
  const rows = weeks.map(w => `<tr><td>${fDate(new Date(w.week + "T00:00").getTime())}</td><td><b>${fmt(w.avg)}</b></td>
    <td class="${dirClass(w.change)}">${w.change === null ? "" : signed(w.change)}</td><td>${w.n || ""}</td><td>${w.workouts || ""}</td>
    ${MEASURES.map(m => `<td>${fmt(w[m])}</td>`).join("")}<td>${fmt(w.fatGym)}</td><td>${fmt(w.fatHome)}</td><td>${fmt(w.fatTape)}</td></tr>`);
  $("#weeklyTable").innerHTML = head + "<tbody>" + (rows.join("") || `<tr><td colspan="13" class="empty">No entries in this date range.</td></tr>`) + "</tbody>";
}

function renderGraph() {
  const s = store.settings; const entries = store.entries;
  $$("#rangeSeg button").forEach(b => b.classList.toggle("on", b.dataset.range === s.range));
  $("#customRange").hidden = s.range !== "custom";
  if (s.range === "custom") {
    const [a, b] = resolveRange(s, entries);
    if (document.activeElement !== $("#rangeStart")) $("#rangeStart").value = s.rangeStart || toTs(new Date(a)).slice(0, 10);
    if (document.activeElement !== $("#rangeEnd")) $("#rangeEnd").value = s.rangeEnd || toTs(new Date(b)).slice(0, 10);
  }
  $("#linearToggle").checked = !!s.showLinear;
  const range = resolveRange(s, entries);
  renderStats();
  renderWeightChart(entries, range);
  renderMeasCharts(entries, range);
  renderWeekly(entries, range);
}
function setupGraph() {
  $("#rangeSeg").addEventListener("click", ev => {
    const r = ev.target.closest("button")?.dataset.range; if (!r) return;
    const patch = { range: r };
    if (r === "custom" && !store.settings.rangeStart) {
      const [a, b] = resolveRange({ ...store.settings, range: "90d" }, store.entries);
      patch.rangeStart = toTs(new Date(a)).slice(0, 10); patch.rangeEnd = toTs(new Date(b)).slice(0, 10);
    }
    store.setSettings(patch);
  });
  $("#rangeStart").addEventListener("change", e => store.setSettings({ rangeStart: e.target.value }));
  $("#rangeEnd").addEventListener("change", e => store.setSettings({ rangeEnd: e.target.value }));
  $("#linearToggle").addEventListener("change", e => store.setSettings({ showLinear: e.target.checked }));
  $("#measChecks").addEventListener("change", e => {
    const m = e.target.dataset.meas; if (!m) return;
    store.setSettings({ measShow: { ...store.settings.measShow, [m]: e.target.checked } });
  });
}

// ───────────────────────── tabs & lifecycle ─────────────────────────
function showTab(name) {
  currentTab = name;
  $$(".tabs button").forEach(b => b.setAttribute("aria-selected", String(b.dataset.tab === name)));
  $$(".tab").forEach(t => { t.hidden = t.id !== "tab-" + name; });
  if (name === "insert" && !tsTouched) $("#entryForm").elements.ts.value = localInputValue();
  try { sessionStorage.setItem("wt.tab", name); } catch { /* ignore */ }
  render();
}
function render() {
  renderSettings(); renderStatus();
  if (currentTab === "data") renderData();
  if (currentTab === "graph") renderGraph();
}

async function main() {
  setupInsert(); setupData(); setupGraph();
  $$(".tabs button").forEach(b => b.addEventListener("click", () => showTab(b.dataset.tab)));
  store.addEventListener("change", render);
  store.addEventListener("status", () => { renderStatus(); renderSettings(); });
  matchMedia("(prefers-color-scheme: dark)").addEventListener?.("change", render);
  let saved = "insert"; try { saved = sessionStorage.getItem("wt.tab") || "insert"; } catch { /* ignore */ }
  showTab(["insert", "data", "graph"].includes(saved) ? saved : "insert");

  try { await auth.init(); } catch (e) { console.error(e); toast("Microsoft sign-in could not start: " + e.message, 5000); }
  if (auth.error) toast("Sign-in did not complete. Try again.", 4000);
  render();
  store.sync();
  addEventListener("online", () => store.sync());
  addEventListener("offline", () => store.sync());
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") { store.sync(); if (currentTab === "insert" && !tsTouched) $("#entryForm").elements.ts.value = localInputValue(); }
  });
  setInterval(() => { if (document.visibilityState === "visible") store.sync(); }, 5 * 60 * 1000);

  if ("serviceWorker" in navigator && location.protocol === "https:") {
    navigator.serviceWorker.register("sw.js").catch(e => console.warn("SW registration failed", e));
  }
}
main();
