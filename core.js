// Pure logic: CSV parsing, material matching, edge resolution, checks, export rows.
// No DOM access, so it can be tested in Node.
import { parseMakeup, resolveSpray, surfaceFor, partSurfaces, surfacesIn, sprayLabel, sprayForm, coreKey } from "./spray.js";

export const EDGE_NAMES = ["L1", "L2", "W1", "W2"];
// CabinetSense banding order is Bottom, Top, Left, Right -> L1, L2, W1, W2
export const TAPES = [
  { v: "0", label: "None" },
  { v: "0.4", label: "0.4 prep tape" },
  { v: "0.6", label: "0.6 veneer" },
  { v: "1", label: "1 ABS" },
  { v: "2", label: "2 ABS" },
  { v: "scribe", label: "Scribe (no tape)" },
];
// Scribe: an edge left raw for scribing on site. Not a CWorkshop code; exports blank like None.
export const SCRIBE = "scribe";
// CabinetSense codes that mean scribe: X, or the word itself.
export const isScribeCode = code => /^(X|SCR|SCRIBE)$/i.test(code || "");
export const hasTape = v => v != null && v !== "0" && v !== SCRIBE;
export const XLSX_HEADERS = ["Decor code", "Thickness", "Length", "Width", "Quantity", "Description", "L1", "L2", "W1", "W2", "Edge finish", "Customer note"];
const HIDDEN_PART = /\b(back|support|suport|rail|batten|cleat|noggin|stretcher|spacer|filler support)\b/i;

/* ---------- CSV ---------- */
export function parseCSV(text) {
  const rows = []; let row = [], f = "", q = false;
  text = text.replace(/^﻿/, "");
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"') { if (text[i + 1] === '"') { f += '"'; i++; } else q = false; } else f += c; }
    else if (c === '"') q = true;
    else if (c === ",") { row.push(f); f = ""; }
    else if (c === "\n" || c === "\r") { if (c === "\r" && text[i + 1] === "\n") i++; row.push(f); rows.push(row); row = []; f = ""; }
    else f += c;
  }
  if (f !== "" || row.length) { row.push(f); rows.push(row); }
  return rows.filter(r => r.some(v => v.trim() !== ""));
}

