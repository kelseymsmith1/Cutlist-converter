// What CWorkshop can do with one board: the thicknesses it comes in, the edge tapes each one
// takes, and whether it can be sprayed. Reads the same lookups their online cutlist tool uses
// (no sign-in needed). Unofficial, so it may change. Cached at Vercel's edge for 6 hours.

const BASE = "https://app.cworkshop.co.uk/0";

async function get(path, params) {
  const r = await fetch(`${BASE}${path}?${new URLSearchParams(params)}`, {
    headers: { "Accept": "application/json", "User-Agent": "cutlist-converter (Kelsey Smith Furniture)" },
    signal: AbortSignal.timeout(12000),
  });
  if (!r.ok) throw new Error(`CWorkshop returned ${r.status}`);
  const data = await r.json();
  if (!Array.isArray(data.items)) throw new Error("Unexpected answer from CWorkshop");
  return data.items;
}

// variants: one per thickness and sheet size. withTapes: the same boards with their tapes.
// Sheet sizes of the same thickness are combined. Their stock counts aren't used: they are 0
// for boards that can still be ordered. Only the "out of stock" flag means anything.
export function summarise(variants, withTapes) {
  const tapes = new Map(withTapes.map(m => [m.id, (m.edging_tape || []).map(t => String(parseFloat(t.thickness)))]));
  const by = new Map();
  for (const v of variants) {
    const t = parseFloat(v.thickness);
    if (!isFinite(t) || v.visible === false) continue;
    if (!tapes.has(v.id)) throw new Error("CWorkshop left out a board's tapes"); // never report "no tape" by mistake
    const b = by.get(t) || { t, spray: false, out: true, tapes: new Set() };
    b.spray ||= !!v.spray_painting;
    b.out &&= !!v.out_of_stock;
    tapes.get(v.id).forEach(x => b.tapes.add(x));
    by.set(t, b);
  }
  return [...by.values()].sort((a, b) => a.t - b.t).map(b => ({ ...b, tapes: [...b.tapes].sort((x, y) => x - y) }));
}

export default async function handler(req, res) {
  const code = String(req.query.code || ""), id = String(req.query.id || "");
  if (!/^[\w .+\-/]{2,60}$/.test(code) || !/^\d{1,9}$/.test(id)) {
    res.setHeader("Cache-Control", "no-store");
    return res.status(400).json({ error: "Needs a board code and id." });
  }
  try {
    const variants = await get("/materials/loadVariants2.json", { material: code, materialId: id });
    if (!variants.length) throw new Error("No such board");
    const withTapes = await get("/cutlist/edging-tapes/load.json", variants.map(v => ["materialId[]", v.id]));
    const thicknesses = summarise(variants, withTapes);
    res.setHeader("Cache-Control", "public, s-maxage=21600, stale-while-revalidate=86400");
    res.status(200).json({ code, fetchedAt: new Date().toISOString(), thicknesses });
  } catch (err) {
    res.setHeader("Cache-Control", "no-store");
    res.status(502).json({ error: "Couldn't check this board with CWorkshop.", detail: String(err.message || err) });
  }
}
