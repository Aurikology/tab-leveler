// Service worker: owns the list of levelled tabs and the single offscreen document that holds
// the AudioContext. Audio never passes through here; only small control messages do.

const OFFSCREEN = "offscreen.html";

// Closing a tab reports twice (its audio ends, and it is removed), and a toggle can land in between.
// One change at a time, or two of them read the same list and the last write wins.
let queue = Promise.resolve();
const inOrder = (change) => (queue = queue.then(change, change));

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

async function showBadge(tabId, on) {
  try {
    await chrome.action.setBadgeText({ tabId, text: on ? "ON" : "" });
    await chrome.action.setBadgeBackgroundColor({ tabId, color: "#be185d" });
  } catch {
    // The tab is already closed, so it has no badge. The clean-up after this must still run.
  }
}

async function setActive(tabId, on) {
  const tabs = await activeTabs();
  if (on) tabs[tabId] = true;
  else delete tabs[tabId];
  await chrome.storage.session.set({ tabs });
  await showBadge(tabId, on);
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
        const on = await inOrder(async () => {
          const was = !!(await activeTabs())[msg.tabId];
          if (was) await stop(msg.tabId);
          else await start(msg.tabId, msg.streamId);
          return !was;
        });
        reply({ ok: true, on });
      } else if (msg.type === "status") {
        const tabs = await activeTabs();
        reply({ ok: true, on: !!tabs[msg.tabId] });
      } else if (msg.type === "target") {
        await chrome.storage.local.set({ target: msg.target });
        const existing = await chrome.runtime.getContexts({ contextTypes: ["OFFSCREEN_DOCUMENT"] });
        if (existing.length) await chrome.runtime.sendMessage({ to: "offscreen", type: "target", target: msg.target });
        reply({ ok: true });
      } else if (msg.type === "ended") {
        await inOrder(() => setActive(msg.tabId, false));  // the tab closed or its stream ended
        reply({ ok: true });
      }
    } catch (e) {
      reply({ ok: false, error: String(e?.message || e) });
    }
  })();
  return true;
});

chrome.tabs.onRemoved.addListener((tabId) => inOrder(async () => {
  if ((await activeTabs())[tabId]) await stop(tabId);
}));

// Chrome clears a tab's badge when it loads another page, but the capture carries on.
chrome.tabs.onUpdated.addListener(async (tabId, change) => {
  if (change.status && (await activeTabs())[tabId]) await showBadge(tabId, true);
});
