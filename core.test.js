import { test } from "node:test";
import assert from "node:assert/strict";
import { readParts, resolve, checks, exportRows, suggestTape, hasTape, SCRIBE, TAPES, XLSX_HEADERS } from "./core.js";

const DECOR = { code: "W1000-ST9", name: "Premium White", brand: "Egger", core: "MFC", length: 2800, width: 2070 };
const HEAD = "Sub-Assembly,Description,Copies,Thickness,Width,Length(w/Grain),Material Name,Can Rotate,Model,EB Bottom,EB Top,EB Left,EB Right";

// rows: [cabinet, name, [bottom, top, left, right]]
function setup(rows, { edgeRules = {}, over = {} } = {}) {
  const csv = [HEAD, ...rows.map(([cab, name, eb]) => [cab, name, 1, 18, 500, 700, "W1000 ST9", "Yes", "Job", ...eb].join(","))].join("\n");
  const parts = readParts(csv);
  const ctx = {
    maps: { mat: { "W1000 ST9|18": { code: DECOR.code } }, edge: edgeRules },
    job: { over },
    catByCode: new Map([[DECOR.code, DECOR]]),
  };
  return { parts, ctx };
}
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
