// Opens CWorkshop in a background tab, so requests use Kelsey's own sign-in, and runs flow.js there.
const START = "https://app.cworkshop.co.uk/cutlist/";
const ports = new Map(); // tab id -> the converter's port

function loaded(tabId) {
  return new Promise((resolve, reject) => {
    const stop = (fn, v) => { clearTimeout(t); chrome.tabs.onUpdated.removeListener(on); chrome.tabs.onRemoved.removeListener(gone); fn(v); };
    const on = (id, info, tab) => { if (id === tabId && info.status === "complete" && tab.url) stop(resolve); };
    const gone = id => { if (id === tabId) stop(reject, new Error("The CWorkshop tab was closed.")); };
    const t = setTimeout(() => stop(reject, new Error("CWorkshop took too long to open. Nothing was sent.")), 45000);
    chrome.tabs.onUpdated.addListener(on);
    chrome.tabs.onRemoved.addListener(gone);
    chrome.tabs.get(tabId).then(tab => { if (tab.status === "complete" && tab.url) stop(resolve); }).catch(() => {});
  });
}

let busy = false; // one at a time, so two sends can't mix on one order
async function run(port, { op, payload }) {
  if (busy) return port.postMessage({ type: "error", message: "Another send is still running." });
  busy = true;
  let tab;
  const post = m => { try { port.postMessage(m); } catch {} }; // the converter's page may have been closed
  try {
    tab = await chrome.tabs.create({ url: START, active: false });
    ports.set(tab.id, post);
    await loaded(tab.id);
    const target = { tabId: tab.id };
    await chrome.scripting.executeScript({ target, files: ["flow.js"] });
    const [answer] = await chrome.scripting.executeScript({ target, func: (o, p) => globalThis.clcFlow.runInTab(o, p), args: [op, payload] });
    if (!answer?.result) throw new Error("CWorkshop's page stopped before it finished. Look at the order before sending again.");
    post(answer.result);
  } catch (e) {
    post({ type: "error", message: e?.message || "Something went wrong in the extension." });
  } finally {
    busy = false;
    if (tab) { ports.delete(tab.id); chrome.tabs.remove(tab.id).catch(() => {}); }
  }
}

chrome.runtime.onConnect.addListener(port => {
  if (port.name !== "clc" || port.sender?.origin !== "https://cutlistconverter.vercel.app") return;
  port.onMessage.addListener(m => { if (m.op === "check" || m.op === "send") run(port, m); });
});
chrome.runtime.onMessage.addListener((m, sender) => { if (m?.clc === "progress") ports.get(sender.tab?.id)?.({ type: "progress", ...m.progress }); });
