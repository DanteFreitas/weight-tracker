// Pure data logic: CSV, trend, statistics. No DOM, no network.

export const FIELDS = [
  // key, csv header, label, unit
  ["weight", "weight_kg", "Weight", "kg"],
  ["waist", "waist_cm", "Waist", "cm"],
  ["hips", "hips_cm", "Hips", "cm"],
  ["neck", "neck_cm", "Neck", "cm"],
  ["bicepsL", "biceps_left_cm", "Biceps L", "cm"],
  ["bicepsR", "biceps_right_cm", "Biceps R", "cm"],
  ["fatGym", "fat_gym_pct", "Body fat (gym)", "%"],
  ["fatHome", "fat_home_pct", "Body fat (home)", "%"],
];
export const MEASURES = ["waist", "hips", "neck", "bicepsL", "bicepsR"];
export const FAT_SOURCES = ["fatGym", "fatHome", "fatTape"];
const HEADER = ["timestamp", ...FIELDS.map(f => f[1]), "workout", "notes", "id"];

export const DEFAULT_SETTINGS = {
  heightCm: 185,
  goalKg: 66,
  milestoneStep: 1,
  sex: "male",           // for the tape (US Navy) body-fat formula
  smoothingPct: 10,
  gapDays: 14,
  showLinear: false,
  range: "90d",          // 30d | 90d | 180d | 365d | all | custom
  rangeStart: "",        // YYYY-MM-DD (custom)
  rangeEnd: "",
  measShow: { waist: true, hips: true, neck: true, bicepsL: true, bicepsR: true },
  updatedAt: 0,
};

const DAY = 86400000;

// ---------- dates ----------
export const pad = n => String(n).padStart(2, "0");
export function toTs(d) {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
export function tsToDate(ts) {
  const m = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})/.exec(ts);
  return m ? new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]) : new Date(NaN);
}
/** Accepts 2026-12-04 08:00, 2026-12-04T08:00, 2026-12-04, 04/12/2026 [08:00]. */
export function parseTimestamp(s, defaultTime = "08:00") {
  s = String(s || "").trim();
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[ T](\d{1,2}):(\d{2}))?/.exec(s);
  let y, mo, d, h, mi;
  if (m) { [, y, mo, d, h, mi] = m; }
  else {
    m = /^(\d{1,2})[/.](\d{1,2})[/.](\d{4})(?:[ T](\d{1,2}):(\d{2}))?/.exec(s);
    if (!m) return null;
    [, d, mo, y, h, mi] = m;
  }
  if (h === undefined) [h, mi] = defaultTime.split(":");
  const dt = new Date(+y, +mo - 1, +d, +h, +mi);
  if (isNaN(dt) || dt.getMonth() !== +mo - 1) return null;
  return toTs(dt);
}

// ---------- numbers ----------
export function parseNum(v) {
  if (v === null || v === undefined) return null;
  const s = String(v).trim().replace(/\s/g, "").replace(",", ".");
  if (s === "") return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}
export function fmt(n, dp = 1) {
  return n === null || n === undefined || !Number.isFinite(n) ? "" : n.toFixed(dp);
}

// ---------- ids ----------
export function hashId(str) {
  let h1 = 0x811c9dc5, h2 = 0x1234567;
  for (let i = 0; i < str.length; i++) {
    const c = str.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 16777619) >>> 0;
    h2 = Math.imul(h2 ^ c, 2246822519) >>> 0;
  }
  return "e" + h1.toString(36) + h2.toString(36);
}
export function newId() {
  const r = (globalThis.crypto && crypto.randomUUID) ? crypto.randomUUID().replace(/-/g, "").slice(0, 12)
    : Math.random().toString(36).slice(2, 14);
  return "e" + r;
}

// ---------- CSV ----------
function splitCSV(text, delim) {
  const rows = []; let row = []; let cur = ""; let q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"') { if (text[i + 1] === '"') { cur += '"'; i++; } else q = false; }
      else cur += c;
    } else if (c === '"') q = true;
    else if (c === delim) { row.push(cur); cur = ""; }
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(cur); rows.push(row); row = []; cur = "";
    } else cur += c;
  }
  if (cur !== "" || row.length) { row.push(cur); rows.push(row); }
  return rows.filter(r => r.some(x => x.trim() !== ""));
}

