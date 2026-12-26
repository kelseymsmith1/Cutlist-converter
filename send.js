// The "Send to CWorkshop" button: talks to the Chrome extension (extension/) and shows each step.
// Nothing is sent until Kelsey has seen what will happen and pressed Send.

const NEEDS = [1, 0, 1]; // the oldest extension version this page works with
const tooOld = v => { const a = v.split(".").map(Number), i = NEEDS.findIndex((n, k) => n !== (a[k] || 0)); return i >= 0 && (a[i] || 0) < NEEDS[i]; };
const ORDER_URL = n => `https://app.cworkshop.co.uk/${n}/cutlist/`;
const esc = s => String(s ?? "").replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const plural = (n, w) => `${n} ${w}${n === 1 ? "" : "s"}`;
const gbp = n => "£" + Math.round(n).toLocaleString("en-GB");

async function sha256(text) {
  const b = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, "0")).join("");
}

/* ---------- talking to the extension ---------- */
let nextId = 1;
function ask(op, payload, { timeout = 0, onProgress } = {}) {
  return new Promise((resolve, reject) => {
    const id = `${Date.now()}-${nextId++}`;
    const end = (fn, v) => { window.removeEventListener("message", on); clearTimeout(t); fn(v); };
    const on = e => {
      if (e.source !== window || e.origin !== location.origin || e.data?.clc !== "ext" || e.data.id !== id) return;
      if (e.data.type === "progress") onProgress?.(e.data);
      else if (e.data.type === "error") end(reject, Object.assign(new Error(e.data.message), { order: e.data.order, where: e.data.where }));
      else end(resolve, e.data.result);
    };
    const t = timeout ? setTimeout(() => end(reject, new Error("no answer")), timeout) : 0;
    window.addEventListener("message", on);
    window.postMessage({ clc: "page", id, op, payload }, location.origin);
  });
}

