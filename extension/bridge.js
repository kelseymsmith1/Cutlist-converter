// Runs on the converter's page. Passes its requests to background.js, and the answers back.
(() => {
  const VERSION = chrome.runtime.getManifest().version;
  const toPage = m => window.postMessage({ clc: "ext", ...m }, location.origin);

  window.addEventListener("message", e => {
    if (e.source !== window || e.origin !== location.origin || e.data?.clc !== "page") return;
    const { id, op, payload } = e.data;
    if (op === "hello") return toPage({ id, type: "result", result: { version: VERSION } });
    if (op !== "check" && op !== "send") return;

    let port, ping, over = false;
    const end = m => { if (over) return; over = true; clearInterval(ping); toPage({ id, ...m }); try { port?.disconnect(); } catch {} };
    try {
      port = chrome.runtime.connect({ name: "clc" });
    } catch {
      return end({ type: "error", message: "The extension was updated. Reload this page and try again." });
    }
    port.onMessage.addListener(m => (m.type === "progress" ? toPage({ id, ...m }) : end(m)));
    port.onDisconnect.addListener(() => end({ type: "error", message: "The extension stopped before it finished. Look at the order on CWorkshop before sending again." }));
    ping = setInterval(() => port.postMessage({ op: "ping" }), 10000); // Chrome stops an idle extension after 30 seconds
    port.postMessage({ op, payload });
  });
})();