const ALIASES = {
  timestamp: ["timestamp", "date", "datetime", "date_time", "time"],
  weight: ["weight_kg", "weight", "poids"],
  waist: ["waist_cm", "waist"], hips: ["hips_cm", "hips", "hip"], neck: ["neck_cm", "neck"],
  bicepsL: ["biceps_left_cm", "biceps_l", "biceps_left", "bicepsl"],
  bicepsR: ["biceps_right_cm", "biceps_r", "biceps_right", "bicepsr"],
  fatGym: ["fat_gym_pct", "fat_pct", "fat", "fat%", "body_fat", "bodyfat"],   // old single fat column = gym scale
  fatHome: ["fat_home_pct", "fat_home"],
  workout: ["workout"], notes: ["notes", "note"], id: ["id"],
};

/** Returns { entries, warnings }. Tolerates ; or , or tab, decimal commas, date-only rows. */
export function parseCSV(text, { defaultTime = "08:00" } = {}) {
  text = String(text || "").replace(/^﻿/, "");
  const first = text.split(/\r?\n/, 1)[0] || "";
  const count = ch => first.split(ch).length - 1;
  const delim = [";", "\t", ","].sort((a, b) => count(b) - count(a))[0];
  const rows = splitCSV(text, count(delim) ? delim : ",");
  const warnings = [];
  if (!rows.length) return { entries: [], warnings };
  const head = rows[0].map(h => h.trim().toLowerCase().replace(/\s+/g, "_"));
  const col = {};
  for (const [key, names] of Object.entries(ALIASES)) {
    const i = head.findIndex(h => names.includes(h));
    if (i >= 0) col[key] = i;
  }
  if (col.timestamp === undefined) { warnings.push("No date/timestamp column found."); return { entries: [], warnings }; }
  const entries = [];
  rows.slice(1).forEach((r, idx) => {
    const ts = parseTimestamp(r[col.timestamp], defaultTime);
    if (!ts) { warnings.push(`Row ${idx + 2}: unreadable date "${r[col.timestamp]}" - skipped.`); return; }
    const e = { ts };
    for (const [k] of FIELDS) e[k] = col[k] !== undefined ? parseNum(r[col[k]]) : null;
    const w = col.workout !== undefined ? String(r[col.workout] || "").trim().toLowerCase() : "";
    e.workout = ["yes", "y", "1", "true", "oui"].includes(w) ? true : ["no", "n", "0", "false", "non"].includes(w) ? false : null;
    e.notes = col.notes !== undefined ? (r[col.notes] || "").trim() : "";
    const id = col.id !== undefined ? (r[col.id] || "").trim() : "";
    e.id = id || hashId(ts + "|" + FIELDS.map(([k]) => e[k]).join("|"));
    entries.push(e);
  });
  return { entries: sortEntries(dedupe(entries)), warnings };
}

function dedupe(entries) {
  const m = new Map(); for (const e of entries) m.set(e.id, e); return [...m.values()];
}
export const sortEntries = es => es.slice().sort((a, b) => a.ts < b.ts ? -1 : a.ts > b.ts ? 1 : 0);