export function readParts(text) {
  const rows = parseCSV(text);
  if (!rows.length) throw new Error("The file is empty.");
  const h = rows[0].map(s => s.trim().toLowerCase());
  const col = (...names) => { for (const n of names) { const i = h.indexOf(n.toLowerCase()); if (i >= 0) return i; } return -1; };
  const C = {
    sub: col("Sub-Assembly"), desc: col("Description"), qty: col("Copies", "Quantity", "Qty"),
    t: col("Thickness"), w: col("Width"), l: col("Length(w/Grain)", "Length"),
    mat: col("Material Name"), rot: col("Can Rotate"), model: col("Model"),
    eb: [col("EB Bottom"), col("EB Top"), col("EB Left"), col("EB Right")], band: col("Banding"),
  };
  const need = { Description: C.desc, Copies: C.qty, Thickness: C.t, Width: C.w, "Length(w/Grain)": C.l, "Material Name": C.mat };
  const miss = Object.entries(need).filter(([, i]) => i < 0).map(([n]) => n);
  if (miss.length) throw new Error("This doesn't look like a CabinetSense cutlist. Missing column: " + miss.join(", ") + ".");

  const parts = [], seen = new Map();
  rows.slice(1).forEach(r => {
    const g = i => (i >= 0 ? (r[i] ?? "").trim() : "");
    let letters;
    if (C.eb.every(i => i >= 0)) letters = C.eb.map(i => g(i));
    else if (C.band >= 0) letters = g(C.band).split("-").map(s => s.trim()).concat(["", "", "", ""]).slice(0, 4);
    else letters = ["", "", "", ""];
    letters = letters.map(e => (e === "0" || e === "-" || e === "*" ? "" : e.toUpperCase()));
    const raw = { t: parseFloat(g(C.t)), l: parseFloat(g(C.l)), w: parseFloat(g(C.w)) };
    const sub = g(C.sub), desc = g(C.desc);
    const cab = sub && sub !== desc ? sub : "", name = desc || sub || "Part", mat = g(C.mat);
    // Id from what the part is, not where it sits in the file, so saved edits survive a re-export.
    // Quantity is left out on purpose. Identical parts get -1, -2...
    const base = "p" + hash(JSON.stringify([cab, name, mat, raw.t, raw.l, raw.w, ...letters]));
    const n = seen.get(base) || 0; seen.set(base, n + 1);
    parts.push({
      id: n ? base + "-" + n : base,
      cab,
      name,
      // A blank, zero or odd quantity counts as 1 here, but blocks the order until it's settled.
      qty: goodQty(g(C.qty)) ? parseFloat(g(C.qty)) : 1,
      ...(goodQty(g(C.qty)) ? {} : { badQty: g(C.qty) || "blank" }),
      raw,
      t: round(raw.t), l: round(raw.l), w: round(raw.w),
      mat,
      makeup: parseMakeup(mat),
      grain: g(C.rot).toLowerCase() === "no",
      letters,
      model: g(C.model),
    });
  });
  return parts;
}
const goodQty = s => /^\d+(\.0+)?$/.test(s) && parseFloat(s) > 0;
export const qtyUnsettled = (p, job) => !!p.badQty && !job.over[p.id]?.qtyOk;
// cyrb53: a small 53-bit string hash, written out in base 36 (letters and digits only).
function hash(str) {
  let h1 = 0xdeadbeef, h2 = 0x41c6ce57;
  for (let i = 0; i < str.length; i++) { const c = str.charCodeAt(i); h1 = Math.imul(h1 ^ c, 2654435761); h2 = Math.imul(h2 ^ c, 1597334677); }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
}
const round = n => (isFinite(n) ? Math.round(n) : NaN);
export const roundedCount = parts => parts.reduce((n, p) => n + ["t", "l", "w"].filter(k => isFinite(p.raw[k]) && Math.abs(p.raw[k] - p[k]) > 0.001).length, 0);

export const matKey = p => p.mat + "|" + p.t;

/* ---------- Material matching ---------- */
const norm = s => s.toUpperCase().replace(/[\s_]+/g, "-").replace(/[^A-Z0-9-]/g, "");
// Suggest a catalogue code for a CabinetSense material name: the longest catalogue
// code that the normalised name starts with, ending at a separator.
export function suggestMaterial(name, catalogue) {
  const n = norm(name);
  if (!n) return null;
  let best = null;
  for (const d of catalogue) {
    const c = norm(d.code);
    if (c.length < 3) continue;
    if (n === c || n.startsWith(c + "-")) { if (!best || c.length > norm(best.code).length) best = d; }
  }
  return best;
}

// Fill in boards that aren't matched yet, in place. A name like "blush+mdf" matches nothing in the
// catalogue, so a sprayed part takes the board last chosen for the same core and thickness.
// Those are worked out again each time, because changing a surface to "not sprayed" undoes them.
export function autoMatch(parts, maps, job, catalogue) {
  maps.core ||= {};
  for (const p of parts) {
    const m = maps.mat[matKey(p)], ck = coreKey(p, job);
    if (m?.code && m.auto !== "core" && ck && !maps.core[ck]) maps.core[ck] = m.code;
  }
  for (const p of parts) {
    const k = matKey(p), m = maps.mat[k];
    if (m?.skip || (m?.code && m.auto !== "core")) continue;
    const named = catalogue.length ? suggestMaterial(p.mat, catalogue) : null;
    const ck = coreKey(p, job);
    const core = ck && (maps.core[ck] || (catalogue.length && suggestMaterial(p.makeup?.core || p.mat, catalogue)?.code));
    maps.mat[k] = named ? { code: named.code, auto: true, skip: false } : core ? { code: core, auto: "core", skip: false } : { code: "", auto: false, skip: false };
  }
}

