import { readParts, matKey, autoMatch as matchBoards, suggestTape, resolve, checks, exportRows, exportCSV, exportItems, sprayList, description, roundedCount, hasTape, SCRIBE, codeMatchesTape, editPart, reconcileJob, inOrder, isRemoved, qtyUnsettled, JOB_KEY, groupParts, isSectionRow, LOOSE, TAPES, tapesOn, boardAt, isScribeCode, EDGE_NAMES, XLSX_HEADERS } from "./core.js";
import { SPRAY_TYPES, SHEENS, surfacesIn, surfaceFor, sprayChoices, sprayLabel, sprayTotals, sprayedArea, coreKey } from "./spray.js";
import { FARROW_AND_BALL } from "./paints.js";
import { initSend } from "./send.js";

const MAPS_KEY = "cwc-maps-v2";
const CAT_KEY = "cwc-catalogue-v1";
const $ = id => document.getElementById(id);
const esc = s => String(s ?? "").replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const store = {
  get(k, d) { try { const v = JSON.parse(localStorage.getItem(k)); return v ?? d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} },
};

/* ---------- state ---------- */
let catalogue = [], catByCode = new Map();
let parts = [], jobName = "";
let maps = store.get(MAPS_KEY, { mat: {}, edge: {} });
let job = { over: {}, ignored: [], surf: {}, sheen: "" };
const selected = new Set();
let lastIssues = [];
let editingName = null; // id of the part whose name is being edited

const boards = new Map(); // code -> what CWorkshop can do with it, null if the lookup failed
const checking = new Set(); // codes being looked up
const ctx = () => ({ maps, job, catByCode, boards });
const live = () => inOrder(parts, job); // the parts still on the order
const saveMaps = () => store.set(MAPS_KEY, maps);
const saveJob = () => jobName && store.set(JOB_KEY + jobName, job);

/* ---------- catalogue ---------- */
function setCatalogue(list, fetchedAt, stale) {
  catalogue = list;
  catByCode = new Map(list.map(d => [d.code.toUpperCase(), d]));
  $("catList").innerHTML = list.map(d => `<option value="${esc(d.code)} — ${esc(d.name)} (${esc(d.brand)}, ${esc(d.core)})">`).join("");
  const when = fetchedAt ? new Date(fetchedAt).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" }) : "";
  $("catStatus").textContent = `CWorkshop catalogue: ${list.length} boards${when ? ", updated " + when : ""}${stale ? " (saved copy: couldn't reach CWorkshop just now)" : ""}.`;
  if (parts.length) { autoMatch(); render(); }
}
async function loadCatalogue() {
  const cached = store.get(CAT_KEY, null);
  if (cached?.decors?.length) setCatalogue(cached.decors, cached.fetchedAt, false);
  try {
    const r = await fetch("/api/decors?v=2");
    if (!r.ok) throw new Error(r.status);
    const data = await r.json();
    if (!data.decors?.length) throw new Error("empty");
    store.set(CAT_KEY, data);
    setCatalogue(data.decors, data.fetchedAt, false);
  } catch {
    if (cached?.decors?.length) setCatalogue(cached.decors, cached.fetchedAt, true);
    else $("catStatus").textContent = "Couldn't load the CWorkshop catalogue. You can still type board codes by hand.";
  }
}

/* ---------- board options ---------- */
// Look up the boards in use. Each is asked for once; a failed one is tried again with "Try again".
const boardsInUse = () => [...new Set(live().map(p => resolve(p, ctx())).filter(r => !r.skip && r.decor?.id).map(r => r.code))];
function checkBoards() {
  for (const code of boardsInUse()) {
    if (boards.has(code) || checking.has(code)) continue;
    checking.add(code);
    const d = catByCode.get(code);
    fetch(`/api/board?${new URLSearchParams({ code: d.code, id: d.id })}`, { signal: AbortSignal.timeout(20000) })
      .then(r => (r.ok ? r.json() : Promise.reject(r.status)))
      .then(x => boards.set(code, x.thicknesses?.length ? x.thicknesses : null))
      .catch(() => boards.set(code, null))
      .finally(() => { checking.delete(code); if (!checking.size) renderWhenIdle(); });
  }
}
// Redrawing would throw away a half-typed name or code, so wait until the box is left.
function renderWhenIdle() {
  if (document.activeElement?.matches?.("#work input[type=text]")) setTimeout(renderWhenIdle, 400); else render();
}

/* ---------- loading a CSV ---------- */
function loadText(text, fileName) {
  try {
    parts = readParts(text);
  } catch (err) { toast(err.message); return; }
  jobName = parts.find(p => p.model)?.model || fileName.replace(/\.csv$/i, "").replace(/-CutlistPlus$/i, "");
  const { job: j, dropped } = reconcileJob(store.get(JOB_KEY + jobName, null), parts);
  job = j;
  if (dropped.length) saveJob();
  showDropped(dropped);
  selected.clear(); editingName = null;
  autoMatch();
  $("job").textContent = jobName;
  $("empty").hidden = true; $("work").hidden = false;
  render();
  window.scrollTo({ top: 0 });
}
function loadFile(f) {
  if (!f) return;
  const r = new FileReader();
  r.onload = () => loadText(r.result, f.name);
  r.onerror = () => toast("Couldn't read that file.");
  r.readAsText(f);
}
function autoMatch() {
  matchBoards(parts, maps, job, catalogue);
  saveMaps();
}

