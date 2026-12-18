import { test } from "node:test";
import assert from "node:assert/strict";
import { readParts, resolve, checks, exportRows, exportItems, sprayList, isSectionRow, editPart, reconcileJob, autoMatch, matKey, inOrder } from "./core.js";
import { parseMakeup, surfaceFor, sprayLabel, sprayForm, sprayTotals, sprayChoices, coreKey } from "./spray.js";
import { farrowAndBall, FB_COUNT } from "./paints.js";

const HEAD = "Sub-Assembly,Description,Copies,Thickness,Width,Length(w/Grain),Material Name,Can Rotate,Model,EB Bottom,EB Top,EB Left,EB Right";
const MDF = { code: "MDF-MR", name: "MR MDF", brand: "MDF Boards", core: "MDF", length: 2440, width: 1220 };
const FB = { type: "paint", brand: "Farrow & Ball", colour: "Brinjal" };
// rows: [cabinet, name, material, { qty, l, w, eb }]
function setup(rows, { surf = { brinjal: FB }, sheen = "satin", over = {} } = {}) {
  const parts = readParts([HEAD, ...rows.map(([c, n, m, o = {}]) => [c, n, o.qty ?? 1, 18, o.w ?? 500, o.l ?? 1000, m, "Yes", "Job", ...(o.eb ?? ["", "", "", ""])].join(","))].join("\n"));
  const maps = { mat: {}, edge: {} };
  for (const p of parts) maps.mat[matKey(p)] = { code: "MDF-MR" };
  const job = { over: Object.fromEntries(Object.entries(over).map(([i, v]) => [parts[i].id, v])), ignored: [], surf, sheen };
  return { parts, ctx: { maps, job, catByCode: new Map([[MDF.code, MDF]]) } };
}
const spray = (mat, opts) => { const { parts, ctx } = setup([["Cab.1", "Shelf", mat]], opts); return resolve(parts[0], ctx).spray; };
const ids = (s, re) => checks(s.parts, s.ctx).filter(i => re.test(i.id));

test("make-up: the names CabinetSense exports", () => {
  assert.deepEqual(parseMakeup("blush+mdf+blush"), { a: "blush", core: "mdf", b: "blush", down: false });
  assert.deepEqual(parseMakeup("GSU-blush+mdf"), { a: "blush", core: "mdf", b: "", down: false });
  assert.deepEqual(parseMakeup("GSD-mdf+blush"), { a: "", core: "mdf", b: "blush", down: true });
  assert.equal(parseMakeup("mdf"), null);
  assert.equal(parseMakeup("MDT MDF AB"), null);
  assert.equal(parseMakeup("W1000 ST9"), null);
});

test("spray: both sides, side A, primer on B, none", () => {
  const p = { surf: { brinjal: FB, "white primer": { type: "primer" } } };
  assert.equal(spray("brinjal+mdf+brinjal").mode, "AB");
  assert.equal(spray("GSU-brinjal+mdf").mode, "A");
  assert.equal(spray("brinjal+mdf+white primer", p).mode, "AP");
  assert.equal(spray("mdf").mode, "");
  assert.equal(sprayLabel(spray("brinjal+mdf+brinjal")), "Farrow & Ball Brinjal, both sides");
});

test("spray: the paint goes on side A, whichever side it was on in CabinetSense", () => {
  const p = { surf: { brinjal: FB, "white primer": { type: "primer" } } };
  for (const m of ["GSD-mdf+brinjal", "mdf+brinjal"]) { const s = spray(m); assert.equal(s.mode, "A"); assert.equal(s.flipped, true); }
  const s = spray("white primer+mdf+brinjal", p);
  assert.deepEqual([s.mode, s.colour, s.flipped], ["AP", "Brinjal", true]);
  // only a problem when both pairs of edges differ
  assert.equal(ids(setup([["C", "Door", "GSD-mdf+brinjal", { eb: ["1", "", "1", ""] }]]), /^side:/).length, 1);
  assert.equal(ids(setup([["C", "Door", "GSD-mdf+brinjal", { eb: ["1", "", "1", "1"] }]]), /^side:/).length, 0);
  assert.equal(ids(setup([["C", "Door", "GSU-brinjal+mdf", { eb: ["1", "", "1", ""] }]]), /^side:/).length, 0);
});

test("spray: two different coats CWorkshop can't do are blocked", () => {
  const s = setup([["C", "Door", "brinjal+mdf+hay"]], { surf: { brinjal: FB, hay: { ...FB, colour: "Hay" } } });
  assert.equal(resolve(s.parts[0], s.ctx).spray.status, "unsupported");
  assert.equal(ids(s, /^face:/)[0].level, "bad");
});

