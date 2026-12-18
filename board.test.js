import { test } from "node:test";
import assert from "node:assert/strict";
import { readParts, resolve, checks, matKey, suggestTape, tapesOn, reconcileJob, editPart, SCRIBE } from "./core.js";
import handler, { summarise } from "./api/board.js";

const HEAD = "Sub-Assembly,Description,Copies,Thickness,Width,Length(w/Grain),Material Name,Can Rotate,Model,EB Bottom,EB Top,EB Left,EB Right";
// As CWorkshop answered on 18 December 2026
const b = (t, tapes, o = {}) => ({ t, tapes, spray: true, out: false, ...o });
const MDT = [b(6, []), b(9, []), b(12, ["0.4"]), b(15, ["0.4"]), b(18, ["0.4"]), b(22, ["0.4"])];
const U702 = [b(18, ["1", "2"], { spray: false })];
const PLY = [b(18, [])];
const ASH = [b(6, []), b(13, ["1"]), b(16, ["1", "2"])];
const CAT = new Map([["MDT-MDF", "MDF Boards"], ["U702-ST9", "Egger"], ["BRCPLY-BB-BB", "Plywood"], ["ASH-VN", "Veneered Boards"]].map(([code, brand]) => [code, { id: 1, code, name: code, brand, length: 2800, width: 2070 }]));
const ALL = { "MDT-MDF": MDT, "U702-ST9": U702, "BRCPLY-BB-BB": PLY, "ASH-VN": ASH };

// rows: [cabinet, name, board code, { t, l, w, qty, eb }]
function setup(rows, boards = ALL) {
  const parts = readParts([HEAD, ...rows.map(([c, n, m, o = {}]) => [c, n, o.qty ?? 1, o.t ?? 18, o.w ?? 300, o.l ?? 600, m, "Yes", "Job", ...(o.eb ?? ["", "", "", ""])].join(","))].join("\n"));
  const maps = { mat: Object.fromEntries(parts.map(p => [matKey(p), { code: p.mat }])), edge: {} };
  return { parts, ctx: { maps, job: { over: {}, ignored: [], surf: {}, sheen: "satin" }, catByCode: CAT, boards: new Map(Object.entries(boards)) } };
}
const of = (s, kind) => checks(s.parts, s.ctx).filter(i => i.kind === kind);

test("tape: 6 mm MDF takes none, so the bed strips are flagged once, with a button to remove it", () => {
  const eb = ["0.4", "0.4", "0.4", "0.4"];
  const s = setup([["", "Stile 1", "MDT-MDF", { t: 6, eb }], ["", "Stile 2", "MDT-MDF", { t: 6, eb }], ["", "Rail 1", "MDT-MDF", { t: 6, eb }], ["", "Rail 2", "MDT-MDF", { t: 6, eb }], ["", "Shelf", "MDT-MDF", { eb }]]);
  const [i, ...rest] = of(s, "tape");
  assert.equal(rest.length, 0);
  assert.equal(i.level, "bad");
  assert.equal(i.text, "MDT-MDF 6 mm can't take edge tape");
  assert.equal(i.detail, "4 parts: Stile 1, Stile 2, Rail 1 and 1 more");
  assert.deepEqual(i.fix, { from: "0.4", to: "0" });
  assert.equal(i.parts.length, 4);
});

test("tape: wrong tape for the board", () => {
  const eb = v => [v, "", "", ""];
  // MDF only takes 0.4, so there's one answer; U702 takes 1 or 2, so there isn't
  assert.deepEqual(of(setup([["", "A", "MDT-MDF", { eb: eb("1") }]]), "tape").map(i => [i.text, i.fix]), [["MDT-MDF 18 mm can't take 1 tape, only 0.4", { from: "1", to: "0.4" }]]);
  assert.deepEqual(of(setup([["Cab.2", "Top", "U702-ST9", { eb: eb("0.4") }]]), "tape").map(i => [i.text, i.fix]), [["U702-ST9 18 mm can't take 0.4 tape, only 1 or 2", null]]);
  assert.equal(of(setup([["", "Side Panel", "BRCPLY-BB-BB", { eb: eb("1") }]]), "tape")[0].fix.to, "0");
  // scribe, none and the right tape are fine
  assert.equal(of(setup([["", "A", "MDT-MDF", { eb: ["Scribe", "0.4", "", ""] }], ["", "B", "MDT-MDF", { t: 6, eb: ["Scribe", "", "", ""] }]]), "tape").length, 0);
});

test("tape: only what the board takes is offered, and a letter picks one it takes", () => {
  const s = setup([["", "A", "ASH-VN", { t: 16, eb: ["P", "", "", ""] }]]);
  assert.deepEqual(tapesOn(s.ctx, "MDT-MDF", CAT.get("MDT-MDF"), 18).map(t => t.v), ["0", "0.4", SCRIBE]);
  assert.deepEqual(tapesOn(s.ctx, "MDT-MDF", CAT.get("MDT-MDF"), 6).map(t => t.v), ["0", SCRIBE]);
  // a veneered board would be guessed as 0.6, but this one only takes 1 and 2
  assert.equal(resolve(s.parts[0], s.ctx).edges[0].v, "1");
  assert.equal(suggestTape(CAT.get("ASH-VN"), "P"), "0.6");
  // a letter on a board that takes nothing isn't dropped quietly
  assert.equal(of(setup([["", "A", "MDT-MDF", { t: 9, eb: ["P", "", "", ""] }]]), "tape").length, 1);
});