function showDropped(dropped) {
  const n = $("dropNotice");
  n.hidden = !dropped.length;
  if (!dropped.length) return;
  n.querySelector(".txt").innerHTML = `<strong>Saved edits dropped for ${dropped.length} part${dropped.length > 1 ? "s" : ""}</strong> because ${dropped.length > 1 ? "they have" : "it has"} changed or ${dropped.length > 1 ? "are" : "is"} no longer in this CSV:
    <ul>${dropped.map(d => `<li>${esc(d.cab ? d.cab + " " : "")}${esc(d.name)}${d.removed ? d.back
      ? " <strong>had been removed from the order and is now back in it.</strong> Remove it again if it still shouldn't be ordered."
      : " had been removed from the order." : ""}</li>`).join("")}</ul>`;
}

/* ---------- rendering ---------- */
function render() {
  if (!parts.length) return;
  checkBoards();
  lastIssues = checks(parts, ctx()).filter(i => !job.ignored.includes(i.id));
  renderMaterials(); renderSpray(); renderEdges(); renderChecks(); renderParts(); renderSummary(); renderBulk();
}

function renderMaterials() {
  const mats = new Map();
  for (const p of live()) { const k = matKey(p); const m = mats.get(k) || { name: p.mat, t: p.t, n: 0 }; m.n += p.qty; mats.set(k, m); }
  let missing = 0;
  $("matBody").innerHTML = [...mats].map(([k, m], i) => {
    const mm = maps.mat[k] || {};
    const d = catByCode.get((mm.code || "").toUpperCase());
    if (!mm.skip && !mm.code) missing++;
    const status = mm.skip ? `<span class="sub">Not ordering from CWorkshop</span>`
      : !mm.code ? `<span class="pill bad">Choose a board</span>`
      : d ? `<span class="sub">${esc(d.name)} · ${esc(d.brand)} · ${esc(d.core)}${mm.auto ? ' · <span class="pill muted">matched automatically</span>' : ""}</span>`
      : `<span class="pill ${catalogue.length ? "bad" : "warn"}">${catalogue.length ? "Not in the CWorkshop catalogue. Check the code." : "Not checked: the catalogue didn't load."}</span>`;
    return `<tr class="${mm.skip ? "off" : ""}">
      <td><input type="checkbox" id="mo${i}" class="mOrder" data-k="${esc(k)}" ${mm.skip ? "" : "checked"} aria-label="Order ${esc(m.name)}"></td>
      <td>${esc(m.name || "(no material)")}</td><td class="num">${m.t}</td><td class="num">${m.n}</td>
      <td><div class="matcell"><input type="text" id="mc${i}" class="mCode ${!mm.skip && !mm.code ? "missing" : ""}" data-k="${esc(k)}" list="catList" value="${esc(mm.code || "")}" placeholder="Search code or name" ${mm.skip ? "disabled" : ""} aria-label="CWorkshop board for ${esc(m.name)}">${status}</div></td>
    </tr>`;
  }).join("");
  $("matHint").textContent = missing ? `${missing} to choose` : "All matched";
}