/* ---------- Edges ---------- */
// An edge code that is a tape thickness (0.4, "0.40", "1.0"...), as opposed to a letter.
const NUMERIC = /^(\d+\.?\d*|\.\d+)$/;
const tapeForNumber = code => TAPES.find(t => t.v !== SCRIBE && parseFloat(t.v) === parseFloat(code))?.v ?? null;
// True when a numeric edge code says the same thing as the tape shown.
export const codeMatchesTape = (code, v) => NUMERIC.test(code || "") && v != null && v !== SCRIBE && parseFloat(code) === parseFloat(v);

// 0.6 is wood veneer tape. CWorkshop only offers it on veneered boards, with a square finish.
// Plywood is allowed because their site doesn't say either way; so is a board we can't look up.
export const VENEER = "0.6";
export const takesVeneer = decor => !decor || /^(veneered boards|shinnoki|plywood)$/i.test(decor.brand || "");
export const tapesFor = decor => TAPES.filter(t => t.v !== VENEER || takesVeneer(decor));

// What CWorkshop says about a board at one thickness (from api/board.js): { t, tapes, spray, out }.
// ctx.boards: code -> list of thicknesses, or null if the lookup failed. Not there = not looked up yet.
// Returns null when we don't know, and undefined when the board doesn't come in that thickness.
export function boardAt(ctx, code, t) {
  const list = ctx.boards?.get(code);
  return list ? list.find(b => b.t === t) : null;
}
// The tapes to offer on a board: CWorkshop's own list when we have it, otherwise the rule above.
export function tapesOn(ctx, code, decor, t) {
  const b = boardAt(ctx, code, t);
  return b ? TAPES.filter(x => !hasTape(x.v) || b.tapes.includes(x.v)) : tapesFor(decor);
}

// Suggested tape for a board + CabinetSense edge code.
// A number is the tape itself, whatever the board; an unknown number stays unset (null).
// A letter is guessed from the kind of board. If CWorkshop doesn't do that tape on this board but
// does another, it's the thinnest they do. If they do none, the guess stays so Checks can flag it.
export function suggestTape(decor, letter, board = null) {
  const s = guessTape(decor, letter);
  if (!board || !hasTape(s) || NUMERIC.test(letter) || board.tapes.includes(s)) return s;
  return TAPES.find(t => board.tapes.includes(t.v))?.v ?? s;
}
function guessTape(decor, letter) {
  if (!letter) return "0";
  if (isScribeCode(letter)) return SCRIBE;
  if (NUMERIC.test(letter)) return tapeForNumber(letter);
  if (!decor) return null;
  const b = (decor.brand || "").toLowerCase();
  if (b === "mdf boards") return "0.4";
  if (b === "veneered boards" || b === "shinnoki") return "0.6";
  if (b === "plywood") return "0";
  return "1";
}

export function resolve(p, ctx) {
  const { maps, job, catByCode } = ctx;
  const mm = maps.mat[matKey(p)] || {};
  const ov = job.over[p.id] || {};
  const code = (ov.code || mm.code || "").toUpperCase();
  const decor = catByCode.get(code) || null;
  const edges = p.letters.map((letter, i) => {
    if (ov.edges && ov.edges[i] != null) return { v: ov.edges[i], src: "edit", letter };
    if (!letter) return { v: "0", src: "csv", letter };
    const rule = maps.edge[code + "|" + letter];
    if (rule != null) return { v: rule, src: "rule", letter };
    const s = suggestTape(decor, letter, boardAt(ctx, code, p.t));
    return { v: s, src: s == null ? "missing" : "suggest", letter };
  });
  return { code, decor, skip: !!mm.skip && !ov.code, edges, spray: resolveSpray(p, job), noneOk: !!ov.none, name: ov.name || p.name, renamed: !!ov.name };
}

/* ---------- Saved job edits ---------- */
// A part taken off the order by hand. Separate from a material's `skip` ("not ordered from
// CWorkshop"): choosing a board cancels `skip`, never this.
export const isRemoved = (p, job) => !!job.over[p.id]?.removed;
// The parts still on the order. Everything that counts, checks or exports starts from this.
export const inOrder = (parts, job) => parts.filter(p => !isRemoved(p, job));

