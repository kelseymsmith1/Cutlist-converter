// Spray logic: what CabinetSense's palette says about each face, what that means on
// CWorkshop, what it costs, and the list used to enter it on the order. No DOM access.
import { farrowAndBall, FARROW_AND_BALL } from "./paints.js";

export const SPRAY_TYPES = [
  { v: "paint", label: "Colour paint" },
  { v: "primer", label: "White primer" },
  { v: "lacquer", label: "Clear lacquer" },
  { v: "none", label: "Not sprayed" },
];
export const SHEENS = [{ v: "satin", label: "Satin (25% sheen)" }, { v: "matt", label: "Matt (5% sheen)" }];

// CWorkshop prices seen on 17 December 2026, £ per m². Only an estimate: CWorkshop sets the price.
export const PRICES = {
  paint: { satin: 63, matt: 66 }, lacquer: { satin: 43, matt: 45 }, primer: { satin: 26, matt: 26 },
  small: { under: 0.1, paint: 17, primer: 17, lacquer: 13 }, // extra per panel under 0.1 m²
};

/* ---------- Reading the palette make-up ---------- */
const CORE = /\b(mdf|ply|plywood|mfc|chipboard|particleboard|hdf|osb|blockboard)\b/i;

// "blush+mdf+blush" -> side A, core, side B. "GSU-blush+mdf" -> side A and core.
// GSU-/GSD- (good side up/down) is added by CabinetSense to one-sided parts.
// Returns null for a plain material name.
export function parseMakeup(mat) {
  const m = /^GS([UD])-/i.exec(mat || "");
  const seg = (mat || "").slice(m ? m[0].length : 0).split("+").map(s => s.trim());
  if (seg.length < 2) return null;
  let a, core, b;
  if (seg.length === 2) [a, core, b] = CORE.test(seg[0]) && !CORE.test(seg[1]) ? ["", seg[0], seg[1]] : [seg[0], seg[1], ""];
  else [a, core, b] = [seg[0], seg.slice(1, -1).join("+"), seg.at(-1)];
  return { a, core, b, down: !!m && m[1].toUpperCase() === "D" };
}

/* ---------- Surfaces ---------- */
export const surfKey = name => (name || "").trim().toLowerCase();

// A first guess from the name. It still has to be confirmed.
function guess(key) {
  const fb = farrowAndBall(key);
  if (fb) return { type: "paint", brand: FARROW_AND_BALL, colour: fb };
  if (/primer/i.test(key)) return { type: "primer" };
  if (/lacquer/i.test(key)) return { type: "lacquer" };
  return { type: "" };
}
// What a surface is sprayed with on this job. ok = chosen or confirmed by hand.
export function surfaceFor(key, job) {
  const s = job.surf?.[key];
  return { brand: "", colour: "", ...(s || guess(key)), ok: !!s };
}
const complete = s => !!s.type && (s.type !== "paint" || (!!s.brand.trim() && !!s.colour.trim()));

const parseChoice = v => { const i = v.indexOf(":"); return i < 0 ? { mode: "none", key: "" } : { mode: v.slice(0, i), key: v.slice(i + 1) }; };
// The surfaces that matter for a part: its faces, or the one chosen for it here.
export function partSurfaces(p, job) {
  const ov = job.over[p.id]?.spray;
  if (ov) { const c = parseChoice(ov); return c.key ? [c.key] : []; }
  return p.makeup ? [...new Set([p.makeup.a, p.makeup.b].map(surfKey).filter(Boolean))] : [];
}
// Every surface in the file -> its name as written and the number of panels it is on.
export function surfacesIn(parts) {
  const out = new Map();
  for (const p of parts) if (p.makeup) for (const name of [p.makeup.a, p.makeup.b].filter(Boolean)) {
    const k = surfKey(name), s = out.get(k) || { key: k, name, ids: new Set(), n: 0 };
    if (!s.ids.has(p.id)) { s.ids.add(p.id); s.n += p.qty; }
    out.set(k, s);
  }
  return [...out.values()];
}

/* ---------- Spray for one part ---------- */
const coatKey = s => [s.type, s.type === "paint" ? s.brand + "/" + s.colour : ""].join("/").toLowerCase();
const NONE = { status: "ok", mode: "", choice: "none", key: "none" };

// mode: "" none, "A" side A, "AB" both sides, "AP" side A with white primer on B.
// status: "ok", "missing" (a surface isn't decided) or "unsupported" (CWorkshop can't do it).
// flipped: the sprayed face is side B in CabinetSense. CWorkshop always calls the sprayed face A.
export function resolveSpray(p, job) {
  const ov = job.over[p.id]?.spray;
  if (ov) return { ...fromChoice(parseChoice(ov), job), src: "edit" };
  if (!p.makeup) return { ...NONE, src: "csv" };
  return { ...fromFaces(p.makeup, job), src: "csv" };
}
const made = (mode, key, s, flipped = false) => ({ status: "ok", mode, type: s.type, brand: s.brand, colour: s.colour, choice: mode + ":" + key, key: mode + "/" + coatKey(s), flipped });