/* spray: what each surface in the palette means on this job, then the totals to approve */
const gbp = n => "£" + Math.round(n).toLocaleString("en-GB");
const m2 = n => n.toFixed(2) + " m²";
function renderSpray() {
  const surfaces = surfacesIn(live());
  const any = surfaces.length > 0;
  $("sprayNone").hidden = any; $("sprayBox").hidden = !any; $("sheenBox").hidden = !any;
  $("sprayTotals").hidden = true;
  if (!any) { $("sprayHint").textContent = ""; return; }

  let todo = 0;
  $("sprayBody").innerHTML = surfaces.map((x, i) => {
    const s = surfaceFor(x.key, job), k = esc(x.key), paint = s.type === "paint";
    const gap = !s.type || (paint && !(s.brand.trim() && s.colour.trim()));
    if (gap || !s.ok) todo++;
    return `<tr><td>${esc(x.name)}</td><td class="num">${x.n}</td>
      <td><select id="st${i}" class="sType ${s.type ? "" : "missing"}" data-k="${k}" aria-label="Spray for ${esc(x.name)}">
        ${s.type ? "" : '<option value="" selected>Choose</option>'}${SPRAY_TYPES.map(t => `<option value="${t.v}" ${s.type === t.v ? "selected" : ""}>${t.label}</option>`).join("")}</select></td>
      <td>${paint ? `<input type="text" id="sb${i}" class="sText ${s.brand.trim() ? "" : "missing"}" data-k="${k}" data-f="brand" list="brandList" value="${esc(s.brand)}" placeholder="Brand, as CWorkshop lists it" aria-label="Paint brand for ${esc(x.name)}">` : ""}</td>
      <td>${paint ? `<input type="text" id="sc${i}" class="sText ${s.colour.trim() ? "" : "missing"}" data-k="${k}" data-f="colour" value="${esc(s.colour)}" placeholder="Colour name" aria-label="Paint colour for ${esc(x.name)}">` : ""}</td>
      <td>${gap ? "" : s.ok ? '<span class="pill ok">confirmed</span>' : `<button class="btn small" data-confirm="${k}" type="button">Confirm</button>`}</td></tr>`;
  }).join("");
  $("sprayHint").textContent = todo ? `${todo} to choose or confirm` : "All confirmed";
  $("sheen").innerHTML = `${job.sheen ? "" : '<option value="" selected>Choose</option>'}${SHEENS.map(s => `<option value="${s.v}" ${job.sheen === s.v ? "selected" : ""}>${s.label}</option>`).join("")}`;
  $("sheen").classList.toggle("missing", !job.sheen);

  const items = exportItems(parts, ctx());
  const A = sprayTotals(items, job.sheen || "satin"), B = job.sheen ? A : sprayTotals(items, "matt");
  if (!A.lines.length) return;
  const cost = (a, b) => (Math.round(a) === Math.round(b) ? gbp(a) : `${gbp(a)} to ${gbp(b)}`);
  const row = (a, b, tag) => `<tr class="${tag}"><td>${esc(a.label || "Total")}</td><td class="num">${a.panels}</td><td class="num">${m2(a.area)}</td><td class="num">${a.smallPanels ? `${a.smallPanels} (${gbp(a.small)})` : "–"}</td><td class="num">${cost(a.total, b.total)}</td></tr>`;
  $("totalBody").innerHTML = A.lines.map((l, i) => row(l, B.lines[i], "")).join("") + row(A.sum, B.sum, "total");
  $("sprayTotals").hidden = false;
}

function renderEdges() {
  const combos = new Map();
  for (const p of live()) {
    const r = resolve(p, ctx()); if (r.skip || !r.code) continue;
    p.letters.forEach(l => { if (!l) return; const k = r.code + "|" + l; const c = combos.get(k) || { code: r.code, letter: l, n: 0, decor: r.decor, ts: new Set() }; c.n += p.qty; c.ts.add(p.t); combos.set(k, c); });
  }
  if (!combos.size) { $("edgeBody").innerHTML = `<tr><td colspan="4" class="hint">Edges appear here once boards are matched.</td></tr>`; return; }
  $("edgeBody").innerHTML = [...combos.values()].sort((a, b) => a.code.localeCompare(b.code) || a.letter.localeCompare(b.letter)).map((c, i) => {
    const k = c.code + "|" + c.letter;
    const rule = maps.edge[k];
    const ts = [...c.ts], offer = TAPES.filter(t => ts.some(x => tapesOn(ctx(), c.code, c.decor, x).includes(t)));
    const sugg = suggestTape(c.decor, c.letter, ts.map(x => boardAt(ctx(), c.code, x)).find(b => b?.tapes.length));
    const val = rule ?? sugg ?? "";
    return `<tr><td><span class="mono">${esc(c.code)}</span> <span class="sub">${esc(c.decor?.name || "")}</span></td>
      <td class="mono"><strong>${esc(c.letter)}</strong>${isScribeCode(c.letter) && c.letter !== "SCRIBE" ? ' <span class="sub">scribe</span>' : ""}</td>
      <td class="num">${c.n}</td>
      <td><select id="er${i}" class="eRule ${val === "" ? "missing" : ""}" data-k="${esc(k)}">
        ${val === "" ? '<option value="" selected>Choose tape</option>' : ""}
        ${TAPES.filter(t => t.v === val || offer.includes(t)).map(t => `<option value="${t.v}" ${val === t.v ? "selected" : ""}>${t.label}</option>`).join("")}
      </select> ${rule == null && sugg != null ? '<span class="pill muted">suggested</span>' : ""}</td></tr>`;
  }).join("");
}

