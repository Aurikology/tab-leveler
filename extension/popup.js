const $ = (id) => document.getElementById(id);
const toggle = $("toggle"), target = $("target");
const LO = -60, HI = 0;  // loudness bar range, LUFS

const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
const send = (msg) => chrome.runtime.sendMessage(msg);

function showError(text) {
  $("error").hidden = !text;
  $("error").textContent = text || "";
}

function setOn(on) {
  toggle.setAttribute("aria-checked", String(on));
  $("meters").classList.toggle("off", !on);
  $("hint").textContent = on ? "Levelling this tab." : "Level this tab's audio. Quiet parts come up, loud ads come down.";
}

function setTarget(v) {
  $("targetVal").textContent = `${v} LUFS`;
  $("targetMark").style.left = `${((v - LO) / (HI - LO)) * 100}%`;
}

const pct = (lufs) => Math.max(0, Math.min(100, ((lufs - LO) / (HI - LO)) * 100));
const fmt = (v, unit) => (v <= -199 ? "silent" : `${v > 0 ? "+" : ""}${v.toFixed(1)} ${unit}`);

function render(s) {
  if (!s) return;
  $("in").textContent = fmt(s.shortTerm, "LUFS");
  $("inBar").style.width = `${pct(s.shortTerm)}%`;
  $("gain").textContent = fmt(s.gain, "dB");
  // gain bar grows from the centre: right = boost, left = cut (range +/- 24 dB)
  const g = Math.max(-24, Math.min(24, s.gain)) / 24 * 50;
  $("gainBar").style.left = `${g >= 0 ? 50 : 50 + g}%`;
  $("gainBar").style.width = `${Math.abs(g)}%`;
  $("lim").textContent = s.limiter < -0.05 ? `${s.limiter.toFixed(1)} dB` : "idle";
  $("latency").textContent = `Adds ${s.latencyMs.toFixed(0)} ms of delay.`;
}

const { target: saved = -18 } = await chrome.storage.local.get("target");
target.value = saved;
setTarget(saved);

const status = await send({ to: "background", type: "status", tabId: tab.id });
setOn(!!status?.on);

toggle.addEventListener("click", async () => {
  showError("");
  try {
    const on = toggle.getAttribute("aria-checked") === "true";
    // getMediaStreamId must run here: the toolbar click that opened this popup is the user gesture.
    const streamId = on ? null : await chrome.tabCapture.getMediaStreamId({ targetTabId: tab.id });
    const res = await send({ to: "background", type: "toggle", tabId: tab.id, streamId });
    if (!res?.ok) throw new Error(res?.error || "Could not start");
    setOn(res.on);
  } catch (e) {
    const msg = String(e?.message || e);
    showError(/chrome:\/\/|Chrome pages|cannot be captured/i.test(msg) ? "Chrome's own pages can't be levelled." : msg);
  }
});

target.addEventListener("input", () => {
  const v = Number(target.value);
  setTarget(v);
  send({ to: "background", type: "target", target: v });
});

setInterval(async () => {
  if (toggle.getAttribute("aria-checked") !== "true") return;
  const res = await send({ to: "offscreen", type: "stats", tabId: tab.id }).catch(() => null);
  render(res?.stats);
}, 150);