export const JOB_KEY = "cwc-job-v2:"; // v1 keyed edits by row number and is never read
const PART_CHECK = /^(edge|tape|pair|partial|none|desc|size|side|face|twin):(.+)$/;

// Change one part's saved edits. Keeps the CSV cabinet and name with them, so a dropped
// edit can be reported. Empty fields are removed, and so is the edit once nothing is left.
export function editPart(job, p, fn) {
  const o = { ...(job.over[p.id] || {}) };
  fn(o);
  o.name = (o.name || "").trim();
  if (!o.name || o.name === p.name) delete o.name;
  if (o.edges && o.edges.every(v => v == null)) delete o.edges;
  if (!o.code) delete o.code;
  if (!o.none) delete o.none;
  if (!o.qtyOk) delete o.qtyOk;
  if (!o.spray) delete o.spray;
  if (!o.removed) delete o.removed;
  delete o.csv;
  if (!o.code && !o.edges && !o.none && !o.qtyOk && !o.name && !o.spray && !o.removed) delete job.over[p.id];
  else job.over[p.id] = { ...o, csv: { cab: p.cab, name: p.name } };
}

// Match a saved job to the parts in the file just loaded. Edits for parts that are no longer
// there (or have changed, which gives a new id) are dropped and returned, never guessed onto
// another part. Ignored checks for missing parts are dropped too.
// A dropped part that had been removed is back on the order if it has only changed: `back` is
// set when the file has a part with the same cabinet and CSV name and no saved edit of its own.
export function reconcileJob(saved, parts) {
  const ids = new Set(parts.map(p => p.id));
  const savedOver = saved?.over || {};
  const over = {}, dropped = [];
  for (const [id, o] of Object.entries(savedOver)) {
    if (ids.has(id)) { over[id] = o; continue; }
    const cab = o.csv?.cab || "", name = o.csv?.name || "(unknown part)";
    const d = { id, cab, name };
    if (o.removed) { d.removed = true; d.back = parts.some(p => p.cab === cab && p.name === name && !(p.id in savedOver)); }
    dropped.push(d);
  }
  const ignored = (saved?.ignored || []).filter(k => { const m = PART_CHECK.exec(k); return !m || ids.has(m[2]); });
  const job = { over, ignored, surf: saved?.surf || {}, sheen: saved?.sheen || "" };
  if (saved?.cw) job.cw = saved.cw; // the CWorkshop order this job was sent to
  return { job, dropped };
}

/* ---------- Description ---------- */
// name: the part name to use (a rename), defaulting to the CSV name.
export function description(p, name = p.name) {
  const raw = p.cab ? p.cab + " " + name : name;
  const clean = raw.replace(/[^A-Za-z0-9 \-+.&]/g, " ").replace(/\s+/g, " ").trim();
  return { text: clean.slice(0, 30).trim(), cut: clean.length > 30 };
}