function renderChecks() {
  const ignoredCount = job.ignored.length;
  if (!lastIssues.length) {
    $("issues").innerHTML = `<li class="ok"><span class="txt">No problems found.</span></li>`;
  } else {
    $("issues").innerHTML = lastIssues.map(i => `<li class="${i.level}"><span class="txt">${esc(i.text)}${i.detail ? ` <span class="sub">${esc(i.detail)}</span>` : ""}</span>
      ${i.parts?.length ? `<button class="btn small" data-show="${esc(i.parts.join(","))}" type="button">Show</button>` : ""}
      ${i.canMarkNone ? `<button class="btn small" data-none="${esc(i.parts[0])}" type="button">No banding needed</button>` : ""}
      ${i.kind === "qty" ? `<button class="btn small" data-qty="${esc(i.parts[0])}" type="button">Use 1</button><button class="btn small" data-qtyrm="${esc(i.parts[0])}" type="button">Remove part</button>` : ""}
      ${i.fix ? `<button class="btn small" data-fix="${esc(i.id)}" type="button">${i.fix.to === "0" ? "Remove the tape" : `Use ${esc(i.fix.to)}`}</button>` : ""}
      ${i.kind === "live" ? `<button class="btn small" data-retry type="button">Try again</button>` : ""}
      ${i.for === "spray" ? '<span class="sub">spray list only</span>' : ""}
      ${i.level !== "bad" ? `<button class="btn small ghost" data-ignore="${esc(i.id)}" type="button">Ignore</button>` : ""}</li>`).join("");
  }
  const bad = blocking().length, warn = lastIssues.filter(i => i.level === "warn").length;
  const sprayBad = lastIssues.filter(i => i.for === "spray").length;
  $("checkHint").innerHTML = `${checking.size ? "Checking boards with CWorkshop…" : bad ? `${bad} to fix before download` : "Nothing blocking download"}${sprayBad ? ` · ${sprayBad} to settle before the spray list` : ""}${warn ? ` · ${warn} to check` : ""}${ignoredCount ? ` · ${ignoredCount} ignored <button class="btn small ghost" id="unignore" type="button">Show again</button>` : ""}`;
}

// Problems that stop the cutting list being downloaded. The spray list also needs the rest fixed.
const blocking = () => lastIssues.filter(i => i.level === "bad" && i.for !== "spray");

function renderParts() {
  const inUse = live(), choices = sprayChoices(inUse, job);
  const sprayCell = (p, r) => {
    const s = r.spray, known = choices.some(c => c.v === s.choice);
    return `<select class="sPart ${s.status !== "ok" && !r.skip ? "missing" : ""} ${s.src === "edit" ? "edit" : ""}" data-id="${p.id}" title="${esc(sprayLabel(s))}" aria-label="Spray for ${esc(r.name)}" ${r.skip ? "disabled" : ""}>
      ${known ? "" : `<option value="" selected>${esc(sprayLabel(s))}</option>`}${choices.map(c => `<option value="${esc(c.v)}" ${c.v === s.choice ? "selected" : ""}>${esc(c.label)}</option>`).join("")}</select>`;
  };
  const anySpray = surfacesIn(inUse).length > 0;
  $("partTable").classList.toggle("nospray", !anySpray);
  const issueByPart = new Map();
  for (const i of lastIssues) for (const id of i.parts || []) { const a = issueByPart.get(id) || []; a.push(i); issueByPart.set(id, a); }
  let html = "";
  for (const [g, ps] of groupParts(inUse)) {
    const allSel = ps.every(p => selected.has(p.id));
    const m2s = ps.reduce((n, p) => { const r = resolve(p, ctx()); return n + (r.skip ? 0 : sprayedArea({ ...p, spray: r.spray })); }, 0);
    html += `<tr class="group"><td class="chk"><input type="checkbox" class="gSel" data-g="${esc(g)}" ${allSel ? "checked" : ""} aria-label="Select ${esc(g)}"></td><td colspan="13">${esc(g)}<span class="sub">${ps.length} part${ps.length > 1 ? "s" : ""}${m2s ? ` · ${m2s.toFixed(4)} m² sprayed` : ""}</span></td></tr>`;
    for (const p of ps) {
      const r = resolve(p, ctx());
      const iss = issueByPart.get(p.id) || [];
      const ov = job.over[p.id] || {};
      const nameCell = editingName === p.id
        ? `<div class="pname-edit"><input type="text" class="pnameInput" data-id="${p.id}" value="${esc(r.name)}" placeholder="${esc(p.name)}" aria-label="Part name (Enter saves, Esc cancels)">
            <span class="sub">CWorkshop gets: <span class="mono pprev">${esc(description(p, r.name).text)}</span></span></div>`
        : `<button type="button" class="pname" data-id="${p.id}" title="Click to rename">${esc(r.name)}</button>`
          + (r.renamed ? ` <span class="pill muted" title="CSV name: ${esc(p.name)}">renamed</span>` : "")
          + (description(p, r.name).cut ? ' <span class="pill muted" title="Description will be cut to 30 characters">30+</span>' : "");
      html += `<tr class="part ${selected.has(p.id) ? "sel" : ""} ${r.skip ? "skip" : ""}" id="row-${p.id}">
        <td class="chk"><input type="checkbox" class="pSel" data-id="${p.id}" ${selected.has(p.id) ? "checked" : ""} aria-label="Select ${esc(r.name)}"></td>
        <td>${nameCell}</td>
        <td><span class="mono">${esc(r.skip ? "not ordered" : r.code || "—")}</span>${ov.code ? ' <span class="pill muted">changed</span>' : ""}</td>
        <td class="num">${p.t}</td><td class="num">${p.l}${p.grain ? '<span class="grain" title="Grain direction matters">↕</span>' : ""}</td><td class="num">${p.w}</td><td class="num">${qtyUnsettled(p, job) ? '<span class="pill bad">?</span>' : p.qty}</td>
        ${r.edges.map((e, i) => {
          const cls = e.src === "missing" ? "missing" : e.src === "edit" ? "edit" : e.src === "suggest" ? "suggest" : e.src === "rule" ? "rule" : "";
          const v = e.v == null ? "?" : e.v === "0" ? "–" : e.v === SCRIBE ? "Scr" : e.v;
          return `<td class="edge"><button type="button" class="ecell ${cls} ${e.v != null && !hasTape(e.v) ? "none" : ""}" data-id="${p.id}" data-i="${i}" title="${EDGE_NAMES[i]}${e.letter ? " · CabinetSense code " + esc(e.letter) : ""}${e.v === SCRIBE ? " · Scribe: no tape" : ""}">${v}${e.letter && !codeMatchesTape(e.letter, e.v) && !(e.v === SCRIBE && isScribeCode(e.letter)) ? `<sup>${esc(e.letter)}</sup>` : ""}</button></td>`;
        }).join("")}
        <td class="spray">${sprayCell(p, r)}</td>
        <td><div class="flags">${ov.none ? '<span class="pill ok">no banding needed</span>' : ""}${iss.map(i => `<span class="pill ${i.level}" title="${esc(i.text)}">${i.level === "bad" ? "fix" : i.level === "warn" ? "check" : "note"}</span>`).join("")}</div></td>
        <td class="rm"><button type="button" class="btn small ghost pRemove" data-id="${p.id}" aria-label="Remove ${esc(r.name)} from the order">Remove</button></td>
      </tr>`;
    }
  }
  $("partBody").innerHTML = html || `<tr><td colspan="14" class="hint">Every part has been removed from the order.</td></tr>`;
  $("selAll").checked = inUse.length > 0 && inUse.every(p => selected.has(p.id));
  renderRemoved();
}

