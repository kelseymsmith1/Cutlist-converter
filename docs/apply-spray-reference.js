// How spray was first set by hand. Not part of the site: extension/flow.js now does this job.
// The same logic set 47 rows on order 222569 on 18 December 2026, run in the signed-in order page.
// This copy takes a spray list file instead of a list typed in, and HAS NOT BEEN RUN in this form.
// Order: read -> check -> Kelsey's OK -> apply -> verify.

const keyOf = r => [r.section, r.description, r.length, r.width, r.thickness, r.quantity].join("|");

// Rows on the order, each with the section it sits under.
export async function readOrder(order) {
  const r = await fetch(`/${order}/cuttingList/load.json`, { headers: { "X-Requested-With": "XMLHttpRequest", Accept: "application/json" } });
  if (!r.ok) throw new Error(`Couldn't read the order (${r.status})`);
  const rows = [];
  let section = "";
  for (const i of (await r.json()).items) {
    if (i.is_section) { section = i.section_name; continue; }
    if (!i.length) continue; // blank row
    const tapes = ["l1", "l2", "w1", "w2"].map(k => i[`edging_tape_${k}_id`]);
    rows.push({ id: i.id, key: keyOf({ ...i, section }), code: i.material, taped: tapes.map(Boolean), edgeError: tapes.includes(-1), spraying: i.spraying });
  }
  return rows;
}

// Everything that must be true before saving. An empty list means go ahead.
// Stricter than the rules: it also stops on lookalike rows with the same spray (none so far).
export function problems(list, rows) {
  const want = list.rows.map(r => ({ ...r, key: keyOf(r) })), out = [];
  for (const w of want) {
    const m = rows.filter(r => r.key === w.key);
    if (m.length !== 1) { out.push(`${w.description}: ${m.length ? "matches more than one row" : "not on the order"}`); continue; }
    if (m[0].code !== w.code) out.push(`${w.description}: board is ${m[0].code}, not ${w.code}`);
    if (m[0].taped.some((t, i) => t !== (w.edges[i] !== ""))) out.push(`${w.description}: edges are different`);
    if (m[0].edgeError) out.push(`${w.description}: an edge shows ERR`);
    if (m[0].spraying) out.push(`${w.description}: already has spray`);
  }
  for (const r of rows) if (!want.some(w => w.key === r.key)) out.push(`On the order but not in the list: ${r.key}`);
  return out;
}

// One row at a time, stopping at the first failure. Uses the page's own jQuery.
export async function apply(order, list, rows) {
  let saved = 0;
  for (const w of list.rows.filter(r => r.form)) {
    if (Object.keys(w.form).some(k => k.startsWith("price_override"))) throw new Error("Never send price_override");
    const row = rows.find(r => r.key === keyOf(w));
    const res = await jQuery.ajax({ url: `/${order}/cutlist/spray-painting/${row.id}/save.json`, method: "POST", data: w.form, timeout: 20000 });
    if (Number(res?.success) !== 1) throw new Error(`Stopped at ${w.description}, after ${saved} rows`);
    saved++;
  }
  return saved;
}

// Compare the order, read again, with the list. An empty list means every row is right.
export function verify(list, rows) {
  return list.rows.filter(w => {
    const s = rows.find(r => r.key === keyOf(w))?.spraying, f = w.form;
    if (!f || !s) return !!f !== !!s;
    return s.painting_type !== f.painting_type || s.finish !== f.finish
      || (s.paint_brand || "") !== (f.paint_brand || "") || (s.paint_color || "") !== (f.paint_color || "")
      || !s.panel_a_selected || !!s.panel_b_selected !== !!f.panel_b_selected
      || (s.spray_type_b_side || "") !== f.spray_type_b_side || !!s.primer_b_side !== !!f.primer_b_side;
  }).map(w => w.description);
}
