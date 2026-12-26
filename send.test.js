import { test } from "node:test";
import assert from "node:assert/strict";
import { parseCSV, readParts, exportCSV, exportRows, sprayList, matKey, reconcileJob, XLSX_HEADERS } from "./core.js";
import "./extension/flow.js";
const { make, sha256, match } = globalThis.clcFlow;

const HEAD = "Sub-Assembly,Description,Copies,Thickness,Width,Length(w/Grain),Material Name,Can Rotate,Model,EB Bottom,EB Top,EB Left,EB Right";
const MDF = { code: "MDF-MR", name: "MR MDF", brand: "MDF Boards", core: "MDF", length: 2440, width: 1220 };
const PARTS = [["Cab.1", "Door", 2, 500, 700, "brinjal+mdf+brinjal", "0.4", "0.4", "", ""], ["Cab.1", "Back", 1, 600, 700, "mdf", "", "", "", ""], ["Cab.2", "Shelf", 1, 300, 800, "GSU-brinjal+mdf", "0.4", "", "", ""]];
async function job(rows = PARTS) {
  const parts = readParts([HEAD, ...rows.map(([c, n, q, w, l, m, ...eb]) => [`"${c}"`, n, q, 18, w, l, m, "Yes", "Job", ...eb].join(","))].join("\n"));
  const ctx = { maps: { mat: Object.fromEntries(parts.map(p => [matKey(p), { code: "MDF-MR" }])), edge: {} }, job: { over: {}, ignored: [], surf: { brinjal: { type: "paint", brand: "Farrow & Ball", colour: "Brinjal" } }, sheen: "satin" }, catByCode: new Map([["MDF-MR", MDF]]) };
  const csv = exportCSV(parts, ctx);
  return { parts, ctx, payload: { csv, sha: await sha256(csv), list: { rows: sprayList(parts, ctx, "Job").rows }, name: "Job" } };
}

// A pretend CWorkshop. orders: number -> { status, canEdit, name, items }. hooks change its answers.
function shop({ orders = {}, signedIn = true, hooks = {} } = {}) {
  const calls = [];
  let id = 1000;
  const answer = j => ({ status: 200, json: async () => structuredClone(j) });
  const fetch = async (path, opt = {}) => {
    const method = opt.method || "GET";
    calls.push(`${method} ${path}`);
    assert.ok(!/checkout|basket|optimize/.test(path), "must never go near the basket or checkout");
    const [, n, rest] = /^\/(\d+)?\/?(.*)$/.exec(path), o = orders[n];
    if (hooks.before) { const h = hooks.before(method, path, orders); if (h) return answer(h); }
    if (rest === "user/session.json") {
      if (n && !o) return answer({ success: 0, error: { code: 404 } });
      return answer({ logged_in: signedIn, is_guest: !signedIn, can_edit: o ? o.canEdit ?? true : true, blocked: 0, user: { password: "never used" }, project: o ? { id: +n, name: o.name, status_id: o.status ?? 100 } : null });
    }
    if (rest === "project/getProjectForTemporaryUser.json") { orders[222900] = { name: "Order 1", items: [{ id: 1, length: null }] }; return answer({ success: 1, project: { id: 222900 } }); }
    if (rest === "cuttingList/load.json") return answer({ items: o.items });
    if (rest === "orders/rename.json") { o.name = opt.body.get("name"); return answer({ success: 1 }); }
    if (rest.startsWith("cutlist/upload.json")) {
      assert.equal(opt.body.get("mode"), "0");
      const tape = v => (v === "" ? null : 7);
      o.items = parseCSV(await opt.body.get("file").text()).slice(1).map(r => (r[10] === "Section name" ? { id: id++, is_section: true, section_name: r[0] }
        : { id: id++, material: r[0], thickness: +r[1], length: +r[2], width: +r[3], quantity: +r[4], description: r[5], edging_tape_l1_id: tape(r[6]), edging_tape_l2_id: tape(r[7]), edging_tape_w1_id: tape(r[8]), edging_tape_w2_id: tape(r[9]), spraying: null }));
      hooks.uploaded?.(o);
      // As the real one does: every row is listed, whether or not anything is wrong with it.
      return answer({ success: 1, errors: Object.fromEntries(o.items.filter(i => i.length).map((i, k) => [i.id, k ? {} : { material: { message: null, value: i.material } }])) });
    }
    const m = /^cutlist\/spray-painting\/(\d+)\/save\.json$/.exec(rest);
    if (m) {
      const f = Object.fromEntries(opt.body), t = v => v === "true";
      o.items.find(i => i.id === +m[1]).spraying = { ...f, panel_a_selected: t(f.panel_a_selected), panel_b_selected: t(f.panel_b_selected), primer_b_side: t(f.primer_b_side) };
      return answer({ success: 1 });
    }
    throw new Error("Unexpected request: " + path);
  };
  const steps = [];
  return { orders, calls, steps, fetch, posts: () => calls.filter(c => c.startsWith("POST")), flow: make({ fetch, progress: p => steps.push(p), wait: async () => {} }) };
}