// Parts taken off the order, collapsed under the Parts table.
function renderRemoved() {
  const gone = parts.filter(p => isRemoved(p, job));
  $("removed").hidden = !gone.length;
  $("removedSum").textContent = `Removed (${gone.length})`;
  $("removedBody").innerHTML = groupParts(gone).flatMap(([g, ps]) => ps.map(p => {
    const r = resolve(p, ctx());
    return `<tr><td>${esc(g)}</td><td>${esc(r.name)}</td><td class="num">${p.l} × ${p.w} × ${p.t}</td><td class="num">${p.qty}</td>
      <td><button type="button" class="btn small pRestore" data-id="${p.id}" aria-label="Restore ${esc(r.name)}">Restore</button></td></tr>`;
  })).join("");
}

function renderSummary() {
  const all = exportRows(parts, ctx());
  const rows = all.filter(r => !isSectionRow(r)), sections = all.length - rows.length;
  const bad = blocking().length, warn = lastIssues.filter(i => i.level === "warn").length;
  const inUse = live(), gone = parts.length - inUse.length;
  const rounded = roundedCount(inUse);
  $("summary").innerHTML = `<span class="pill ok">${inUse.length} part${inUse.length === 1 ? "" : "s"} → ${rows.length} rows${sections ? ` in ${sections} section${sections > 1 ? "s" : ""}` : ""} for CWorkshop</span>`
    + (checking.size ? `<span class="pill muted">Checking boards with CWorkshop…</span>` : bad ? `<span class="pill bad">${bad} to fix</span>` : `<span class="pill ok">Ready to download</span>`)
    + (warn ? `<span class="pill warn">${warn} to check</span>` : "")
    + (gone ? `<span class="pill muted">${gone} removed</span>` : "")
    + (rounded ? `<span class="pill muted">${rounded} dimension${rounded > 1 ? "s" : ""} rounded to whole mm</span>` : "");
  $("dlBtn").disabled = bad > 0 || !rows.length || checking.size > 0;
  $("dlBtn").title = bad ? "Fix the red items in Checks first" : "";
  const allBad = lastIssues.filter(i => i.level === "bad").length;
  $("sprayBtn").hidden = !surfacesIn(inUse).length;
  $("sprayBtn").disabled = allBad > 0 || checking.size > 0 || !exportItems(parts, ctx()).some(i => i.spray.mode);
  $("sprayBtn").title = allBad ? "Fix the red items in Checks first" : "";
  $("sendBtn").disabled = allBad > 0 || checking.size > 0 || !rows.length;
  $("sendBtn").title = allBad ? "Fix the red items in Checks first" : "";
}

function renderBulk() {
  $("bulk").hidden = selected.size === 0;
  const cur = $("bkSpray").value, ch = sprayChoices(live(), job);
  $("bkSprayGroup").hidden = !surfacesIn(live()).length;
  $("bkSpray").innerHTML = ch.map(c => `<option value="${esc(c.v)}" ${c.v === cur ? "selected" : ""}>${esc(c.label)}</option>`).join("");
  $("bulkCount").textContent = `${selected.size} part${selected.size === 1 ? "" : "s"} selected`;
}

