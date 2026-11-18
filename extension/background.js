// Service worker: owns the list of levelled tabs and the single offscreen document that holds
// the AudioContext. Audio never passes through here; only small control messages do.

const OFFSCREEN = "offscreen.html";

async function ensureOffscreen() {
  const existing = await chrome.runtime.getContexts({ contextTypes: ["OFFSCREEN_DOCUMENT"] });
  if (existing.length) return;
  await chrome.offscreen.createDocument({
    url: OFFSCREEN,
    reasons: ["USER_MEDIA"],
    justification: "Plays the captured tab audio through the loudness leveler.",
  });
}

async function activeTabs() {
  const { tabs = {} } = await chrome.storage.session.get("tabs");
  return tabs;
}

async function setActive(tabId, on) {
  const tabs = await activeTabs();
  if (on) tabs[tabId] = true;
  else delete tabs[tabId];
  await chrome.storage.session.set({ tabs });
  await chrome.action.setBadgeText({ tabId, text: on ? "ON" : "" });
  await chrome.action.setBadgeBackgroundColor({ tabId, color: "#be185d" });
  if (!Object.keys(tabs).length) {
    const existing = await chrome.runtime.getContexts({ contextTypes: ["OFFSCREEN_DOCUMENT"] });
    if (existing.length) await chrome.offscreen.closeDocument();
  }
}

async function start(tabId, streamId) {
  // streamId comes from the popup, which the toolbar click opened: that click is the user
  // gesture Chrome requires before a tab may be captured.
  await ensureOffscreen();
  const { target = -18 } = await chrome.storage.local.get("target");
  const res = await chrome.runtime.sendMessage({ to: "offscreen", type: "start", tabId, streamId, target });
  if (!res?.ok) throw new Error(res?.error || "offscreen did not start");
  await setActive(tabId, true);
}

async function stop(tabId) {
  const existing = await chrome.runtime.getContexts({ contextTypes: ["OFFSCREEN_DOCUMENT"] });
  if (existing.length) await chrome.runtime.sendMessage({ to: "offscreen", type: "stop", tabId });
  await setActive(tabId, false);
}

chrome.runtime.onMessage.addListener((msg, _sender, reply) => {
  if (msg.to !== "background") return false;
  (async () => {
    try {
      if (msg.type === "toggle") {
        const tabs = await activeTabs();
        if (tabs[msg.tabId]) await stop(msg.tabId);
        else await start(msg.tabId, msg.streamId);
        reply({ ok: true, on: !tabs[msg.tabId] });
      } else if (msg.type === "status") {
        const tabs = await activeTabs();
        reply({ ok: true, on: !!tabs[msg.tabId] });
      } else if (msg.type === "target") {
        await chrome.storage.local.set({ target: msg.target });
        const existing = await chrome.runtime.getContexts({ contextTypes: ["OFFSCREEN_DOCUMENT"] });
        if (existing.length) await chrome.runtime.sendMessage({ to: "offscreen", type: "target", target: msg.target });
        reply({ ok: true });
      } else if (msg.type === "ended") {
        await setActive(msg.tabId, false);  // the tab navigated away or its stream ended
        reply({ ok: true });
      }
    } catch (e) {
      reply({ ok: false, error: String(e?.message || e) });
    }
  })();
  return true;
});

chrome.tabs.onRemoved.addListener(async (tabId) => {
  if ((await activeTabs())[tabId]) await stop(tabId);
});
