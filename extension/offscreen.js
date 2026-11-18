// Offscreen document: one AudioContext for all levelled tabs, one worklet node per tab.
// Capturing a tab mutes it, so the levelled audio is what the user hears.
import { createLevelerNode } from "./audio.js";

let ctx = null;
const sessions = new Map();  // tabId -> { stream, source, node, stats }

async function context() {
  if (!ctx) ctx = new AudioContext({ latencyHint: "interactive" });
  if (ctx.state === "suspended") await ctx.resume();
  return ctx;
}

async function start(tabId, streamId, target) {
  if (sessions.has(tabId)) return;
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: { mandatory: { chromeMediaSource: "tab", chromeMediaSourceId: streamId } },
    video: false,
  });
  const ac = await context();
  const source = ac.createMediaStreamSource(stream);
  const node = await createLevelerNode(ac, { target });
  const session = { stream, source, node, stats: null };
  node.port.onmessage = (e) => { session.stats = e.data; };
  source.connect(node).connect(ac.destination);
  stream.getAudioTracks()[0].addEventListener("ended", () => {
    stop(tabId);
    chrome.runtime.sendMessage({ to: "background", type: "ended", tabId });
  });
  sessions.set(tabId, session);
}

function stop(tabId) {
  const s = sessions.get(tabId);
  if (!s) return;
  s.source.disconnect();
  s.node.disconnect();
  s.node.port.postMessage({ type: "destroy" });
  s.stream.getTracks().forEach((t) => t.stop());
  sessions.delete(tabId);
}

chrome.runtime.onMessage.addListener((msg, _sender, reply) => {
  if (msg.to !== "offscreen") return false;
  (async () => {
    try {
      if (msg.type === "start") await start(msg.tabId, msg.streamId, msg.target);
      else if (msg.type === "stop") stop(msg.tabId);
      else if (msg.type === "target") for (const s of sessions.values()) s.node.port.postMessage({ type: "target", target: msg.target });
      else if (msg.type === "stats") return reply({ ok: true, stats: sessions.get(msg.tabId)?.stats ?? null });
      reply({ ok: true });
    } catch (e) {
      reply({ ok: false, error: String(e?.message || e) });
    }
  })();
  return true;
});