/* ---------- actions ---------- */
const partById = id => parts.find(x => x.id === id);
// Anything typed or picked for a surface counts as confirmed.
function setSurface(key, change) {
  const { type, brand, colour } = surfaceFor(key, job);
  job.surf[key] = { type, brand, colour, ...change };
  saveJob(); autoMatch(); render();
}
// Choosing what the CSV already says clears the edit.
function setSpray(id, v) {
  setOver(id, o => { delete o.spray; });
  if (resolve(partById(id), ctx()).spray.choice !== v) setOver(id, o => { o.spray = v; });
}
function setOver(id, fn) { editPart(job, partById(id), fn); }

/* removing parts from the order: no popup, a toast with Undo instead */
function removeParts(ids, moveFocus = true) {
  if (!ids.length) return;
  const before = Object.fromEntries(ids.map(id => [id, job.over[id]])); // exactly as they were, for Undo
  const next = nextRemoveButton(ids);
  ids.forEach(id => { setOver(id, o => { o.removed = true; }); selected.delete(id); });
  if (ids.includes(editingName)) editingName = null;
  saveJob(); render();
  if (moveFocus) (next && document.querySelector(`.pRemove[data-id="${next}"]`) || $("selAll")).focus();
  const n = ids.length;
  toast(`${n} part${n > 1 ? "s" : ""} removed from the order.`, { label: "Undo", fn: () => {
    for (const [id, o] of Object.entries(before)) { if (o) job.over[id] = o; else delete job.over[id]; }
    saveJob(); render(); toast(`${n} part${n > 1 ? "s" : ""} back in the order.`);
  } });
}
// The Remove button to move to once these rows are gone: the next row down, or else the one above.
function nextRemoveButton(ids) {
  const order = groupParts(live()).flatMap(([, ps]) => ps.map(p => p.id));
  const last = Math.max(...ids.map(id => order.indexOf(id)));
  return order.slice(last + 1).find(id => !ids.includes(id)) || order.slice(0, last).reverse().find(id => !ids.includes(id));
}
function restoreParts(ids) {
  if (!ids.length) return;
  ids.forEach(id => setOver(id, o => { delete o.removed; }));
  saveJob(); render();
  if (!parts.some(p => isRemoved(p, job))) $("selAll").focus();
  toast(`${ids.length} part${ids.length > 1 ? "s" : ""} back in the order.`);
}

function cycleEdge(id, i) {
  const p = parts.find(x => x.id === id); const r = resolve(p, ctx());
  const order = tapesOn(ctx(), r.code, r.decor, p.t).map(t => t.v);
  const next = order[(order.indexOf(r.edges[i].v) + 1) % order.length];
  setOver(id, o => { o.edges = o.edges || [null, null, null, null]; o.edges[i] = next; });
  saveJob(); render();
}

// Swap a tape the board can't take, on every part in that check.
function fixTape(issue) {
  if (!issue) return;
  const { from, to } = issue.fix, before = issue.parts.map(id => [id, job.over[id]]);
  for (const id of issue.parts) {
    const now = resolve(partById(id), ctx()).edges;
    setOver(id, o => { o.edges = [...(o.edges || [null, null, null, null])]; now.forEach((e, i) => { if (e.v === from) o.edges[i] = to; }); });
  }
  const n = issue.parts.length;
  saveJob(); render();
  toast(to === "0" ? `Tape removed from ${n} part${n > 1 ? "s" : ""}.` : `${to} tape set on ${n} part${n > 1 ? "s" : ""}.`, { label: "Undo", fn: () => {
    for (const [id, o] of before) { if (o) job.over[id] = o; else delete job.over[id]; }
    saveJob(); render();
  } });
}

/* part names: Enter or leaving the box saves, Esc cancels, an empty box restores the CSV name */
function startRename(id) {
  editingName = id; render();
  const inp = document.querySelector(`.pnameInput[data-id="${id}"]`);
  if (inp) { inp.focus(); inp.select(); }
}
function endRename(id, value) {
  if (editingName !== id) return; // already saved or cancelled
  editingName = null;
  if (value != null) { setOver(id, o => { o.name = value; }); saveJob(); }
  render();
  document.querySelector(`.pname[data-id="${id}"]`)?.focus();
}
document.addEventListener("keydown", e => {
  const t = e.target; if (!t.classList?.contains("pnameInput")) return;
  if (e.key === "Enter") { e.preventDefault(); endRename(t.dataset.id, t.value); }
  else if (e.key === "Escape") { e.preventDefault(); endRename(t.dataset.id, null); }
});
// Saving a brand redraws the table, so move on to the colour box by hand.
document.addEventListener("keydown", e => {
  const t = e.target;
  if (e.key !== "Tab" || e.shiftKey || !t.classList?.contains("sText") || t.dataset.f !== "brand") return;
  e.preventDefault();
  const next = t.id.replace("sb", "sc");
  t.blur(); // saves it, if it changed
  $(next)?.focus();
});
document.addEventListener("focusout", e => { const t = e.target; if (t.classList?.contains("pnameInput")) endRename(t.dataset.id, t.value); });
document.addEventListener("input", e => {
  const t = e.target; if (!t.classList?.contains("pnameInput")) return;
  const p = partById(t.dataset.id);
  t.parentElement.querySelector(".pprev").textContent = description(p, t.value.trim() || p.name).text;
});