test("thickness, stock and spray", () => {
  const s = setup([["", "Rail 2", "MDT-MDF", { t: 7 }]]);
  const [i] = of(s, "thickness");
  assert.equal(i.level, "bad"); assert.equal(i.text, "MDT-MDF doesn't come in 7 mm"); assert.match(i.detail, /^1 part\. CWorkshop has 6, 9, 12/);
  assert.equal(of(setup([["", "A", "MDT-MDF"]], { "MDT-MDF": [b(18, ["0.4"], { out: true })] }), "stock")[0].level, "warn");
  const u = setup([["", "A", "U702-ST9"], ["", "B", "MDT-MDF"]]);
  u.ctx.job.surf.hay = { type: "paint", brand: "Farrow & Ball", colour: "Hay" };
  for (const p of u.parts) editPart(u.ctx.job, p, o => { o.spray = "A:hay"; });
  assert.deepEqual(of(u, "nospray").map(i => [i.text, i.for]), [["CWorkshop can't spray U702-ST9 18 mm", "spray"]]);
});

test("a failed lookup is said out loud; one that hasn't finished isn't reported", () => {
  const rows = [["", "A", "MDT-MDF", { t: 6, eb: ["0.4", "", "", ""] }]];
  assert.equal(of(setup(rows, { "MDT-MDF": null }), "live").length, 1);
  const waiting = setup(rows, {});
  assert.equal(of(waiting, "live").length + of(waiting, "thickness").length + of(waiting, "tape").length, 0);
  // without CWorkshop's answer, 0.6 on MDF is still caught
  assert.equal(of(setup([["", "A", "MDT-MDF", { eb: ["0.6", "", "", ""] }]], { "MDT-MDF": null }), "tape")[0].level, "bad");
});

test("odd one out: the Cab.4 shelf", () => {
  const s = setup([["Cab.4", "Shelf Fixed", "MDT-MDF", { l: 282, w: 308 }], ["Cab.4", "Shelf Fixed", "MDT-MDF", { l: 282, w: 50 }], ["Cab.4", "Shelf Fixed", "MDT-MDF", { l: 282, w: 308, qty: 2 }],
    ["Cab.5", "Shelf Fixed", "MDT-MDF", { l: 593, w: 356 }], ["", "FF", "MDT-MDF", { l: 2271, w: 50 }], ["", "FF", "MDT-MDF", { l: 2271, w: 70 }]]);
  const [i, ...rest] = of(s, "odd");
  assert.equal(rest.length, 0); // other cabinets and loose parts are left alone
  assert.equal(i.text, "Cab.4 Shelf Fixed: 1 is 282 × 50, the other 3 are 282 × 308");
  assert.equal(i.level, "warn");
  assert.deepEqual(i.parts, [s.parts[1].id]);
  // a rename doesn't hide it; ignoring lasts through a re-export; removing the part clears it
  editPart(s.ctx.job, s.parts[1], o => { o.name = "Small shelf"; });
  assert.equal(of(s, "odd")[0].id, i.id);
  assert.deepEqual(reconcileJob({ over: {}, ignored: [i.id] }, s.parts).job.ignored, [i.id]);
  editPart(s.ctx.job, s.parts[1], o => { o.removed = true; });
  assert.equal(of(s, "odd").length, 0);
});

test("odd one out: no clear majority lists them all; thickness shows only when it differs", () => {
  const two = setup([["C", "Shelf", "MDT-MDF", { w: 300 }], ["C", "Shelf", "MDT-MDF", { w: 200 }]]);
  assert.match(of(two, "odd")[0].text, /^C Shelf: 1 is 600 × \d00, 1 is 600 × \d00$/);
  assert.equal(of(two, "odd")[0].parts.length, 2);
  const t = setup([["C", "Shelf", "MDT-MDF", { qty: 2 }], ["C", "Shelf", "MDT-MDF", { t: 15 }]]);
  assert.equal(of(t, "odd")[0].text, "C Shelf: 1 is 600 × 300 × 15, the other 2 are 600 × 300 × 18");
});

test("api: sheet sizes of one thickness are combined", () => {
  const v = (id, thickness, o = {}) => ({ id, thickness, visible: true, spray_painting: true, out_of_stock: false, ...o });
  const got = summarise([v(561, 18), v(591, 18, { out_of_stock: true }), v(557, 6), v(9, 30, { visible: false })],
    [{ id: 561, edging_tape: [{ thickness: 0.4 }] }, { id: 591, edging_tape: [] }, { id: 557, edging_tape: [] }]);
  assert.deepEqual(got, [{ t: 6, spray: true, out: false, tapes: [] }, { t: 18, spray: true, out: false, tapes: ["0.4"] }]);
  // a board missing from the tape answer is an error, not "takes no tape"
  assert.throws(() => summarise([v(1, 18)], []));
});

test("api: anything that isn't a board code and id is refused", async () => {
  const calls = [], old = globalThis.fetch; globalThis.fetch = (...a) => { calls.push(a); throw new Error("no"); };
  const run = async q => { let st; const res = { setHeader() {}, status(s) { st = s; return this; }, json() {} }; await handler({ query: q }, res); return st; };
  assert.equal(await run({ code: "MDT-MDF", id: "510&x=1" }), 400);
  assert.equal(await run({ code: "../x?y", id: "510" }), 400);
  assert.equal(calls.length, 0);
  assert.equal(await run({ code: "MDT-MDF", id: "510" }), 502);
  globalThis.fetch = old;
});

test("'no banding' isn't raised on a board that can't be edged", () => {
  const s = setup([["", "Head Board", "BRCPLY-BB-BB"], ["", "Stile 1", "MDT-MDF", { t: 6 }], ["", "Door", "MDT-MDF"]]);
  assert.deepEqual(of(s, "none").map(i => i.text), ["Door has no banding"]);
});
