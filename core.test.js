import { test } from "node:test";
import assert from "node:assert/strict";
import { readParts, resolve, checks, exportRows as allRows, isSectionRow, groupParts, SECTION_MARK, LOOSE, suggestTape, hasTape, description, editPart, reconcileJob, inOrder, isRemoved, sprayList, SCRIBE, TAPES, XLSX_HEADERS, tapesFor } from "./core.js";

const DECOR = { code: "W1000-ST9", name: "Premium White", brand: "Egger", core: "MFC", length: 2800, width: 2070 };
const HEAD = "Sub-Assembly,Description,Copies,Thickness,Width,Length(w/Grain),Material Name,Can Rotate,Model,EB Bottom,EB Top,EB Left,EB Right";

const MDF = { code: "MDF-MR", name: "MR MDF", brand: "MDF Boards", core: "MDF", length: 2440, width: 1220 };
const q = v => (/[",\n]/.test(String(v)) ? '"' + String(v).replace(/"/g, '""') + '"' : v);
// rows: [cabinet, name, [bottom, top, left, right], { qty, l, w }]
const csvOf = rows => [HEAD, ...rows.map(([cab, name, eb, o = {}]) => [cab, name, o.qty ?? 1, 18, o.w ?? 500, o.l ?? 700, "W1000 ST9", "Yes", "Job", ...eb].map(q).join(","))].join("\n");
// over keys "p1", "p2"... mean the 1st, 2nd... row.
function setup(rows, { edgeRules = {}, over = {}, decor = DECOR } = {}) {
  const parts = readParts(csvOf(rows));
  const byRow = Object.fromEntries(Object.entries(over).map(([k, v]) => [/^p\d+$/.test(k) ? parts[k.slice(1) - 1].id : k, v]));
  const ctx = {
    maps: { mat: decor ? { "W1000 ST9|18": { code: decor.code } } : {}, edge: edgeRules },
    job: { over: byRow, ignored: [] },
    catByCode: new Map([[DECOR.code, DECOR], [MDF.code, MDF]]),
  };
  return { parts, ctx };
}
const byName = (parts, name) => parts.find(p => p.name === name);
const exportRows = (parts, ctx) => allRows(parts, ctx).filter(r => !isSectionRow(r)); // parts only, no section headings
const EDGE_COLS = [6, 7, 8, 9], FINISH = 10;
const kinds = (parts, ctx) => checks(parts, ctx).map(i => i.kind);

test("Scribe is the last tape option and has no tape", () => {
  assert.equal(TAPES.at(-1).v, SCRIBE);
  assert.equal(hasTape(SCRIBE), false);
  assert.equal(hasTape("0"), false);
  assert.equal(hasTape(null), false);
  assert.equal(hasTape("1"), true);
  assert.equal(suggestTape(null, "X"), SCRIBE);
});

test("1. letter X resolves to Scribe and exports blank", () => {
  const { parts, ctx } = setup([["Cab 1", "Gable", ["B", "B", "B", "X"]]]);
  const r = resolve(parts[0], ctx);
  assert.equal(r.edges[3].v, SCRIBE);
  assert.equal(r.edges[3].src, "suggest");
  const [row] = exportRows(parts, ctx);
  assert.deepEqual(EDGE_COLS.map(i => row[i]), [1, 1, 1, ""]);
  assert.equal(row[FINISH], "RD");
});

test("2. an edge set to Scribe by hand exports blank; the others keep their tape", () => {
  const { parts, ctx } = setup([["Cab 1", "Shelf", ["B", "B", "B", "B"]]], { over: { p1: { edges: [null, SCRIBE, null, null] } } });
  assert.equal(resolve(parts[0], ctx).edges[1].src, "edit");
  const [row] = exportRows(parts, ctx);
  assert.deepEqual(EDGE_COLS.map(i => row[i]), [1, "", 1, 1]);
  assert.equal(row[FINISH], "RD");
});

test("3. a part with only Scribe/None edges has a blank edge finish", () => {
  const { parts, ctx } = setup([["Cab 1", "Filler", ["X", "", "X", ""]], ["Cab 1", "Panel", ["B", "", "", ""]]], { over: { p2: { edges: [SCRIBE, null, null, null] } } });
  for (const row of exportRows(parts, ctx)) {
    assert.deepEqual(EDGE_COLS.map(i => row[i]), ["", "", "", ""]);
    assert.equal(row[FINISH], "");
  }
});

test("4. no exported cell is ever NaN or 'scribe'", () => {
  const { parts, ctx } = setup([
    ["Cab 1", "Left End", ["B", "B", "X", ""]],
    ["Cab 1", "Right End", ["B", "B", "", ""]],
    ["Cab 1", "Gable", ["X", "X", "X", "X"]],
    ["Cab 1", "Shelf", ["B", "B", "B", "X"]],
    ["Cab 2", "Door", ["B", "B", "B", "B"]],
  ], { over: { p5: { edges: [SCRIBE, "0", "2", "0.4"] } } });
  const rows = exportRows(parts, ctx);
  assert.equal(rows.length, 5);
  for (const row of rows) {
    assert.equal(row.length, XLSX_HEADERS.length);
    for (const cell of row) {
      assert.ok(!Number.isNaN(cell), `NaN in ${JSON.stringify(row)}`);
      assert.notEqual(String(cell).toLowerCase(), SCRIBE);
    }
  }
  assert.deepEqual(EDGE_COLS.map(i => rows[4][i]), ["", "", 2, 0.4]);
});

test("5. Left End with Scribe vs Right End with None: no pair warning", () => {
  const { parts, ctx } = setup([["Cab 1", "Left End", ["B", "B", "X", ""]], ["Cab 1", "Right End", ["B", "B", "", ""]]]);
  assert.equal(resolve(parts[0], ctx).edges[2].v, SCRIBE);
  assert.ok(!kinds(parts, ctx).includes("pair"));
  // control: a real difference still warns
  const c = setup([["Cab 1", "Left End", ["B", "B", "B", ""]], ["Cab 1", "Right End", ["B", "B", "", ""]]]);
  assert.ok(kinds(c.parts, c.ctx).includes("pair"));
});

test("6. three banded edges plus Scribe: no warning and no crash", () => {
  const { parts, ctx } = setup([["Cab 1", "Shelf", ["B", "B", "B", "X"]]]);
  let k;
  assert.doesNotThrow(() => { k = kinds(parts, ctx); });
  assert.ok(!k.includes("partial"));
  // control: three banded plus a plain empty edge still warns
  const c = setup([["Cab 1", "Shelf", ["B", "B", "B", ""]]]);
  assert.ok(kinds(c.parts, c.ctx).includes("partial"));
});

test("7. changing Scribe to None on an unbanded visible part brings back 'no banding'", () => {
  const rows = [["Cab 1", "Gable", ["", "", "", "X"]]];
  const a = setup(rows);
  assert.ok(!kinds(a.parts, a.ctx).includes("none"));
  const b = setup(rows, { over: { p1: { edges: [null, null, null, "0"] } } });
  assert.ok(kinds(b.parts, b.ctx).includes("none"));
});

test("a saved None rule for an X edge stays None", () => {
  const { parts, ctx } = setup([["Cab 1", "Shelf", ["B", "B", "B", "X"]]], { edgeRules: { [DECOR.code + "|X"]: "0" } });
  const e = resolve(parts[0], ctx).edges[3];
  assert.equal(e.v, "0");
  assert.equal(e.src, "rule");
});

/* ---------- part ids ---------- */
// Simulate saving a job, re-exporting the CSV, and loading it again.
function reload(job, rows) {
  const parts = readParts(csvOf(rows));
  const { job: j, dropped } = reconcileJob(JSON.parse(JSON.stringify(job)), parts);
  const ctx = { maps: { mat: { "W1000 ST9|18": { code: DECOR.code } }, edge: {} }, job: j, catByCode: new Map([[DECOR.code, DECOR]]) };
  return { parts, ctx, dropped };
}
const BASE = [["Cab 1", "Shelf", ["B", "B", "", ""]], ["Cab 1", "Door", ["B", "B", "B", "B"]], ["Cab 2", "Shelf", ["B", "B", "", ""]]];

test("ids 1. adding a row at the top, or reordering rows, keeps edits on the right parts", () => {
  const { parts, ctx } = setup(BASE);
  const shelf2 = parts[2];
  editPart(ctx.job, shelf2, o => { o.edges = [null, null, "2", null]; o.name = "Top shelf"; });
  ctx.job.ignored.push("none:" + parts[1].id, "mat:W1000 ST9|18");

  for (const rows of [[["Cab 0", "Plinth", ["", "", "", ""]], ...BASE], [BASE[2], BASE[0], BASE[1]]]) {
    const r = reload(ctx.job, rows);
    assert.deepEqual(r.dropped, []);
    const moved = r.parts.find(p => p.cab === "Cab 2");
    const res = resolve(moved, r.ctx);
    assert.equal(res.edges[2].v, "2");
    assert.equal(res.name, "Top shelf");
    for (const p of r.parts) if (p !== moved) { assert.equal(resolve(p, r.ctx).edges[2].src === "edit", false); assert.equal(resolve(p, r.ctx).renamed, false); }
    assert.deepEqual(r.ctx.job.ignored, ctx.job.ignored);
  }
});

test("ids 2. changing a part's size drops its edit, reports it, and doesn't move it", () => {
  const { parts, ctx } = setup(BASE);
  editPart(ctx.job, parts[0], o => { o.edges = ["2", null, null, null]; });
  ctx.job.ignored.push("none:" + parts[0].id, "none:" + parts[1].id);
  const rows = [[...BASE[0].slice(0, 3), { l: 720 }], BASE[1], BASE[2]];
  const r = reload(ctx.job, rows);
  assert.deepEqual(r.dropped.map(d => [d.cab, d.name]), [["Cab 1", "Shelf"]]);
  assert.deepEqual(r.ctx.job.over, {});
  for (const p of r.parts) assert.ok(resolve(p, r.ctx).edges.every(e => e.src !== "edit"));
  assert.deepEqual(r.ctx.job.ignored, ["none:" + parts[1].id]); // the ignored check for the changed part is gone
});

test("ids 3. identical parts get different ids; ids are safe with commas, quotes and spaces", () => {
  const odd = 'Door, "tall" left & <b>';
  const { parts } = setup([["Cab 1", odd, ["B", "", "", ""]], ["Cab 1", odd, ["B", "", "", ""]], ["Cab 1", odd, ["B", "", "", ""]], ["Cab 1", "Shelf", ["", "", "", ""]]]);
  assert.equal(parts[0].name, odd);
  const ids = parts.map(p => p.id);
  assert.equal(new Set(ids).size, 4);
  assert.deepEqual(ids.slice(1, 3), [ids[0] + "-1", ids[0] + "-2"]);
  for (const id of ids) assert.match(id, /^[A-Za-z0-9-]+$/);
  // quantity is not part of the id
  assert.equal(setup([["Cab 1", "Shelf", ["", "", "", ""], { qty: 4 }]]).parts[0].id, ids[3]);
});

/* ---------- numeric edge codes ---------- */
test("codes 4. numeric edge codes pick that tape; others unchanged", () => {
  const mfc = setup([["Cab 1", "Door", ["0.4", "1.0", "0.40", "2"]]]);
  assert.deepEqual(resolve(mfc.parts[0], mfc.ctx).edges.map(e => e.v), ["0.4", "1", "0.4", "2"]);
  const mdf = setup([["Cab 1", "Door", ["2", "", "", ""]]], { decor: MDF });
  assert.equal(resolve(mdf.parts[0], mdf.ctx).edges[0].v, "2");
  // no board matched yet
  const none = setup([["Cab 1", "Door", ["0.6", "1.0", "", ""]]], { decor: null });
  assert.deepEqual(resolve(none.parts[0], none.ctx).edges.slice(0, 2).map(e => e.v), ["0.6", "1"]);
  // 0.8 is not a tape: unset, and blocks download
  const odd = setup([["Cab 1", "Door", ["0.8", "1", "1", "1"]]]);
  assert.equal(resolve(odd.parts[0], odd.ctx).edges[0].src, "missing");
  assert.ok(checks(odd.parts, odd.ctx).some(i => i.kind === "edge" && i.level === "bad"));
  // a saved rule and a manual edit beat the number
  const ruled = setup([["Cab 1", "Door", ["0.4", "0.8", "", ""]]], { edgeRules: { [DECOR.code + "|0.4"]: "1", [DECOR.code + "|0.8"]: "0.6" }, over: { p1: { edges: [null, null, "2", null] } } });
  assert.deepEqual(resolve(ruled.parts[0], ruled.ctx).edges.map(e => e.v), ["1", "0.6", "2", "0"]);
  // letters as before
  assert.equal(suggestTape(DECOR, "P"), "1");
  assert.equal(suggestTape(DECOR, "S"), "1");
  assert.equal(suggestTape(MDF, "P"), "0.4");
  assert.equal(suggestTape(MDF, "S"), "0.4");
  assert.equal(suggestTape(null, "P"), null);
  assert.equal(suggestTape(MDF, "X"), SCRIBE);
});

/* ---------- part names ---------- */
test("names 5. a rename changes the export, not the id, other edits or which checks appear", () => {
  const rows = [["Cab 1", "Left End", ["B", "B", "B", ""]], ["Cab 1", "Right End", ["B", "B", "", ""]], ["Cab 1", "Gable", ["", "", "", ""]], ["Cab 1", "Back", ["", "", "", ""]]];
  const { parts, ctx } = setup(rows);
  const before = checks(parts, ctx).map(i => i.id).sort();
  assert.ok(before.some(i => i.startsWith("pair:")) && before.includes("none:" + parts[2].id) && !before.includes("none:" + parts[3].id));

  const left = parts[0], id = left.id;
  editPart(ctx.job, left, o => { o.edges = [null, "2", null, null]; });
  const withEdit = checks(parts, ctx).map(i => i.id).sort();
  editPart(ctx.job, left, o => { o.name = "  Tall side panel with a long name "; });
  editPart(ctx.job, parts[2], o => { o.name = "Back panel" }); // would hide the no-banding check if the new name were used
  editPart(ctx.job, parts[3], o => { o.name = "Front" });     // would show it
  assert.equal(readParts(csvOf(rows))[0].id, id);
  const r = resolve(left, ctx);
  assert.equal(r.name, "Tall side panel with a long name");
  assert.equal(r.edges[1].v, "2");
  assert.equal(ctx.job.over[id].csv.name, "Left End");
  const row = exportRows(parts, ctx).find(x => x[5].startsWith("Cab 1 Tall"));
  assert.equal(row[5], description(left, r.name).text);
  assert.equal(row[5], "Cab 1 Tall side panel with a l");
  assert.equal(row[7], 2);
  const after = checks(parts, ctx);
  assert.deepEqual(after.map(i => i.id).filter(i => !i.startsWith("desc:")).sort(), withEdit.filter(i => !i.startsWith("desc:")));
  assert.ok(after.find(i => i.id === "none:" + parts[2].id).text.includes("Back panel"));

  // clearing restores the CSV name; the edge edit stays
  editPart(ctx.job, left, o => { o.name = ""; });
  assert.equal(resolve(left, ctx).name, "Left End");
  assert.equal(resolve(left, ctx).renamed, false);
  assert.equal(resolve(left, ctx).edges[1].v, "2");
  // a rename alone is an edit; clearing it removes the edit
  editPart(ctx.job, parts[3], o => { o.name = ""; });
  assert.equal(ctx.job.over[parts[3].id], undefined);
});

/* ---------- sections ---------- */
const names = rows => rows.map(r => (isSectionRow(r) ? "# " + r[0] : r[5]));

test("each cabinet exports as a CWorkshop section, in table order, loose parts last", () => {
  const { parts, ctx } = setup([["", "Plinth", ["B", "", "", ""]], ["Cab 10", "Shelf", ["B", "", "", ""]], ["Cab 2", "Door", ["B", "", "", ""]], ["Cab 10", "Back", ["", "", "", ""]]]);
  const rows = allRows(parts, ctx);
  assert.deepEqual(names(rows), ["# Cab 2", "Cab 2 Door", "# Cab 10", "Cab 10 Shelf", "Cab 10 Back", "# " + LOOSE, "Plinth"]);
  assert.deepEqual(groupParts(parts).map(([g]) => g), ["Cab 2", "Cab 10", LOOSE]);
  assert.deepEqual(rows[0], ["Cab 2", "", "", "", "", "", "", "", "", "", SECTION_MARK, ""]);
  assert.equal(rows[0].length, XLSX_HEADERS.length);
  assert.equal(XLSX_HEADERS[10], "Edge finish");
});

test("a cabinet with nothing to order gets no section", () => {
  const { parts, ctx } = setup([["Cab 1", "Door", ["B", "", "", ""]], ["Cab 2", "Door", ["B", "", "", ""]]]);
  parts[0].mat = "Not ordered"; ctx.maps.mat["Not ordered|18"] = { code: "", skip: true };
  assert.deepEqual(names(allRows(parts, ctx)), ["# Cab 2", "Cab 2 Door"]);
});

test("loose parts only: no section headings", () => {
  const { parts, ctx } = setup([["", "Plinth", ["B", "", "", ""]]]);
  assert.deepEqual(names(allRows(parts, ctx)), ["Plinth"]);
});

test("identical parts merge inside a section, never across sections", () => {
  // Long cabinet names cut to the same 30-character description used to merge together.
  const a = "Utility Room Tall Cabinet Number One", b = "Utility Room Tall Cabinet Number Two";
  const eb = ["B", "", "", ""];
  const { parts, ctx } = setup([[a, "Shelf", eb], [a, "Shelf", eb], [b, "Shelf", eb]]);
  const rows = allRows(parts, ctx);
  assert.equal(rows.length, 4);
  assert.equal(rows[1][4], 2);
  assert.equal(rows[3][4], 1);
  assert.equal(rows[1][5], rows[3][5]);
});

test("section names keep symbols and are cut to 50 characters", () => {
  const sym = "Cab.1 (L/R) & Kid's £ é", long = "A very long cabinet name that goes well past the fifty limit";
  const { parts, ctx } = setup([[sym, "Door", ["B", "", "", ""]], [long, "Door", ["B", "", "", ""]]]);
  const heads = allRows(parts, ctx).filter(isSectionRow).map(r => r[0]);
  assert.ok(heads.includes(sym));
  assert.ok(heads.includes(long.slice(0, 50).trim()));
});

/* ---------- removing parts from the order ---------- */
const remove = (job, p) => editPart(job, p, o => { o.removed = true; });

test("remove 1. a removed part is missing from the export, the spray list and the checks", () => {
  // Left/Right pair that differs, a part with no banding, and an edge with no tape decided.
  const rows = [["Cab 1", "Left End", ["B", "B", "B", ""]], ["Cab 1", "Right End", ["B", "B", "", ""]], ["Cab 1", "Gable", ["", "", "", ""]], ["Cab 1", "Door", ["0.8", "1", "1", "1"]]];
  const { parts, ctx } = setup(rows);
  assert.deepEqual(new Set(kinds(parts, ctx)), new Set(["pair", "partial", "none", "edge"]));
  for (const i of [1, 2, 3]) remove(ctx.job, parts[i]);
  assert.ok(!kinds(parts, ctx).some(k => ["pair", "none", "edge"].includes(k)));
  assert.deepEqual(names(allRows(parts, ctx)), ["# Cab 1", "Cab 1 Left End"]);
  assert.equal(sprayList(parts, ctx, "Job").rows.length, 1);
  assert.equal(inOrder(parts, ctx.job).length, 1);
});

test("remove 2. a board that only removed parts use doesn't block anything", () => {
  const { parts, ctx } = setup([["Cab 1", "Door", ["B", "", "", ""]], ["Cab 1", "Plinth", ["B", "", "", ""]]]);
  parts[1].mat = "Unknown board"; // no CWorkshop code for it
  const bad = () => checks(parts, ctx).filter(i => i.level === "bad").map(i => i.kind);
  assert.deepEqual(bad(), ["material"]);
  remove(ctx.job, parts[1]);
  assert.deepEqual(bad(), []);
});

test("remove 3. a cabinet with every part removed gets no section", () => {
  const { parts, ctx } = setup([["Cab 1", "Door", ["B", "", "", ""]], ["Cab 1", "Shelf", ["B", "", "", ""]], ["Cab 2", "Door", ["B", "", "", ""]]]);
  remove(ctx.job, parts[0]); remove(ctx.job, parts[1]);
  assert.deepEqual(names(allRows(parts, ctx)), ["# Cab 2", "Cab 2 Door"]);
  remove(ctx.job, parts[2]);
  assert.deepEqual(allRows(parts, ctx), []);
});

test("remove 4. removing one of two identical parts leaves the other, whatever the quantity", () => {
  const row = ["Cab 1", "Shelf", ["B", "", "", ""], { qty: 3 }];
  const { parts, ctx } = setup([row, row]);
  assert.equal(exportRows(parts, ctx)[0][4], 6); // merged
  remove(ctx.job, parts[1]);
  const out = exportRows(parts, ctx);
  assert.equal(out.length, 1);
  assert.equal(out[0][4], 3);
  assert.ok(!isRemoved(parts[0], ctx.job));
});

test("remove 5. survives reconcileJob; restoring keeps the other edits", () => {
  const { parts, ctx } = setup(BASE);
  editPart(ctx.job, parts[1], o => { o.edges = ["2", null, null, null]; o.name = "Tall door"; o.code = MDF.code; });
  remove(ctx.job, parts[1]);
  const r = reload(ctx.job, BASE);
  assert.deepEqual(r.dropped, []);
  const door = r.parts[1];
  assert.ok(isRemoved(door, r.ctx.job));
  assert.equal(exportRows(r.parts, r.ctx).length, 2);
  editPart(r.ctx.job, door, o => { delete o.removed; });
  assert.ok(!isRemoved(door, r.ctx.job));
  const res = resolve(door, r.ctx);
  assert.deepEqual([res.edges[0].v, res.name, res.code], ["2", "Tall door", MDF.code]);
  assert.equal(exportRows(r.parts, r.ctx).length, 3);
  // a removal on its own is an edit; restoring it leaves nothing saved
  remove(r.ctx.job, r.parts[0]);
  assert.deepEqual(Object.keys(r.ctx.job.over[r.parts[0].id]), ["removed", "csv"]);
  editPart(r.ctx.job, r.parts[0], o => { delete o.removed; });
  assert.equal(r.ctx.job.over[r.parts[0].id], undefined);
});

test("remove 6. setting a board on a removed part doesn't bring it back", () => {
  const { parts, ctx } = setup([["Cab 1", "Door", ["B", "", "", ""]], ["Cab 1", "Shelf", ["B", "", "", ""]]]);
  parts[1].mat = "Not ordered"; ctx.maps.mat["Not ordered|18"] = { code: "", skip: true };
  remove(ctx.job, parts[1]);
  editPart(ctx.job, parts[1], o => { o.code = MDF.code; }); // would cancel `skip`
  assert.ok(isRemoved(parts[1], ctx.job));
  assert.equal(resolve(parts[1], ctx).skip, false);
  assert.deepEqual(names(allRows(parts, ctx)), ["# Cab 1", "Cab 1 Door"]);
});

test("remove 7. a removed part whose size changed is reported as removed and now back", () => {
  const { parts, ctx } = setup(BASE);
  remove(ctx.job, parts[0]);
  editPart(ctx.job, parts[1], o => { o.edges = ["2", null, null, null]; });
  const r = reload(ctx.job, [[...BASE[0].slice(0, 3), { l: 720 }], BASE[1], BASE[2]]);
  assert.deepEqual(r.dropped.map(d => [d.cab, d.name, d.removed, d.back]), [["Cab 1", "Shelf", true, true]]);
  assert.equal(exportRows(r.parts, r.ctx).length, 3);
  assert.ok(!isRemoved(r.parts[0], r.ctx.job));
  // gone from the file altogether: still reported as removed, but not as back
  const g = reload(ctx.job, [BASE[1], BASE[2]]);
  assert.deepEqual(g.dropped.map(d => [d.name, d.removed, d.back]), [["Shelf", true, false]]);
  // an ordinary dropped edit isn't marked as removed
  const e = reload(ctx.job, [BASE[0], [...BASE[1].slice(0, 3), { l: 720 }], BASE[2]]);
  assert.deepEqual(e.dropped.map(d => [d.name, !!d.removed]), [["Door", false]]);
});

/* ---------- scribe by name, and 0.6 veneer tape ---------- */
const VEN = { code: "VEN-OAK", name: "Oak veneer", brand: "Veneered Boards", core: "MDF", length: 2440, width: 1220 };
function on(decor, rows, over) {
  const s = setup(rows, { decor, over });
  s.ctx.catByCode.set(VEN.code, VEN);
  return s;
}

test("'Scribe' in the CSV means scribe, like X, and exports blank", () => {
  // Bottom Kick and FF 4 as CabinetSense exported them
  const { parts, ctx } = on(MDF, [["", "Bottom Kick", ["Scribe", "0.4", "0.4", "0.4"]], ["", "FF 4", ["0.4", "0.4", "Scribe", "Scribe"]]]);
  assert.deepEqual(resolve(parts[0], ctx).edges.map(e => e.v), [SCRIBE, "0.4", "0.4", "0.4"]);
  assert.deepEqual(exportRows(parts, ctx).map(r => EDGE_COLS.map(i => r[i])), [["", 0.4, 0.4, 0.4], [0.4, 0.4, "", ""]]);
  assert.ok(!kinds(parts, ctx).includes("partial"));
  // a saved rule still wins
  ctx.maps.edge["MDF-MR|SCRIBE"] = "0";
  assert.equal(resolve(parts[0], ctx).edges[0].v, "0");
  assert.ok(!kinds(parts, ctx).includes("partial"));
});

test("0.6 is only offered on veneered boards, and blocks download anywhere else", () => {
  assert.ok(!tapesFor(MDF).some(t => t.v === "0.6"));
  assert.ok(!tapesFor(DECOR).some(t => t.v === "0.6"));
  assert.ok(tapesFor(VEN).some(t => t.v === "0.6"));
  const byHand = on(MDF, [["", "FF Support 5", ["0.4", "", "", ""]]], { p1: { edges: ["0.6", null, null, null] } });
  assert.ok(checks(byHand.parts, byHand.ctx).some(i => i.kind === "tape" && i.level === "bad"));
  const inCsv = on(DECOR, [["", "Door", ["0.6", "0.6", "", ""]]]);
  assert.ok(checks(inCsv.parts, inCsv.ctx).some(i => i.kind === "tape"));
  const fine = on(VEN, [["", "Door", ["P", "0.6", "", ""]]]);
  assert.ok(!kinds(fine.parts, fine.ctx).includes("tape"));
});

test("0.6 exports with a square finish, everything else radius", () => {
  const { parts, ctx } = on(VEN, [["", "A", ["0.6", "", "", ""]], ["", "B", ["0.6", "1", "", ""]], ["", "C", ["1", "", "", ""]], ["", "D", ["", "", "", ""]]]);
  assert.deepEqual(exportRows(parts, ctx).map(r => r[FINISH]), ["SQ", "SQ", "RD", ""]);
});

test("a board code that isn't in the catalogue blocks; no catalogue is only a warning", () => {
  const { parts, ctx } = setup([["C", "Side", ["1", "1", "1", "1"]]]);
  assert.equal(kinds(parts, ctx).includes("code"), false);
  ctx.maps.mat["W1000 ST9|18"].code = "W1000-ST99";
  assert.equal(checks(parts, ctx).find(i => i.kind === "code").level, "bad");
  ctx.catByCode = new Map();
  assert.equal(kinds(parts, ctx).includes("code"), false);
  assert.equal(checks(parts, ctx).find(i => i.kind === "nocat").level, "warn");
});

test("a blank, zero or odd quantity blocks until it's settled, and is kept with the job", () => {
  for (const [v, ok] of [["", false], ["0", false], ["-2", false], ["2.5", false], ["two", false], ["3", true], ["3.0", true]]) {
    const { parts, ctx } = setup([["C", "Side", ["1", "1", "1", "1"], { qty: v }]]);
    const issue = checks(parts, ctx).find(i => i.kind === "qty");
    assert.equal(!issue, ok, `quantity "${v}"`);
    assert.equal(parts[0].qty, ok ? 3 : 1);
    if (ok) continue;
    assert.equal(issue.level, "bad");
    editPart(ctx.job, parts[0], o => { o.qtyOk = true; });
    assert.equal(kinds(parts, ctx).includes("qty"), false);
    assert.equal(reconcileJob(ctx.job, parts).job.over[parts[0].id].qtyOk, true);
  }
});