function codeFromInput(v) { return v.split(" — ")[0].trim().toUpperCase(); }

document.addEventListener("click", e => {
  const t = e.target.closest("button, [data-show]");
  if (!t) return;
  if (t.classList.contains("ecell")) cycleEdge(t.dataset.id, +t.dataset.i);
  else if (t.classList.contains("pname")) startRename(t.dataset.id);
  else if (t.classList.contains("pRemove")) removeParts([t.dataset.id]);
  else if (t.classList.contains("pRestore")) restoreParts([t.dataset.id]);
  else if (t.id === "dropDismiss") $("dropNotice").hidden = true;
  else if (t.dataset.show) showParts(t.dataset.show.split(","));
  else if (t.dataset.none) { setOver(t.dataset.none, o => { o.none = true; }); saveJob(); render(); }
  else if (t.dataset.qty) { setOver(t.dataset.qty, o => { o.qtyOk = true; }); saveJob(); render(); }
  else if (t.dataset.qtyrm) removeParts([t.dataset.qtyrm], false); // stay at Checks
  else if (t.dataset.confirm) setSurface(t.dataset.confirm, {});
  else if (t.dataset.fix) fixTape(lastIssues.find(i => i.id === t.dataset.fix));
  else if ("retry" in t.dataset) { for (const [k, v] of boards) if (!v) boards.delete(k); render(); }
  else if (t.dataset.ignore) { job.ignored.push(t.dataset.ignore); saveJob(); render(); }
  else if (t.id === "unignore") { job.ignored = []; saveJob(); render(); }
});

document.addEventListener("change", e => {
  const t = e.target;
  if (t.classList.contains("mOrder")) { maps.mat[t.dataset.k] = { ...(maps.mat[t.dataset.k] || {}), skip: !t.checked }; saveMaps(); render(); }
  else if (t.classList.contains("mCode")) {
    const k = t.dataset.k, code = codeFromInput(t.value), p = parts.find(x => matKey(x) === k), ck = p && coreKey(p, job);
    maps.mat[k] = { ...(maps.mat[k] || {}), code, auto: false };
    if (ck && code) maps.core[ck] = code; // other sprayed parts with this core and thickness follow
    autoMatch(); render();
  }
  else if (t.classList.contains("sType")) setSurface(t.dataset.k, { type: t.value });
  else if (t.classList.contains("sText")) setSurface(t.dataset.k, { [t.dataset.f]: t.value.trim() });
  else if (t.id === "sheen") { job.sheen = t.value; saveJob(); render(); }
  else if (t.classList.contains("sPart")) { setSpray(t.dataset.id, t.value); saveJob(); render(); }
  else if (t.classList.contains("eRule")) { if (t.value === "") delete maps.edge[t.dataset.k]; else maps.edge[t.dataset.k] = t.value; saveMaps(); render(); }
  else if (t.classList.contains("pSel")) { t.checked ? selected.add(t.dataset.id) : selected.delete(t.dataset.id); render(); }
  else if (t.classList.contains("gSel")) { const g = t.dataset.g; live().filter(p => (p.cab || LOOSE) === g).forEach(p => t.checked ? selected.add(p.id) : selected.delete(p.id)); render(); }
  else if (t.id === "selAll") { live().forEach(p => t.checked ? selected.add(p.id) : selected.delete(p.id)); render(); }
  else if (t.id === "file") { loadFile(t.files[0]); t.value = ""; }
});

$("bkTape").innerHTML = TAPES.map(t => `<option value="${t.v}" ${t.v === "1" ? "selected" : ""}>${t.label}</option>`).join("");
$("bkSetEdges").onclick = () => {
  const which = ["bkL1", "bkL2", "bkW1", "bkW2"].map(id => $(id).checked);
  if (!which.some(Boolean)) { toast("Tick at least one edge."); return; }
  const v = $("bkTape").value;
  const ids = [...selected].filter(id => { const p = partById(id), r = resolve(p, ctx()); return tapesOn(ctx(), r.code, r.decor, p.t).some(t => t.v === v); });
  const left = selected.size - ids.length;
  ids.forEach(id => setOver(id, o => { o.edges = o.edges || [null, null, null, null]; which.forEach((w, i) => { if (w) o.edges[i] = v; }); }));
  saveJob(); render(); toast(`Edges set on ${ids.length} part${ids.length === 1 ? "" : "s"}.${left ? ` ${left} left alone: ${left > 1 ? "their boards don't" : "its board doesn't"} take ${v} tape.` : ""}`);
};
$("bkSetBoard").onclick = () => {
  const code = codeFromInput($("bkBoard").value);
  if (!code) { toast("Choose a board first."); return; }
  if (catalogue.length && !catByCode.has(code)) toast(`${code} isn't in the CWorkshop catalogue, so it needs fixing before you send.`);
  selected.forEach(id => setOver(id, o => { o.code = code; }));
  saveJob(); render();
};
$("bkSetSpray").onclick = () => {
  const v = $("bkSpray").value;
  selected.forEach(id => setSpray(id, v));
  saveJob(); render(); toast(`Spray set on ${selected.size} part${selected.size > 1 ? "s" : ""}.`);
};
$("bkNone").onclick = () => { selected.forEach(id => setOver(id, o => { o.none = true; })); saveJob(); render(); };
$("bkReset").onclick = () => { selected.forEach(id => { if (!job.over[id]?.removed) delete job.over[id]; }); editingName = null; saveJob(); render(); toast("Selected parts reset to the CSV."); };
$("bkRemove").onclick = () => removeParts([...selected]);
$("restoreAll").onclick = () => restoreParts(parts.filter(p => isRemoved(p, job)).map(p => p.id));
$("bkClear").onclick = () => { selected.clear(); render(); };

