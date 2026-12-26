// What the extension does on CWorkshop: check the order, upload the cutting list, add the spray,
// and compare every row. It never opens the basket or checks out.
// A plain script (not a module), because Chrome injects it. It has no chrome.* calls outside
// runInTab, so the tests can run it against a pretend CWorkshop.
globalThis.clcFlow = (() => {
  // CWorkshop's order statuses that can still be changed: temporary, saved, quoted.
  // Everything else (expired quote, revision, correction, submitted, in production...) is left alone.
  const OPEN = [50, 100, 110];
  const FORM_FIELDS = ["painting_type", "finish", "paint_brand", "paint_color", "panel_a_selected", "panel_b_selected", "spray_type_b_side", "primer_b_side"];
  const EDGES = ["l1", "l2", "w1", "w2"];

  const keyOf = r => [r.section, r.description, r.length, r.width, r.thickness, r.quantity].join("|");
  const plural = (n, w) => `${n} ${w}${n === 1 ? "" : "s"}`;
  const some = a => a.slice(0, 5).join("; ") + (a.length > 5 ? `; and ${a.length - 5} more` : "");
  const formOf = f => JSON.stringify(f ? FORM_FIELDS.map(k => f[k] || "") : null);

  async function sha256(text) {
    const b = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
    return [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, "0")).join("");
  }

  // Rows on the order, each with the section it sits under. Blank rows are skipped.
  function rowsOf(items) {
    const rows = [];
    let section = "";
    for (const i of items) {
      if (i.is_section) { section = i.section_name || ""; continue; }
      if (!i.length) continue;
      const tapes = EDGES.map(k => i[`edging_tape_${k}_id`]);
      rows.push({ id: i.id, key: keyOf({ ...i, section }), description: i.description, code: i.material, taped: tapes.map(Boolean), edgeError: tapes.includes(-1), spraying: i.spraying || null, drilling: !!i.drilling });
    }
    return rows;
  }

  // Pair every row on the list with one on the order. Rows that look the same may be paired
  // either way round, but only if they have the same spray.
  function match(list, rows) {
    const out = [], pairs = [], used = new Set(), byKey = new Map();
    for (const w of list.rows) {
      const k = keyOf(w), f = formOf(w.form);
      if (byKey.has(k) && byKey.get(k) !== f) out.push(`${w.description}: two rows look the same but have different spray`);
      byKey.set(k, f);
      const free = rows.filter(r => r.key === k && !used.has(r.id));
      const same = r => r.code === w.code && r.taped.every((t, i) => t === (w.edges[i] !== ""));
      const r = free.find(same) || free[0];
      if (!r) { out.push(`${w.description}: not on the order`); continue; }
      used.add(r.id);
      if (r.code !== w.code) out.push(`${w.description}: the board is ${r.code}, not ${w.code}`);
      else if (!same(r)) out.push(`${w.description}: the edges are different`);
      if (r.edgeError) out.push(`${w.description}: an edge shows ERR`);
      pairs.push({ want: w, row: r });
    }
    for (const r of rows) if (!used.has(r.id)) out.push(`${r.description}: on the order but not on your list`);
    return { problems: out, pairs };
  }

  // What CWorkshop said about each row: row id -> field -> { message, value }. Rows with nothing
  // wrong are listed too, so only a field with a message counts, as on their own page.
  function uploadErrors(errors, rows) {
    return Object.entries(errors || {}).flatMap(([id, fields]) => Object.values(fields || {}).filter(f => f?.message)
      .map(f => `${rows.find(r => r.id === Number(id))?.description || "A row"}: ${String(f.message).replace(/<[^>]*>/g, " ").trim()}`));
  }

  // Is the spray on a row exactly what was asked for?
  function sprayMatches(f, s) {
    if (!f || !s) return !f === !s;
    return s.painting_type === f.painting_type && s.finish === f.finish
      && (s.paint_brand || "") === (f.paint_brand || "") && (s.paint_color || "") === (f.paint_color || "")
      && !!s.panel_a_selected && !!s.panel_b_selected === !!f.panel_b_selected
      && (s.spray_type_b_side || "") === (f.spray_type_b_side || "") && !!s.primer_b_side === !!f.primer_b_side;
  }

  // Refuse a request that isn't what the converter makes, before anything is sent.
  function badRequest(p) {
    if (p.order != null && !(Number.isInteger(p.order) && p.order > 0)) return "That isn't an order number.";
    if (!p.list?.rows?.length || typeof p.csv !== "string") return "The cutting list is empty.";
    if (p.list.rows.some(r => r.form && Object.keys(r.form).some(k => !FORM_FIELDS.includes(k)))) return "The spray list has something in it that shouldn't be sent.";
    return "";
  }

  function make({ fetch, progress = () => {}, wait = ms => new Promise(r => setTimeout(r, ms)) }) {
    async function request(path, { ms = 30000, ...opt } = {}) {
      const r = await fetch(path, { credentials: "same-origin", cache: "no-store", signal: AbortSignal.timeout(ms), ...opt, headers: { Accept: "application/json", "X-Requested-With": "XMLHttpRequest" } });
      const j = await r.json().catch(() => null);
      if (!j) throw new Error(`CWorkshop gave an answer that couldn't be read (${r.status}).`);
      return j;
    }
    const post = (path, body, ms) => request(path, { method: "POST", body, ms });

    // CWorkshop's session answer holds account details. Only these fields are ever used.
    async function session(order) {
      const s = await request(order ? `/${order}/user/session.json` : "/user/session.json");
      const p = s.project || {};
      return { signedIn: s.logged_in === true && s.is_guest !== true, canEdit: s.can_edit === true, blocked: Number(s.blocked) === 1, id: Number(p.id) || null, name: p.name || "", status: Number(p.status_id) || 0 };
    }
    async function read(order) {
      const j = await request(`/${order}/cuttingList/load.json`);
      if (!Array.isArray(j.items)) throw new Error("Couldn't read the order's cutting list.");
      return rowsOf(j.items);
    }

    // state: "signedout", "new", "missing", "locked" or "ready".
    async function check({ order = null } = {}) {
      const s = await session(order);
      // An order that isn't Kelsey's may not say who is signed in, so ask again without it.
      if (!s.signedIn) return order && (await session(null)).signedIn ? { state: "missing", order } : { state: "signedout" };
      if (!order) return { state: "new" };
      if (s.id !== order) return { state: "missing", order };
      if (!s.canEdit || s.blocked || !OPEN.includes(s.status)) return { state: "locked", order, name: s.name, expired: s.status === 112 };
      const rows = await read(order);
      return { state: "ready", order, name: s.name, rows: rows.length, sprayed: rows.filter(r => r.spraying).length, drilled: rows.filter(r => r.drilling).length, print: await sha256(JSON.stringify(rows)) };
    }

    // expect: the `print` from check, so an order that has changed since is never overwritten.
    // confirmation: 1 (yes) or 2 (no), only when CWorkshop asked something on the last try.
    async function send(p) {
      const bad = badRequest(p);
      if (bad) throw new Error(bad);
      if (await sha256(p.csv) !== p.sha) throw new Error("The cutting list changed on its way to CWorkshop. Nothing was sent.");
      const warnings = [];
      let order = p.order ?? null;
      let where = "Nothing on the order was changed.";
      try {
        progress({ step: "check" });
        let now = await check({ order });
        if (now.state === "new") {
          order = Number((await request("/project/getProjectForTemporaryUser.json")).project?.id) || null;
          if (!order) throw new Error("CWorkshop didn't create the order.");
          now = await check({ order });
          if (now.state !== "ready" || now.rows) throw new Error(`CWorkshop gave order ${order}, which isn't a new empty one.`);
          progress({ step: "created", order });
          if (p.name) {
            await post(`/${order}/orders/rename.json`, new URLSearchParams({ name: p.name })).catch(() => {});
            if ((await session(order)).name !== p.name) warnings.push("The order's name didn't save, so type it in on CWorkshop.");
          }
        } else if (now.state !== "ready") return now;
        else if (now.print !== p.expect) return { state: "changed", order };

        progress({ step: "upload", order });
        const body = new FormData();
        body.append("file", new File([p.csv], "cutting-list.csv", { type: "text/csv" }));
        body.append("mode", "0"); // overwrite
        const q = [1, 2].includes(p.confirmation) ? `?confirmation=${p.confirmation}` : "";
        where = "The upload may or may not have gone through, so look at the order.";
        const up = await post(`/${order}/cutlist/upload.json${q}`, body, 120000);
        if (up.confirmation) return { state: "question", order, print: now.print, message: String(up.confirmation.message || ""), yes: String(up.confirmation.yes || "Yes"), no: String(up.confirmation.no || "No") };
        if (!up.success) throw new Error(`CWorkshop didn't take the cutting list: ${up.error?.message || "no reason given"}`);
        where = "The cutting list is on the order, but no spray.";

        progress({ step: "compare", order });
        let rows = await read(order);
        for (let i = 0; i < 3 && rows.length !== p.list.rows.length; i++) { await wait(1500); rows = await read(order); }
        const { problems, pairs } = match(p.list, rows);
        problems.unshift(...uploadErrors(up.errors, rows));
        if (rows.some(r => r.spraying)) problems.push("The new list already has spray on it");
        if (problems.length) throw new Error(`Something isn't right on the order. ${some(problems)}`);

        const todo = pairs.filter(x => x.want.form);
        let done = 0;
        for (const { want, row } of todo) {
          progress({ step: "spray", order, done, total: todo.length });
          where = `The cutting list is on the order, with spray on ${done} of ${plural(todo.length, "row")}.`;
          const r = await post(`/${order}/cutlist/spray-painting/${row.id}/save.json`, new URLSearchParams(want.form));
          if (Number(r.success) !== 1) throw new Error(`Spray didn't save on ${want.description}.`);
          done++;
        }
        where = "Everything was sent, but the last check didn't pass.";
        progress({ step: "verify", order });
        const last = match(p.list, await read(order));
        const wrong = [...last.problems, ...last.pairs.filter(x => !sprayMatches(x.want.form, x.row.spraying)).map(x => `${x.want.description}: the spray is wrong`)];
        if (wrong.length) throw new Error(some(wrong));
        return { state: "done", order, rows: p.list.rows.length, sprayed: todo.length, warnings };
      } catch (e) {
        const timeout = e?.name === "TimeoutError" || e?.name === "AbortError";
        throw Object.assign(new Error(timeout ? "CWorkshop took too long to answer." : e.message), { order, where });
      }
    }
    return { check, send };
  }

  // Called by background.js in the CWorkshop tab.
  async function runInTab(op, payload) {
    const progress = m => { chrome.runtime.sendMessage({ clc: "progress", progress: m }).catch(() => {}); };
    try {
      return { type: "result", result: await make({ fetch: (...a) => fetch(...a), progress })[op](payload) };
    } catch (e) {
      return { type: "error", message: e.message, order: e.order ?? null, where: e.where || "" };
    }
  }
  return { make, match, rowsOf, sprayMatches, sha256, runInTab };
})();