const q = v => /[",\n\r]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v;
export function toCSV(entries) {
  const lines = [HEADER.join(",")];
  for (const e of sortEntries(entries)) {
    lines.push([
      e.ts, ...FIELDS.map(([k]) => e[k] === null || e[k] === undefined ? "" : String(+e[k].toFixed(2))),
      e.workout === true ? "yes" : e.workout === false ? "no" : "", q(e.notes || ""), e.id,
    ].join(","));
  }
  return lines.join("\r\n") + "\r\n";
}

// ---------- operations (offline queue) ----------
export function applyOps(entries, ops) {
  const m = new Map(entries.map(e => [e.id, e]));
  for (const op of ops) {
    if (op.type === "upsert") m.set(op.entry.id, op.entry);
    else if (op.type === "delete") m.delete(op.id);
  }
  return sortEntries([...m.values()]);
}

/** Entry has at least one recorded value. */
export function hasContent(e) {
  return FIELDS.some(([k]) => e[k] !== null && e[k] !== undefined) || e.workout === true || !!(e.notes && e.notes.trim());
}

// ---------- trend ----------
/** Exponentially smoothed trend (Hacker's Diet style), time-aware, restarts after long gaps.
 *  Returns array of {id, t (ms), w, trend, segment}. */
export function computeTrend(entries, { smoothingPct = 10, gapDays = 14 } = {}) {
  const a = Math.min(Math.max(smoothingPct, 1), 100) / 100;
  const out = []; let prev = null; let seg = 0;
  const pts = sortEntries(entries).filter(e => e.weight !== null && e.weight !== undefined)
    .map(e => ({ e, t: tsToDate(e.ts).getTime() }));
  pts.forEach(({ e, t }, i) => {
    let trend;
    if (!prev || (t - prev.t) / DAY > gapDays) {
      if (prev) seg++;
      // seed a new segment with the mean of its first 7 days (avoids a fake slope from one reading)
      const seedPts = [];
      for (let j = i; j < pts.length && pts[j].t - t <= 7 * DAY; j++) {
        if (j > i && (pts[j].t - pts[j - 1].t) / DAY > gapDays) break;
        seedPts.push(pts[j].e.weight);
      }
      trend = seedPts.reduce((x, y) => x + y, 0) / seedPts.length;
    } else {
      const days = Math.max((t - prev.t) / DAY, 0);
      const k = 1 - Math.pow(1 - a, days);   // one day = one smoothing step
      trend = prev.trend + k * (e.weight - prev.trend);
    }
    prev = { id: e.id, t, w: e.weight, trend, segment: seg };
    out.push(prev);
  });
  return out;
}

export function linearFit(points) { // points: [{x,y}]
  const n = points.length; if (n < 2) return null;
  let sx = 0, sy = 0, sxx = 0, sxy = 0;
  for (const p of points) { sx += p.x; sy += p.y; sxx += p.x * p.x; sxy += p.x * p.y; }
  const den = n * sxx - sx * sx; if (!den) return null;
  const slope = (n * sxy - sx * sy) / den;
  return { slope, intercept: (sy - slope * sx) / n };
}

// ---------- tape measurements ----------
/** US Navy circumference formula (inches inside). Returns body fat % or null. */
export function navyBodyFat({ waist, neck, hips }, heightCm, sex = "male") {
  const inch = v => v / 2.54;
  if (!waist || !neck || !heightCm) return null;
  let bf;
  if (sex === "female") {
    if (!hips || waist + hips - neck <= 0) return null;
    bf = 163.205 * Math.log10(inch(waist + hips - neck)) - 97.684 * Math.log10(inch(heightCm)) - 78.387;
  } else {
    if (waist - neck <= 0) return null;
    bf = 86.010 * Math.log10(inch(waist - neck)) - 70.041 * Math.log10(inch(heightCm)) + 36.76;
  }
  return Number.isFinite(bf) && bf > 0 && bf < 75 ? bf : null;
}
/** Adds derived fields to each entry: fatTape (needs waist on the entry; neck and hips carried
 *  forward from the latest earlier measurement, since they change slowly) and whtr. */
export function withDerived(entries, settings) {
  const s = { ...DEFAULT_SETTINGS, ...settings };
  let neck = null, hips = null;
  return sortEntries(entries).map(e => {
    if (e.neck != null) neck = e.neck;
    if (e.hips != null) hips = e.hips;
    const d = { ...e, fatTape: null, whtr: null };
    if (e.waist != null) {
      d.fatTape = navyBodyFat({ waist: e.waist, neck, hips }, s.heightCm, s.sex);
      d.whtr = s.heightCm ? e.waist / s.heightCm : null;
    }
    return d;
  });
}

// ---------- stats ----------
export function bmiCategory(b) {
  if (b === null || !Number.isFinite(b)) return "";
  return b < 18.5 ? "Underweight" : b < 25 ? "Healthy range" : b < 30 ? "Overweight" : "Obese";
}
function startOfWeek(d) { // Monday
  const x = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  x.setDate(x.getDate() - ((x.getDay() + 6) % 7));
  return x;
}

export function computeStats(entries, settings, now = new Date()) {
  const s = { ...DEFAULT_SETTINGS, ...settings };
  const tr = computeTrend(entries, s);
  const res = { count: entries.length, weighIns: tr.length };
  if (!tr.length) return res;
  const last = tr[tr.length - 1], first = tr[0];
  res.latestWeight = last.w; res.latestDate = last.t;
  res.trend = last.trend;
  res.sinceStart = last.w - first.w; res.firstDate = first.t; res.firstWeight = first.w;
  // trend value ~7 days ago (latest point at or before latest-7d, same segment)
  const weekAgo = [...tr].reverse().find(p => p.t <= last.t - 7 * DAY && p.segment === last.segment);
  res.weekChange = weekAgo ? last.trend - weekAgo.trend : null;
  // pace: regression of trend over last 28 days
  const recent = tr.filter(p => p.t >= last.t - 28 * DAY && p.segment === last.segment);
  const span = recent.length ? (recent[recent.length - 1].t - recent[0].t) / DAY : 0;
  const fit = recent.length >= 3 && span >= 7 ? linearFit(recent.map(p => ({ x: p.t / DAY, y: p.trend }))) : null;
  res.pacePerWeek = fit ? fit.slope * 7 : null;
  res.bmi = s.heightCm ? last.w / Math.pow(s.heightCm / 100, 2) : null;
  res.bmiCategory = bmiCategory(res.bmi);
  if (Number.isFinite(s.goalKg) && s.goalKg) {
    res.toGoal = last.trend - s.goalKg;               // + means above goal
    if (Math.abs(res.toGoal) < 0.05) res.projection = "reached";
    else if (res.pacePerWeek && Math.sign(res.pacePerWeek) === -Math.sign(res.toGoal) && Math.abs(res.pacePerWeek) >= 0.01) {
      res.projection = last.t + Math.abs(res.toGoal / res.pacePerWeek) * 7 * DAY;
    } else res.projection = "off";
  }
  let lo = tr[0], hi = tr[0];
  for (const p of tr) { if (p.w < lo.w) lo = p; if (p.w > hi.w) hi = p; }
  res.lowest = lo; res.highest = hi;
  const der = withDerived(entries, s);
  const lastOf = k => { for (let i = der.length - 1; i >= 0; i--) if (der[i][k] != null) return { v: der[i][k], t: tsToDate(der[i].ts).getTime() }; return null; };
  res.whtr = lastOf("whtr");
  res.fat = { fatGym: lastOf("fatGym"), fatHome: lastOf("fatHome"), fatTape: lastOf("fatTape") };
  const wk = startOfWeek(now).getTime(), mo = new Date(now.getFullYear(), now.getMonth(), 1).getTime();
  const days = set => new Set(entries.filter(e => e.workout === true && tsToDate(e.ts).getTime() >= set).map(e => e.ts.slice(0, 10))).size;
  res.workoutsWeek = days(wk); res.workoutsMonth = days(mo);
  return res;
}

/** Weekly summary, newest first. */
export function weeklySummary(entries) {
  const weeks = new Map();
  for (const e of sortEntries(entries)) {
    const d = tsToDate(e.ts); const k = toTs(startOfWeek(d)).slice(0, 10);
    if (!weeks.has(k)) weeks.set(k, { week: k, weights: [], workoutDays: new Set(), latest: {} });
    const w = weeks.get(k);
    if (e.weight !== null && e.weight !== undefined) w.weights.push(e.weight);
    if (e.workout === true) w.workoutDays.add(e.ts.slice(0, 10));
    for (const m of [...MEASURES, "fatGym", "fatHome", "fatTape"]) if (e[m] !== null && e[m] !== undefined) w.latest[m] = e[m];
  }
  const list = [...weeks.values()].sort((a, b) => a.week < b.week ? -1 : 1);
  let prevAvg = null;
  const out = list.map(w => {
    const avg = w.weights.length ? w.weights.reduce((x, y) => x + y, 0) / w.weights.length : null;
    const row = { week: w.week, avg, n: w.weights.length, change: avg !== null && prevAvg !== null ? avg - prevAvg : null,
      workouts: w.workoutDays.size, ...w.latest };
    if (avg !== null) prevAvg = avg;
    return row;
  });
  return out.reverse();
}

/** Resolve chart range to [startMs, endMs]. */
export function resolveRange(settings, entries, now = new Date()) {
  const s = { ...DEFAULT_SETTINGS, ...settings };
  const end = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59).getTime();
  const days = { "30d": 30, "90d": 90, "180d": 180, "365d": 365 }[s.range];
  if (days) return [end - days * DAY, end];
  if (s.range === "all") {
    const first = entries.length ? tsToDate(sortEntries(entries)[0].ts).getTime() : end - 90 * DAY;
    const lastE = entries.length ? tsToDate(sortEntries(entries)[entries.length - 1].ts).getTime() : end;
    return [first - DAY, Math.max(lastE, end)];
  }
  // custom
  const st = s.rangeStart ? new Date(s.rangeStart + "T00:00").getTime() : end - 90 * DAY;
  const en = s.rangeEnd ? new Date(s.rangeEnd + "T23:59").getTime() : end;
  return st <= en ? [st, en] : [en, st];
}