test("CSV: the same rows as the .xlsx, and a comma in a cabinet name survives", async () => {
  const { parts, ctx } = await job([["Cab 1, left", "Door", 1, 500, 700, "mdf", "", "", "", ""]]);
  const back = parseCSV(exportCSV(parts, ctx));
  assert.deepEqual(back[0], XLSX_HEADERS);
  assert.deepEqual(back.slice(1), exportRows(parts, ctx).map(r => r.map(String)));
  assert.equal(back[1][0], "Cab 1, left");
});

test("the order number is kept with the job's saved edits", async () => {
  const { parts } = await job();
  assert.deepEqual(reconcileJob({ cw: { order: 5, name: "x" } }, parts).job.cw, { order: 5, name: "x" });
  assert.equal("cw" in reconcileJob(null, parts).job, false);
});

test("first send: creates the order, names it, uploads, sprays, reads back", async () => {
  const { payload } = await job(), s = shop();
  assert.deepEqual(await s.flow.check({ order: null }), { state: "new" });
  assert.equal(s.posts().length, 0);
  const r = await s.flow.send({ ...payload, order: null });
  assert.deepEqual(r, { state: "done", order: 222900, rows: 3, sprayed: 2, warnings: [] });
  assert.equal(s.orders[222900].name, "Job");
  assert.deepEqual(s.steps.find(x => x.step === "created"), { step: "created", order: 222900 });
  const door = s.orders[222900].items.find(i => i.description === "Cab.1 Door");
  assert.equal(door.spraying.paint_color, "Brinjal");
  assert.equal(door.spraying.panel_b_selected, true);
  assert.equal(s.orders[222900].items.find(i => i.description === "Cab.1 Back").spraying, null);
});

test("sending again overwrites the same order, after a check that says what's there", async () => {
  const { payload } = await job(), s = shop();
  await s.flow.send({ ...payload, order: null });
  const c = await s.flow.check({ order: 222900 });
  assert.deepEqual([c.state, c.rows, c.sprayed, c.drilled], ["ready", 3, 2, 0]);
  const r = await s.flow.send({ ...payload, order: 222900, expect: c.print });
  assert.equal(r.state, "done");
  assert.equal(s.calls.filter(x => x.includes("getProjectForTemporaryUser")).length, 1);
});

test("an order that has changed since the check isn't touched", async () => {
  const { payload } = await job(), s = shop();
  await s.flow.send({ ...payload, order: null });
  const c = await s.flow.check({ order: 222900 }), before = s.posts().length;
  s.orders[222900].items.find(i => i.length).quantity++;
  assert.equal((await s.flow.send({ ...payload, order: 222900, expect: c.print })).state, "changed");
  assert.equal((await s.flow.send({ ...payload, order: 222900 })).state, "changed"); // no check at all
  assert.equal(s.posts().length, before);
});

test("orders that can't be changed are never touched", async () => {
  const { payload } = await job();
  for (const o of [{ status: 400, canEdit: false }, { status: 400 }, { status: 110, canEdit: false }, { status: 112 }, { status: 120 }, { status: 0 }]) {
    const s = shop({ orders: { 222569: { name: "Kendalmere", items: [], ...o } } });
    assert.equal((await s.flow.check({ order: 222569 })).state, "locked");
    assert.equal((await s.flow.send({ ...payload, order: 222569, expect: "x" })).state, "locked");
    assert.equal(s.posts().length, 0);
  }
});

test("signed out, or not Kelsey's order: nothing is created or sent", async () => {
  const { payload } = await job();
  const out = shop({ signedIn: false });
  assert.equal((await out.flow.send({ ...payload, order: null })).state, "signedout");
  assert.equal(out.calls.some(c => c.includes("getProject")), false);
  assert.equal((await shop().flow.check({ order: 5 })).state, "missing");
});