function showParts(ids) {
  const row = $("row-" + ids[0]); if (!row) return;
  row.scrollIntoView({ behavior: "smooth", block: "center" });
  ids.forEach(id => { const r = $("row-" + id); if (r) { r.classList.add("hl"); setTimeout(() => r.classList.remove("hl"), 2200); } });
}

/* ---------- export ---------- */
$("dlBtn").onclick = () => {
  if (typeof XLSX === "undefined") { toast("The spreadsheet library didn't load. Check your connection and try again."); return; }
  const rows = exportRows(parts, ctx());
  const ws = XLSX.utils.aoa_to_sheet([XLSX_HEADERS, ...rows]);
  ws["!cols"] = [14, 10, 9, 9, 9, 32, 6, 6, 6, 6, 11, 30].map(w => ({ wch: w }));
  const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, ws, "Cutting list");
  const name = fileBase() + " - CWorkshop.xlsx";
  XLSX.writeFile(wb, name);
  toast(`Downloaded ${name}`);
};

const fileBase = () => jobName.replace(/[^A-Za-z0-9 \-+.&]/g, " ").replace(/\s+/g, " ").trim() || "Cutting list";

// The spray list goes on after the cutting list is uploaded: spray can't go in the upload file.
$("sprayBtn").onclick = () => {
  const name = fileBase() + " - spray list.json";
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([JSON.stringify(sprayList(parts, ctx(), jobName), null, 2)], { type: "application/json" }));
  a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  toast(`Downloaded ${name}`);
};
// Send: the cutting list and the spray, straight to the order. See send.js.
const send = initSend({
  jobKey: () => jobName,
  data() {
    const list = sprayList(parts, ctx(), jobName);
    return { name: job.cw?.name || fileBase(), order: job.cw?.order ?? null, list, csv: exportCSV(parts, ctx()), spray: sprayTotals(exportItems(parts, ctx()), job.sheen || "satin"), warnings: lastIssues.filter(i => i.level === "warn").length };
  },
  // Saved against the job that was sent, even if another file has been opened since.
  remember(key, cw) {
    if (key === jobName) { job.cw = cw; saveJob(); return; }
    const k = JOB_KEY + key, saved = store.get(k, null);
    store.set(k, { over: {}, ignored: [], surf: {}, sheen: "", ...saved, cw });
  },
});
$("sendBtn").onclick = () => send.open();
$("brandList").innerHTML = `<option value="${esc(FARROW_AND_BALL)}">`;

/* ---------- drag & drop ---------- */
let dragDepth = 0;
window.addEventListener("dragenter", e => { e.preventDefault(); dragDepth++; document.body.classList.add("dragging"); });
window.addEventListener("dragleave", () => { if (--dragDepth <= 0) { dragDepth = 0; document.body.classList.remove("dragging"); } });
window.addEventListener("dragover", e => e.preventDefault());
window.addEventListener("drop", e => { e.preventDefault(); dragDepth = 0; document.body.classList.remove("dragging"); loadFile(e.dataTransfer.files[0]); });

// action: an optional { label, fn } button, e.g. Undo. The toast stays up longer when it has one.
let tt, toastAction = null;
function toast(m, action = null) {
  const t = $("toast");
  t.querySelector(".msg").textContent = m;
  toastAction = action;
  $("toastAct").hidden = !action;
  if (action) $("toastAct").textContent = action.label;
  t.hidden = false; clearTimeout(tt); tt = setTimeout(() => { t.hidden = true; toastAction = null; }, action ? 8000 : 3500);
}
$("toastAct").onclick = () => { const a = toastAction; toastAction = null; $("toast").hidden = true; clearTimeout(tt); a?.fn(); };

loadCatalogue();
// expose for testing
window.__cwc = { loadText, setCatalogue, get parts() { return parts; }, rows: () => exportRows(parts, ctx()) };