/* ---------- Checks ---------- */
export function checks(parts, ctx) {
  parts = inOrder(parts, ctx.job);
  const out = [];
  const R = new Map(parts.map(p => [p.id, resolve(p, ctx)]));
  const live = parts.filter(p => !R.get(p.id).skip);

  // 1. Materials with no CWorkshop code
  const noCode = new Map();
  for (const p of live) if (!R.get(p.id).code) { const k = matKey(p); noCode.set(k, (noCode.get(k) || 0) + p.qty); }
  for (const [k, n] of noCode) { const [m, t] = k.split("|"); out.push({ id: "mat:" + k, level: "bad", kind: "material", text: `"${m}" (${t} mm) has no CWorkshop code`, detail: `${n} part${n > 1 ? "s" : ""}`, parts: live.filter(p => matKey(p) === k).map(p => p.id) }); }

  // Codes that aren't in CWorkshop's catalogue, if we have it
  const unknown = new Map();
  if (ctx.catByCode.size) for (const p of live) { const r = R.get(p.id); if (r.code && !r.decor) unknown.set(r.code, [...(unknown.get(r.code) || []), p]); }
  else if (live.some(p => R.get(p.id).code)) out.push({ id: "nocat", level: "warn", kind: "nocat", text: "The CWorkshop catalogue didn't load, so board codes haven't been checked" });
  for (const [code, ps] of unknown) { const n = ps.reduce((a, p) => a + p.qty, 0); out.push({ id: "code:" + code, level: "bad", kind: "code", text: `${code} isn't in the CWorkshop catalogue. Check the code`, detail: `${n} part${n > 1 ? "s" : ""}`, parts: ps.map(p => p.id) }); }

  // Quantities the CSV doesn't give
  for (const p of live) if (qtyUnsettled(p, ctx.job)) out.push({ id: "qty:" + p.id, level: "bad", kind: "qty", text: `${label(p, R)}: the quantity in the CSV is ${p.badQty}`, detail: "Use 1, remove the part, or fix it in CabinetSense", parts: [p.id] });

  // 2. Edges with no tape decided (unknown board)
  for (const p of live) if (R.get(p.id).edges.some(e => e.src === "missing") && R.get(p.id).code)
    out.push({ id: "edge:" + p.id, level: "bad", kind: "edge", text: `${label(p, R)}: edge tape not set`, parts: [p.id] });

  // What CWorkshop can do with each board. One line per board and thickness, not per part.
  const group = (list, key) => { const m = new Map(); for (const p of list) for (const k of key(p)) m.set(k, [...(m.get(k) || []), p]); return m; };
  const count = ps => { const n = ps.reduce((a, p) => a + p.qty, 0); return `${n} part${n === 1 ? "" : "s"}`; };
  const onBoard = live.filter(p => R.get(p.id).code);
  for (const [k, ps] of group(onBoard, p => [R.get(p.id).code + "|" + p.t])) {
    const { code } = R.get(ps[0].id), t = ps[0].t, b = boardAt(ctx, code, t), ids = ps.map(p => p.id);
    if (b === undefined) out.push({ id: "thick:" + k, level: "bad", kind: "thickness", text: `${code} doesn't come in ${t} mm`, detail: `${count(ps)}. CWorkshop has ${ctx.boards.get(code).map(x => x.t).join(", ")} mm`, parts: ids });
    if (!b) continue;
    if (b.out) out.push({ id: "stock:" + k, level: "warn", kind: "stock", text: `${code} ${t} mm is out of stock at CWorkshop`, detail: count(ps), parts: ids });
    const sprayed = ps.filter(p => R.get(p.id).spray.mode);
    if (sprayed.length && !b.spray) out.push({ id: "nospray:" + k, level: "bad", kind: "nospray", for: "spray", text: `CWorkshop can't spray ${code} ${t} mm`, detail: count(sprayed), parts: sprayed.map(p => p.id) });
  }
  for (const code of new Set(onBoard.map(p => R.get(p.id).code)))
    if (ctx.boards?.get(code) === null) out.push({ id: "live:" + code, level: "warn", kind: "live", text: `Couldn't check ${code} with CWorkshop, so its tapes and thickness haven't been checked` });
  // Tape the board can't take. CWorkshop shows these as ERR on the order.
  const badTapes = p => { const r = R.get(p.id), ok = tapesOn(ctx, r.code, r.decor, p.t).map(t => t.v); return [...new Set(r.edges.map(e => e.v).filter(v => hasTape(v) && !ok.includes(v)))]; };
  for (const [k, ps] of group(onBoard, p => badTapes(p).map(v => [R.get(p.id).code, p.t, v].join("|")))) {
    const [code, t, v] = k.split("|"), b = boardAt(ctx, code, +t), can = b && TAPES.filter(x => b.tapes.includes(x.v)).map(x => x.v);
    const text = !b ? `${code} isn't a veneered board, so it can't take 0.6 tape` : can.length ? `${code} ${t} mm can't take ${v} tape, only ${can.join(" or ")}` : `${code} ${t} mm can't take edge tape`;
    // The button swaps the tape: to the only one that works, or to none if the board takes none.
    const to = !b ? null : can.length === 1 ? can[0] : can.length ? null : "0";
    out.push({ id: "tape:" + k, level: "bad", kind: "tape", text, detail: count(ps) + ": " + names3(ps.map(p => label(p, R))), parts: ps.map(p => p.id), fix: to && { from: v, to } });
  }

  // Odd one out: same name in the same cabinet, different size (by CSV name, so a rename can't hide it)
  for (const ps of group(live.filter(p => p.cab), p => [p.cab + "|" + p.name]).values()) {
    const sizes = [...group(ps, p => [`${p.l} × ${p.w} × ${p.t}`])].map(([size, q]) => ({ size, q, n: q.reduce((a, p) => a + p.qty, 0) })).sort((a, b) => b.n - a.n);
    if (sizes.length < 2) continue;
    const sameT = new Set(ps.map(p => p.t)).size === 1, show = s => (sameT ? s.size.split(" × ").slice(0, 2).join(" × ") : s.size), is = n => `${n} ${n === 1 ? "is" : "are"}`;
    const usual = sizes[0].n > sizes[1].n ? sizes[0] : null, odd = usual ? sizes.slice(1) : sizes;
    out.push({
      id: "odd:" + [ps[0].cab, ps[0].name, ...sizes.map(s => s.n + "x" + s.size).sort()].join("|"), level: "warn", kind: "odd",
      text: `${ps[0].cab} ${ps[0].name}: ${odd.map(s => `${is(s.n)} ${show(s)}`).join(", ")}${usual ? `, the other ${usual.n} are ${show(usual)}` : ""}`,
      parts: odd.flatMap(s => s.q.map(p => p.id)),
    });
  }

  // 3. Left/Right pairs that don't match (by CSV name, so a rename can't switch this on or off)
  const done = new Set();
  for (const p of live) {
    if (!/\bleft\b/i.test(p.name)) continue;
    const twinName = p.name.replace(/\bleft\b/i, m => (m[0] === "L" ? "Right" : "right"));
    const twin = live.find(q => q.cab === p.cab && q.name === twinName && !done.has(q.id) && sameSize(p, q));
    if (!twin) continue;
    done.add(twin.id);
    const a = pattern(R.get(p.id)), b = pattern(R.get(twin.id));
    const mirrored = [b[0], b[1], b[3], b[2]];
    if (a.join() !== b.join() && a.join() !== mirrored.join())
      out.push({ id: "pair:" + p.id, level: "warn", kind: "pair", text: `${label(p, R)} and ${R.get(twin.id).name} have different banding`, parts: [p.id, twin.id] });
  }

  // 4. Three edges banded the same, one empty (not a scribe)
  for (const p of live) {
    const r = R.get(p.id); if (r.noneOk || r.edges.some(e => e.src === "edit")) continue;
    const vals = r.edges.map(e => e.v);
    const banded = vals.filter(hasTape);
    const emptyIdx = vals.findIndex(v => !hasTape(v));
    if (emptyIdx < 0 || vals[emptyIdx] !== "0") continue; // the fourth edge is Scribe or undecided
    if (banded.length === 3 && new Set(banded).size === 1 && !isScribeCode(p.letters[emptyIdx]) && r.edges[emptyIdx].src === "csv")
      out.push({ id: "partial:" + p.id, level: "warn", kind: "partial", text: `${label(p, R)}: ${EDGE_NAMES[emptyIdx]} has no banding, the other three do`, parts: [p.id] });
  }

  // 5. No banding at all on a part that doesn't look hidden (by CSV name), if the board can be edged
  for (const p of live) {
    const r = R.get(p.id); if (r.noneOk || boardAt(ctx, r.code, p.t)?.tapes.length === 0) continue;
    if (r.edges.every(e => e.v === "0") && !HIDDEN_PART.test(p.name) && !r.edges.some(e => e.v === SCRIBE))
      out.push({ id: "none:" + p.id, level: "warn", kind: "none", text: `${label(p, R)} has no banding`, parts: [p.id], canMarkNone: true });
  }

  // 6. Descriptions over 30 characters
  for (const p of live) if (description(p, R.get(p.id).name).cut) out.push({ id: "desc:" + p.id, level: "info", kind: "desc", text: `${label(p, R)}: description cut to 30 characters`, parts: [p.id] });

  // 7. Parts bigger than the sheet
  for (const p of live) {
    const d = R.get(p.id).decor; if (!d || !d.length) continue;
    const big = Math.max(p.l, p.w), small = Math.min(p.l, p.w);
    const fits = p.grain ? p.l <= d.length && p.w <= d.width : big <= Math.max(d.length, d.width) && small <= Math.min(d.length, d.width);
    if (!fits) out.push({ id: "size:" + p.id, level: "bad", kind: "size", text: `${label(p, R)} (${p.l} × ${p.w}) is bigger than a ${d.length} × ${d.width} sheet`, parts: [p.id] });
  }
  // 8. Spray. "for: spray" means it only holds up the spray list, not the cutting list.
  const used = new Set(live.flatMap(p => partSurfaces(p, ctx.job)));
  const names = new Map(surfacesIn(parts).map(s => [s.key, s.name]));
  for (const k of used) {
    const s = surfaceFor(k, ctx.job), n = names.get(k) || k;
    if (!s.type) out.push({ id: "surf:" + k, level: "bad", kind: "surface", text: `"${n}": choose how it's sprayed, or "Not sprayed"` });
    else if (s.type === "paint" && !(s.brand.trim() && s.colour.trim())) out.push({ id: "surf:" + k, level: "bad", kind: "surface", text: `"${n}": paint needs a brand and a colour` });
    else if (!s.ok) out.push({ id: "surf:" + k, level: "bad", kind: "surface", for: "spray", text: `"${n}": confirm it's ${s.type === "paint" ? `${s.brand} ${s.colour}` : s.type === "primer" ? "white primer" : "clear lacquer"}` });
  }
  if (!ctx.job.sheen && live.some(p => ["paint", "lacquer"].includes(R.get(p.id).spray.type)))
    out.push({ id: "sheen", level: "bad", kind: "sheen", for: "spray", text: "Choose satin or matt for this job" });
  for (const p of live) {
    const r = R.get(p.id), v = pattern(r); // scribe and none are both bare
    if (r.spray.status === "unsupported") out.push({ id: "face:" + p.id, level: "bad", kind: "spray", text: `${label(p, R)}: CWorkshop can't spray these two sides differently (${p.mat})`, parts: [p.id] });
    // Turning a panel over mirrors its banding. That only matters if both pairs of edges differ.
    if (r.spray.flipped && v[0] !== v[1] && v[2] !== v[3])
      out.push({ id: "side:" + p.id, level: "warn", kind: "side", text: `${label(p, R)}: the sprayed face is side B in CabinetSense but side A at CWorkshop. Check the banding isn't mirrored`, parts: [p.id] });
  }
  // Spray is entered by finding the row again on the order, so lookalike rows can't differ in spray.
  const twins = new Map();
  for (const it of exportItems(parts, ctx)) {
    const k = [it.section, it.description, it.l, it.w, it.t, it.qty].join("|");
    const a = twins.get(k);
    if (!a) twins.set(k, it);
    else if (a.spray.key !== it.spray.key) out.push({ id: "twin:" + it.ids[0], level: "bad", kind: "twin", text: `${it.description}: two rows look the same to CWorkshop but have different spray. Rename one`, parts: [a.ids[0], it.ids[0]] });
  }
  return out;
}
const names3 = a => { const u = [...new Set(a)]; return u.slice(0, 3).join(", ") + (u.length > 3 ? ` and ${u.length - 3} more` : ""); };
const label = (p, R) => (p.cab ? p.cab + " " : "") + R.get(p.id).name;
const sameSize = (a, b) => a.t === b.t && ((a.l === b.l && a.w === b.w) || (a.l === b.w && a.w === b.l));
// Scribe and None both mean "no tape" when comparing a Left/Right pair.
const pattern = r => r.edges.map(e => (e.v === SCRIBE ? "0" : e.v));