test("surfaces: 'not sprayed' is ignored; an unknown name blocks until it's chosen", () => {
  assert.equal(spray("oak+mdf+oak", { surf: { oak: { type: "none" } } }).mode, "");
  const s = setup([["C", "Door", "blush+mdf+blush"]], { surf: {} });
  assert.equal(resolve(s.parts[0], s.ctx).spray.status, "missing");
  const [i] = ids(s, /^surf:/);
  assert.equal(i.level, "bad"); assert.equal(i.for, undefined);
  // an unfinished paint too
  assert.equal(ids(setup([["C", "Door", "blush+mdf"]], { surf: { blush: { type: "paint", brand: "RAL", colour: " " } } }), /^surf:/)[0].for, undefined);
});

test("surfaces: Farrow & Ball names fill in, misspellings included, and need confirming for the spray list", () => {
  assert.equal(FB_COUNT, 120);
  assert.equal(farrowAndBall("brinjal"), "Brinjal");
  assert.equal(farrowAndBall("sr giles blue"), "St Giles Blue");
  assert.equal(farrowAndBall("Ractory Red"), "Rectory Red");
  assert.equal(farrowAndBall("elephant's breath "), "Elephant's Breath");
  assert.equal(farrowAndBall("OFF BLACK"), "Off-Black");
  assert.equal(farrowAndBall("blush"), null);
  assert.deepEqual(surfaceFor("brinjal", {}), { ...FB, ok: false });
  const s = setup([["C", "Door", "brinjal+mdf+brinjal"]], { surf: {}, sheen: "" });
  assert.deepEqual(ids(s, /^(surf|sheen)/).map(i => [i.id, i.for]), [["surf:brinjal", "spray"], ["sheen", "spray"]]);
  assert.equal(ids(setup([["C", "Door", "brinjal+mdf+brinjal"]]), /^(surf|sheen)/).length, 0);
});

test("rows: parts with different spray stay on separate rows; the same spray merges", () => {
  const s = setup([["C", "Shelf", "brinjal+mdf+brinjal"], ["C", "Shelf", "GSU-brinjal+mdf"], ["C", "Shelf", "brinjal+mdf+brinjal", { qty: 2 }]]);
  assert.deepEqual(exportItems(s.parts, s.ctx).map(i => [i.spray.mode, i.qty]), [["AB", 3], ["A", 1]]);
  assert.equal(exportRows(s.parts, s.ctx).filter(r => !isSectionRow(r)).length, 2);
});

test("rows: lookalike rows with different spray are blocked until one is renamed", () => {
  const s = setup([["C", "Shelf", "brinjal+mdf+brinjal"], ["C", "Shelf", "GSU-brinjal+mdf"]]);
  assert.equal(ids(s, /^twin:/)[0].level, "bad");
  editPart(s.ctx.job, s.parts[1], o => { o.name = "Shelf one side"; });
  assert.equal(ids(s, /^twin:/).length, 0);
});

test("part edits: spray can be changed on a part, survives a reload, and clears", () => {
  const rows = [["C", "Shelf", "brinjal+mdf+brinjal"], ["C", "Batten", "mdf"]];
  const s = setup(rows);
  assert.deepEqual(sprayChoices(s.parts, s.ctx.job).map(c => c.v), ["none", "A:brinjal", "AB:brinjal", "AP:brinjal"]);
  editPart(s.ctx.job, s.parts[0], o => { o.spray = "AP:brinjal"; });
  editPart(s.ctx.job, s.parts[1], o => { o.spray = "A:brinjal"; });
  const { job } = reconcileJob(JSON.parse(JSON.stringify(s.ctx.job)), readParts([HEAD, ...rows.map(([c, n, m]) => `${c},${n},1,18,500,1000,${m},Yes,Job,,,,`)].join("\n")));
  assert.deepEqual(s.parts.map(p => resolve(p, { ...s.ctx, job }).spray.mode), ["AP", "A"]);
  assert.equal(job.sheen, "satin"); assert.deepEqual(job.surf, { brinjal: FB });
  editPart(job, s.parts[0], o => { delete o.spray; });
  assert.equal(job.over[s.parts[0].id], undefined);
});

test("boards: one choice covers every sprayed make-up with the same core and thickness", () => {
  const s = setup([["C", "Shelf", "brinjal+mdf+brinjal"], ["C", "Side", "GSU-brinjal+mdf"], ["C", "Top", "oak+mdf+oak"], ["C", "New", "blush+mdf"], ["C", "Batten", "mdf"]], { surf: { brinjal: FB, oak: { type: "none" } } });
  const maps = { mat: { "brinjal+mdf+brinjal|18": { code: "MDF-MR", auto: false } }, edge: {} };
  autoMatch(s.parts, maps, s.ctx.job, [MDF]);
  assert.equal(maps.mat["GSU-brinjal+mdf|18"].code, "MDF-MR");
  assert.equal(maps.mat["mdf|18"].code, "MDF-MR");
  assert.equal(maps.mat["oak+mdf+oak|18"].code, "");
  assert.equal(maps.mat["blush+mdf|18"].code, "");
  // changing the surface to a laminate takes the board away again, but not one chosen by hand
  s.ctx.job.surf.brinjal = { type: "none" };
  autoMatch(s.parts, maps, s.ctx.job, [MDF]);
  assert.equal(maps.mat["GSU-brinjal+mdf|18"].code, "");
  assert.equal(maps.mat["brinjal+mdf+brinjal|18"].code, "MDF-MR");
  assert.equal(coreKey(s.parts[2], s.ctx.job), null);
});