test("a new order that isn't empty is never used", async () => {
  const { payload } = await job();
  const s = shop({ hooks: { before: (m, p, orders) => { if (p.includes("getProject")) { orders[7] = { name: "Real job", items: [{ id: 1, length: 500 }] }; return { project: { id: 7 } }; } } } });
  await assert.rejects(s.flow.send({ ...payload, order: null }), /isn't a new empty one/);
  assert.equal(s.posts().length, 0);
});

test("a changed file or a price in the request is refused before anything is sent", async () => {
  const { payload } = await job(), s = shop();
  await assert.rejects(s.flow.send({ ...payload, csv: payload.csv + " ", order: null }), /changed on its way/);
  const list = structuredClone(payload.list); list.rows[0].form.price_override = "1";
  await assert.rejects(s.flow.send({ ...payload, list, order: null }), /shouldn't be sent/);
  await assert.rejects(s.flow.send({ ...payload, order: "5/x" }), /order number/);
  assert.equal(s.calls.length, 0);
});

test("CWorkshop's own question is passed back, and the answer is sent", async () => {
  const { payload } = await job();
  const s = shop({ hooks: { before: (m, p) => (p.endsWith("upload.json") ? { confirmation: { message: "Sure?", yes: "Yes", no: "No" } } : null) } });
  const r = await s.flow.send({ ...payload, order: null });
  assert.deepEqual([r.state, r.message, r.order], ["question", "Sure?", 222900]);
  assert.equal((await s.flow.send({ ...payload, order: r.order, expect: r.print, confirmation: 1 })).state, "done");
  assert.ok(s.calls.includes("POST /222900/cutlist/upload.json?confirmation=1"));
});

test("a row that comes back wrong stops it before any spray", async () => {
  const { payload } = await job(), row = o => o.items.find(i => i.length);
  const cases = [[o => { row(o).width = 1; }, /not on the order/], [o => { row(o).material = "X"; }, /board is X/], [o => { row(o).edging_tape_l1_id = -1; }, /ERR/], [o => { row(o).edging_tape_l1_id = null; }, /edges are different/], [o => { o.items.push({ ...row(o), id: 9 }); }, /not on your list/]];
  for (const [uploaded, re] of cases) {
    const s = shop({ hooks: { uploaded } });
    await assert.rejects(s.flow.send({ ...payload, order: null }), e => { assert.match(e.message, re); assert.match(e.where, /no spray/); assert.equal(e.order, 222900); return true; });
    assert.equal(s.calls.some(c => c.includes("spray-painting")), false);
  }
});

test("a real message from CWorkshop stops it, and says which row", async () => {
  const { payload } = await job(), s = shop();
  const real = make({ wait: async () => {}, fetch: async (path, opt) => {
    const r = await s.fetch(path, opt);
    if (!path.includes("upload.json")) return r;
    const j = await r.json(), id = Object.keys(j.errors)[1];
    j.errors[id] = { length: { message: "<b>Too long</b>", value: 9 } };
    return { status: 200, json: async () => j };
  } });
  await assert.rejects(real.send({ ...payload, order: null }), e => { assert.match(e.message, /Cab\.1 \w+: Too long/); assert.match(e.where, /no spray/); return true; });
  assert.equal(s.calls.some(c => c.includes("spray-painting")), false);
});

test("spray stops at the first failure and says how far it got", async () => {
  const { payload } = await job();
  let n = 0;
  const s = shop({ hooks: { before: (m, p) => (p.includes("spray-painting") && ++n === 2 ? { success: 0 } : null) } });
  await assert.rejects(s.flow.send({ ...payload, order: null }), e => { assert.match(e.message, /Cab.2 Shelf/); assert.match(e.where, /1 of 2 rows/); return true; });
});

test("spray that saved wrongly is caught when it's read back", async () => {
  const { payload } = await job();
  const s = shop({ hooks: { before: (m, p) => (p.includes("spray-painting") ? { success: 1 } : null) } }); // says yes, saves nothing
  await assert.rejects(s.flow.send({ ...payload, order: null }), /the spray is wrong/);
});

test("rows that look the same: fine with the same spray, a problem without", () => {
  const w = { section: "", description: "A", length: 1, width: 1, thickness: 1, quantity: 1, code: "X", edges: ["", "", "", ""], form: null };
  const r = { key: "|A|1|1|1|1", description: "A", code: "X", taped: [false, false, false, false] };
  const rows = [{ ...r, id: 1, taped: [true, false, false, false] }, { ...r, id: 2 }];
  const m = match({ rows: [w, { ...w, edges: [1, "", "", ""] }] }, rows);
  assert.deepEqual([m.problems, m.pairs.map(p => p.row.id)], [[], [2, 1]]);
  assert.equal(match({ rows: [w, { ...w, form: { finish: "matt" } }] }, rows).problems.some(p => /different spray/.test(p)), true);
});