/* ---------- Sections ---------- */
export const LOOSE = "Individual parts";
// Parts grouped by cabinet in display order: cabinets in natural order, loose parts last.
// The Parts table and the export both use this, so they always match.
export function groupParts(parts) {
  const groups = new Map();
  for (const p of parts) { const g = p.cab || LOOSE; if (!groups.has(g)) groups.set(g, []); groups.get(g).push(p); }
  return [...groups].sort(([a], [b]) => (a === LOOSE) - (b === LOOSE) || a.localeCompare(b, undefined, { numeric: true }));
}

// CWorkshop's uploader makes a section from a row with the name under "Decor code" and this
// text under "Edge finish". Not in their template: it's how their own "Download cutting list"
// writes sections, and uploading it back was checked on 17 Dec 2026.
export const SECTION_MARK = "Section name";
const SECTION_MAX = 50; // limit of the section name box on their site
export const isSectionRow = row => row[10] === SECTION_MARK;
const sectionRow = name => [name.replace(/\s+/g, " ").trim().slice(0, SECTION_MAX).trim(), "", "", "", "", "", "", "", "", "", SECTION_MARK, ""];

/* ---------- Export ---------- */
// The rows being ordered. Identical parts merge within a section only, and never if their spray differs.
export function exportItems(parts, ctx) {
  const groups = groupParts(inOrder(parts, ctx.job));
  const useSections = groups.some(([g]) => g !== LOOSE); // a file of loose parts needs no headings
  return groups.flatMap(([g, ps]) => {
    const m = new Map(), section = useSections ? sectionRow(g)[0] : "";
    for (const p of ps) {
      const r = resolve(p, ctx);
      if (r.skip) continue;
      const edges = r.edges.map(x => (hasTape(x.v) ? parseFloat(x.v) : ""));
      const it = { group: g, section, code: r.code, t: p.t, l: p.l, w: p.w, qty: p.qty, description: description(p, r.name).text, edges, spray: r.spray, ids: [p.id] };
      const k = [it.code, it.t, it.l, it.w, it.description, ...edges, it.spray.key].join("|");
      const same = m.get(k);
      if (same) { same.qty += p.qty; same.ids.push(p.id); } else m.set(k, it);
    }
    return [...m.values()];
  });
}