test("cost: rates, both sides, primer on B, and the small panel fee", () => {
  const items = (mat, o, surf) => { const s = setup([["C", "P", mat, o]], { surf: { brinjal: FB, "white primer": { type: "primer" }, clear: { type: "lacquer" }, ...surf } }); return exportItems(s.parts, s.ctx); };
  const total = (mat, o, sheen = "satin") => sprayTotals(items(mat, o), sheen).sum.total;
  assert.equal(total("GSU-brinjal+mdf"), 31.5); // 0.5 m² at £63
  assert.equal(total("GSU-brinjal+mdf", {}, "matt"), 33);
  assert.equal(total("brinjal+mdf+brinjal"), 63);
  assert.equal(total("brinjal+mdf+white primer"), 44.5);
  assert.equal(total("white primer+mdf+white primer"), 26);
  assert.equal(total("clear+mdf"), 21.5);
  const small = sprayTotals(items("brinjal+mdf+brinjal", { l: 500, w: 100, qty: 2 }), "satin").sum; // 0.05 m² each
  assert.equal(small.smallPanels, 2); assert.equal(small.small, 34);
  assert.ok(Math.abs(small.total - (0.05 * 126 * 2 + 34)) < 1e-9);
  assert.equal(sprayTotals(items("brinjal+mdf", { l: 1000, w: 100 }), "satin").sum.smallPanels, 0); // exactly 0.1 m²
});

test("request: exactly the fields in the plan, and never a price", () => {
  const surf = { brinjal: FB, "white primer": { type: "primer" }, clear: { type: "lacquer" } };
  const f = (m, sheen = "satin") => sprayForm(spray(m, { surf }), sheen);
  assert.deepEqual(f("GSU-brinjal+mdf"), { painting_type: "solid", finish: "satin", paint_brand: "Farrow & Ball", paint_color: "Brinjal", panel_a_selected: "true", spray_type_b_side: "" });
  assert.deepEqual(f("brinjal+mdf+brinjal", "matt"), { painting_type: "solid", finish: "matt", paint_brand: "Farrow & Ball", paint_color: "Brinjal", panel_a_selected: "true", panel_b_selected: "true", spray_type_b_side: "full" });
  assert.deepEqual(f("brinjal+mdf+white primer"), { painting_type: "solid", finish: "satin", paint_brand: "Farrow & Ball", paint_color: "Brinjal", panel_a_selected: "true", spray_type_b_side: "", primer_b_side: "true" });
  assert.deepEqual(f("white primer+mdf"), { painting_type: "primer", finish: "matt", panel_a_selected: "true", spray_type_b_side: "" });
  assert.equal(f("mdf"), null);
});

test("spray list: every row on the order, in order, matching the cutting list", () => {
  const s = setup([["Cab.2", "Door", "GSU-brinjal+mdf"], ["Cab.1", "Shelf", "brinjal+mdf+brinjal", { qty: 3 }], ["Cab.1", "Batten", "mdf"]]);
  const list = sprayList(s.parts, s.ctx, "Job", new Date(0));
  const rows = exportRows(s.parts, s.ctx).filter(r => !isSectionRow(r));
  assert.deepEqual(list.rows.map(r => [r.code, r.thickness, r.length, r.width, r.quantity, r.description]), rows.map(r => r.slice(0, 6)));
  assert.deepEqual(list.rows.map(r => [r.section, r.spray, !!r.form]), [["Cab.1", "Farrow & Ball Brinjal, both sides", true], ["Cab.1", "None", false], ["Cab.2", "Farrow & Ball Brinjal, side A", true]]);
  assert.ok(!JSON.stringify(list).includes("price"));
});

test("removed parts: their surfaces don't block, and they aren't costed or listed", () => {
  // "hay" is only on the removed part and hasn't been chosen.
  const s = setup([["C", "Door", "brinjal+mdf+brinjal"], ["C", "Panel", "hay+mdf+hay"]], { surf: { brinjal: FB } });
  assert.equal(ids(s, /^surf:/).length, 1);
  editPart(s.ctx.job, s.parts[1], o => { o.removed = true; });
  assert.deepEqual(checks(s.parts, s.ctx).filter(i => i.level === "bad"), []);
  const items = exportItems(s.parts, s.ctx);
  assert.equal(items.length, 1);
  assert.equal(sprayTotals(items, "satin").sum.area, 1); // 1000 × 500, both sides
  assert.equal(sprayList(s.parts, s.ctx, "Job").rows.length, 1);
  assert.deepEqual(sprayChoices(inOrder(s.parts, s.ctx.job), s.ctx.job).map(c => c.v).filter(v => v.includes("hay")), []);
});