/* ---------- the dialog ---------- */
// jobKey(): the open job. data(): what would be sent. remember(jobKey, { order, name }).
export function initSend({ jobKey, data, remember }) {
  const $ = id => document.getElementById(id), dlg = $("sendDlg");
  let sending = false, run = 0; // run: an answer that arrives after the dialog was closed is ignored
  const warnLeaving = e => { e.preventDefault(); e.returnValue = ""; };
  const setSending = v => { sending = v; (v ? window.addEventListener : window.removeEventListener)("beforeunload", warnLeaving); };

  // buttons: [label, action, "primary"?]. The last one gets the focus.
  function show(title, html, buttons = []) {
    $("sendTitle").textContent = title;
    $("sendBody").innerHTML = html;
    $("sendBtns").replaceChildren(...buttons.map(([label, fn, cls]) => {
      const b = document.createElement("button");
      b.type = "button"; b.className = "btn " + (cls || ""); b.textContent = label; b.onclick = fn;
      return b;
    }));
    if (!dlg.open) dlg.showModal();
    ($("sendBody").querySelector("input") || $("sendBtns").lastElementChild)?.focus();
  }
  const close = () => dlg.close();
  const closeBtn = (label = "Cancel") => [label, close];
  const link = (order, text = `order ${order}`) => `<a href="${ORDER_URL(order)}" target="_blank" rel="noopener">${esc(text)}</a>`;
  dlg.addEventListener("cancel", e => { if (sending) e.preventDefault(); });
  dlg.addEventListener("close", () => { run++; });

  async function open() {
    const me = ++run, key = jobKey(), d = data();
    show("Send to CWorkshop", "<p>Looking for the extension…</p>", [closeBtn()]);
    let version = "";
    try { version = (await ask("hello", null, { timeout: 1500 })).version; } catch {}
    if (me !== run) return;
    if (!version || tooOld(version)) return needExtension(version);
    check(me, key, d, d.order);
  }

  function needExtension(old) {
    show(old ? "Update the extension" : "Add the extension first", old
      ? "<p>The extension is out of date. In Chrome, open <strong>chrome://extensions</strong>, press the reload arrow on <strong>CLC: send to CWorkshop</strong>, then reload this page.</p>"
      : `<p>Sending needs a small Chrome extension, which uses your own CWorkshop sign-in. You only do this once.</p>
        <ol><li>In Chrome, open <strong>chrome://extensions</strong>.</li><li>Turn on <strong>Developer mode</strong>, top right.</li>
        <li>Press <strong>Load unpacked</strong> and choose <strong>code/Cutlist-converter/extension</strong>.</li><li>Reload this page.</li></ol>`, [closeBtn("Close")]);
  }

  // Look at the order, change nothing, then show what will happen.
  async function check(me, key, d, order) {
    show("Send to CWorkshop", `<p>${order ? `Checking order ${order}…` : "Checking you're signed in to CWorkshop…"}</p>`, [closeBtn()]);
    let s;
    try { s = await ask("check", { order }); } catch (e) { if (me === run) failed(e); return; }
    if (me !== run) return;
    const again = () => check(me, key, d, order);
    const fresh = ["Create a new order", () => check(me, key, d, null)], other = ["Use another order", () => pick(me, key, d)];
    if (s.state === "signedout") return show("Sign in to CWorkshop", `<p>Sign in on <a href="https://app.cworkshop.co.uk/login/" target="_blank" rel="noopener">CWorkshop</a>, then try again.</p>`, [closeBtn(), ["Try again", again, "primary"]]);
    if (s.state === "missing") return show(`Can't find order ${order}`, "<p>It may have been deleted, or it isn't on your account.</p>", [closeBtn(), other, fresh]);
    if (s.state === "locked") return show(`Order ${order} can't be changed`, s.expired
      ? `<p>Its quote has expired. Open ${link(order)}, update the quote, then try again. Or send this to a new order.</p>`
      : `<p>${link(order, s.name || `Order ${order}`)} has been placed or finalised, so it's been left alone.</p>`, [closeBtn(), other, fresh]);
    confirm(me, key, d, s, other, fresh);
  }

  function pick(me, key, d) {
    show("Use another order", `<label>CWorkshop order number <input type="text" id="sendOrder" inputmode="numeric" autocomplete="off"></label><p class="hint">It's the number in the order's web address.</p>`,
      [closeBtn(), ["Check order", () => { const n = Number($("sendOrder").value.trim()); if (Number.isInteger(n) && n > 0) check(me, key, d, n); else $("sendOrder").focus(); }, "primary"]]);
  }

  function confirm(me, key, d, s, other, fresh) {
    const isNew = s.state === "new", full = !isNew && (s.rows > 0 || s.sprayed > 0);
    const spray = d.spray.lines.map(l => `<li>${esc(l.label)}: ${plural(l.panels, "panel")}, about ${gbp(l.total)}</li>`).join("");
    const html = (isNew
      ? `<label>Name for the new order <input type="text" id="sendName" maxlength="100" autocomplete="off" value="${esc(d.name)}"></label>`
      : `<p>To ${link(s.order, `order ${s.order}, ${s.name}`)}</p>`)
      + (full ? `<p class="alert bad"><strong>This order already has ${plural(s.rows, "row")}${s.sprayed ? `, ${s.sprayed} with spray` : ""}${s.drilled ? `, ${s.drilled} with drilling` : ""}.</strong> Sending replaces the whole cutting list. All spray, drilling and other changes made on CWorkshop will be lost.</p>` : "")
      + `<ul><li>${plural(d.list.rows.length, "row")} on the cutting list</li>${spray || "<li>No spray</li>"}</ul>`
      + (d.warnings ? `<p class="alert">${plural(d.warnings, "check")} still marked "check" in Checks.</p>` : "")
      + `<p class="hint">Spray costs are estimates. Nothing is ordered: you check the price and pay on CWorkshop.</p>`;
    const go = () => {
      const name = isNew ? $("sendName").value.trim() || d.name : s.name;
      send(me, key, d, { order: isNew ? null : s.order, expect: s.print, name });
    };
    show(isNew ? "Send to a new order" : full ? "Replace this order?" : "Send to CWorkshop", html, [closeBtn(), isNew ? other : fresh, [full ? "Replace and send" : "Send", go, "primary"]]);
    if (full) $("sendBtns").firstElementChild.focus(); // so Enter can't replace it by accident
  }

  async function send(me, key, d, { order, expect, name, confirmation }) {
    const STEPS = { check: "Checking the order…", created: "Order created. Naming it…", upload: "Uploading the cutting list…", compare: "Comparing every row…", spray: "Adding the spray…", verify: "Reading it all back…" };
    setSending(true);
    show("Sending to CWorkshop", `<p id="sendStep">Starting…</p><progress id="sendBar" aria-labelledby="sendStep"></progress><p class="hint">Keep this page open. A CWorkshop tab opens by itself and closes when it's done.</p>`);
    let r, error;
    try {
      r = await ask("send", { order, expect, name, confirmation, csv: d.csv, sha: await sha256(d.csv), list: { rows: d.list.rows } }, {
        onProgress(p) {
          if (p.step === "created") remember(key, { order: p.order, name }); // at once, so a failure can't lead to a second order
          $("sendStep").textContent = STEPS[p.step] + (p.step === "spray" ? ` ${p.done + 1} of ${p.total}` : "");
          if (p.step === "spray") { $("sendBar").max = p.total; $("sendBar").value = p.done; } else $("sendBar").removeAttribute("value");
        },
      });
    } catch (e) { error = e; }
    setSending(false);
    if (error) return failed(error);
    const recheck = ["Check again", () => check(me, key, d, r.order), "primary"];
    if (r.state === "changed") return show("The order has changed", `<p>Order ${r.order} was changed after it was checked, so nothing was sent.</p>`, [closeBtn(), recheck]);
    if (r.state === "question") {
      const answer = c => () => send(me, key, d, { order: r.order, expect: r.print, name, confirmation: c });
      return show("CWorkshop has a question", `<p>${esc(r.message.replace(/<[^>]*>/g, " "))}</p>`, [closeBtn("Stop"), [r.no, answer(2)], [r.yes, answer(1)]]);
    }
    if (r.state !== "done") return check(me, key, d, order); // signed out, locked or gone since the check
    remember(key, { order: r.order, name });
    show("Sent and checked", `<p><strong>${plural(r.rows, "row")} on ${link(r.order, `order ${r.order}`)}, ${r.sprayed} with spray.</strong> Every row was read back and matches.</p>
      ${r.warnings.map(w => `<p class="alert">${esc(w)}</p>`).join("")}<p>Press <strong>Update basket</strong> on the order to see the price.</p>`, [closeBtn("Close"), ["Open the order", () => window.open(ORDER_URL(r.order), "_blank", "noopener"), "primary"]]);
  }

  function failed(e) {
    show("Stopped", `<p class="alert bad">${esc(e.message)}</p>${e.where ? `<p>${esc(e.where)}</p>` : ""}${e.order ? `<p>See ${link(e.order)}. Sending again replaces everything on it.</p>` : ""}`, [closeBtn("Close")]);
  }

  return { open };
}