// One finish covers the whole row. Radius, except 0.6 veneer tape, which only comes square.
const edgeFinish = edges => (edges.includes(parseFloat(VENEER)) ? "SQ" : edges.some(v => v !== "") ? "RD" : "");

// Section heading rows, each followed by its parts.
export function exportRows(parts, ctx) {
  const out = [];
  let group = null;
  for (const it of exportItems(parts, ctx)) {
    if (it.section && it.group !== group) out.push(sectionRow(it.group));
    group = it.group;
    out.push([it.code, it.t, it.l, it.w, it.qty, it.description, ...it.edges, edgeFinish(it.edges), ""]);
  }
  return out;
}

// The same rows as the .xlsx, as the CSV that Send uploads.
const csvCell = v => (/[",\r\n]/.test(String(v)) ? '"' + String(v).replace(/"/g, '""') + '"' : String(v));
export const exportCSV = (parts, ctx) => [XLSX_HEADERS, ...exportRows(parts, ctx)].map(r => r.map(csvCell).join(",")).join("\r\n") + "\r\n";

/* ---------- Spray list ---------- */
// Every row on the order, sprayed or not, so the whole order can be checked when it's read back.
// `form` is exactly what gets sent for that row; null means no spray.
export function sprayList(parts, ctx, jobName, now = new Date()) {
  const sheen = ctx.job.sheen || "";
  return {
    format: "cutlist-converter-spray", version: 1, job: jobName, createdAt: now.toISOString(), sheen,
    rows: exportItems(parts, ctx).map(it => ({
      section: it.section, description: it.description, length: it.l, width: it.w, thickness: it.t, quantity: it.qty,
      code: it.code, edges: it.edges, spray: sprayLabel(it.spray), form: sprayForm(it.spray, sheen),
    })),
  };
}