function fromChoice({ mode, key }, job) {
  if (mode === "none") return NONE;
  const s = surfaceFor(key, job);
  if (!complete(s)) return { status: "missing", mode: "", choice: mode + ":" + key, key: "?" + mode + ":" + key };
  if (s.type === "none") return NONE;
  if (mode === "AP" && s.type !== "paint") return { status: "unsupported", mode: "", choice: mode + ":" + key, key: "!" + mode + ":" + key };
  return made(mode, key, s);
}
function fromFaces({ a, b, down }, job) {
  const raw = surfKey(a) + "+" + surfKey(b);
  const face = name => { const key = surfKey(name); return key ? { key, s: surfaceFor(key, job) } : null; };
  let A = face(a), B = face(b);
  if ([A, B].some(f => f && !complete(f.s))) return { status: "missing", mode: "", choice: "", key: "?" + raw };
  if (A?.s.type === "none") A = null;
  if (B?.s.type === "none") B = null;
  if (!A && !B) return NONE;
  if (!A || !B) return made("A", (A || B).key, (A || B).s, !A || down);
  if (coatKey(A.s) === coatKey(B.s)) return made("AB", A.key, A.s);
  if (A.s.type === "paint" && B.s.type === "primer") return made("AP", A.key, A.s, down);
  if (A.s.type === "primer" && B.s.type === "paint") return made("AP", B.key, B.s, true);
  return { status: "unsupported", mode: "", choice: "", key: "!" + raw };
}

const coatName = r => (r.type === "paint" ? [r.brand, r.colour].filter(Boolean).join(" ") : r.type === "primer" ? "White primer" : "Clear lacquer");
export function sprayLabel(r) {
  if (r.status === "missing") return "Not decided";
  if (r.status === "unsupported") return "Not possible";
  if (!r.mode) return "None";
  return coatName(r) + { A: ", side A", AB: ", both sides", AP: ", side A, white primer on B" }[r.mode];
}
// The choices offered on a part: every sprayed surface on the job, each way it can go on.
export function sprayChoices(parts, job) {
  const out = [{ v: "none", label: "None" }];
  for (const { key } of surfacesIn(parts)) {
    const s = surfaceFor(key, job);
    if (!complete(s) || s.type === "none") continue;
    const n = s.type === "paint" ? s.colour : coatName(s);
    out.push({ v: "A:" + key, label: n + " A" }, { v: "AB:" + key, label: n + " A+B" });
    if (s.type === "paint") out.push({ v: "AP:" + key, label: n + " A, primer B" });
  }
  return out;
}

/* ---------- Board matching by core ---------- */
// "mdf|18" when every face of the part is sprayed, so the board is just the core. If a face
// isn't sprayed (or isn't decided) it may be a laminate, so the core can't name the board.
// A plain material counts as its own core, so bare "mdf" parts share the sprayed parts' board.
export function coreKey(p, job) {
  if (!p.makeup) return surfKey(p.mat) + "|" + p.t;
  const faces = [p.makeup.a, p.makeup.b].map(surfKey).filter(Boolean).map(k => surfaceFor(k, job));
  return faces.every(s => s.type && s.type !== "none") ? surfKey(p.makeup.core) + "|" + p.t : null;
}

/* ---------- Cost ---------- */
const area = it => (it.l * it.w) / 1e6;
export const sprayedArea = it => (it.spray.mode ? area(it) * it.qty * (it.spray.mode === "A" ? 1 : 2) : 0); // both faces, if both are coated
export function itemCost(it, sheen) {
  const { mode, type } = it.spray;
  if (!mode) return { total: 0, small: 0, smallPanels: 0 };
  const rate = PRICES[type][sheen] * (mode === "AB" ? 2 : 1) + (mode === "AP" ? PRICES.primer[sheen] : 0);
  const isSmall = area(it) < PRICES.small.under;
  const small = isSmall ? PRICES.small[type] * it.qty : 0;
  return { total: rate * area(it) * it.qty + small, small, smallPanels: isSmall ? it.qty : 0 };
}
// One line per kind of spray. items: the rows being ordered ({ l, w, qty, spray }).
export function sprayTotals(items, sheen) {
  const lines = new Map(), sum = { panels: 0, area: 0, smallPanels: 0, small: 0, total: 0 };
  for (const it of items) {
    if (!it.spray.mode || it.spray.status !== "ok") continue;
    const c = itemCost(it, sheen);
    const ln = lines.get(it.spray.key) || { label: sprayLabel(it.spray), panels: 0, area: 0, smallPanels: 0, small: 0, total: 0 };
    for (const o of [ln, sum]) { o.panels += it.qty; o.area += sprayedArea(it); o.smallPanels += c.smallPanels; o.small += c.small; o.total += c.total; }
    lines.set(it.spray.key, ln);
  }
  return { lines: [...lines.values()], sum };
}

/* ---------- The request CWorkshop's spray dialogue sends ---------- */
// Never includes price_override: CWorkshop sets the price.
export function sprayForm(r, sheen) {
  if (!r.mode) return null;
  const f = { painting_type: r.type === "paint" ? "solid" : r.type, finish: r.type === "primer" ? "matt" : sheen };
  if (r.type === "paint") { f.paint_brand = r.brand; f.paint_color = r.colour; }
  f.panel_a_selected = "true";
  if (r.mode === "AB") f.panel_b_selected = "true";
  f.spray_type_b_side = r.mode === "AB" ? "full" : "";
  if (r.mode === "AP") f.primer_b_side = "true";
  return f;
}
