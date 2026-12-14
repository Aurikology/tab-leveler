// Live demo: runs leveler.wasm (the same build the extension ships) over a clip, offline, then
// plays the original and the levelled audio in sync so the leveler can be switched on and off.
const RATE = 48000, BLOCK = 128, TARGET = -18, METER_EVERY = 4800;  // 100 ms
const $ = (id) => document.getElementById(id);
const IMPORTS = {
  env: { emscripten_notify_memory_growth() {} },
  wasi_snapshot_preview1: { proc_exit() {}, fd_close: () => 0, fd_write: () => 0, fd_seek: () => 0 },
};

let x, clip, ctx, nodes = null, levelerOn = true, startedAt = 0, raf = 0;

// The repo's 30 s test programme, ported from dsp/tests/trace.cpp (same LCG, same segments).
function testProgramme() {
  const n = 30 * RATE, out = new Float32Array(n);
  let seed = 12345, lp = 0;
  for (let t = 0; t < n; t++) {
    const s = t / RATE;
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    const noise = (seed >>> 8) / 16777216 * 2 - 1;
    lp += 0.25 * (noise - lp);
    let v = 0;
    if (s < 10) { const ph = (s * 4) % 1; v = 0.05 * (ph < 0.7 ? Math.sin(Math.PI * ph / 0.7) : 0) * lp; }
    else if (s < 16) v = 0.9 * lp;
    else if (s < 26) v = 0.06 * (Math.sin(2 * Math.PI * 220 * s) + 0.6 * Math.sin(2 * Math.PI * 330 * s) + 0.4 * Math.sin(2 * Math.PI * 440 * s));
    out[t] = v;
  }
  return { name: "Test programme", ch: [out, out] };
}

// Levels a stereo clip block by block. A second instance only meters the output (its own
// processed copy is thrown away), so "after" is measured by the identical BS.1770 meter.
function level({ ch }) {
  const n = ch[0].length, outL = new Float32Array(n), outR = new Float32Array(n);
  const lev = x.tl_create(RATE, 2, BLOCK, TARGET), meter = x.tl_create(RATE, 2, BLOCK, TARGET);
  const curve = [];
  let mem = null, L, R, ML, MR;
  const views = () => {  // re-made only if WASM memory grows (old views detach)
    mem = x.memory.buffer;
    L = new Float32Array(mem, x.tl_buffer(lev, 0), BLOCK); R = new Float32Array(mem, x.tl_buffer(lev, 1), BLOCK);
    ML = new Float32Array(mem, x.tl_buffer(meter, 0), BLOCK); MR = new Float32Array(mem, x.tl_buffer(meter, 1), BLOCK);
  };
  const t0 = performance.now();
  for (let i = 0; i < n; i += BLOCK) {
    if (x.memory.buffer !== mem) views();
    const m = Math.min(BLOCK, n - i);
    if (m < BLOCK) { L.fill(0); R.fill(0); }
    L.set(ch[0].subarray(i, i + m)); R.set(ch[1].subarray(i, i + m));
    x.tl_process(lev, BLOCK);
    outL.set(L.subarray(0, m), i); outR.set(R.subarray(0, m), i);
    ML.set(L); MR.set(R);
    x.tl_process(meter, BLOCK);
    if ((i + BLOCK) % METER_EVERY < BLOCK)
      curve.push({ t: (i + BLOCK) / RATE, inp: x.tl_input_momentary(lev), out: x.tl_input_momentary(meter), gain: x.tl_gain_db(lev) });
  }
  const ms = performance.now() - t0;
  x.tl_destroy(lev); x.tl_destroy(meter);
  return { out: [outL, outR], curve, ms, seconds: n / RATE };
}

function draw(res, playhead = -1) {
  const cv = $("chart"), g = cv.getContext("2d"), W = cv.width, H = cv.height;
  const css = getComputedStyle(document.documentElement);
  const col = (v) => css.getPropertyValue(v).trim();
  const pad = { l: 92, r: 20, t: 20, b: 56 }, lo = -60, hi = 0;
  const X = (t) => pad.l + (t / res.seconds) * (W - pad.l - pad.r);
  const Y = (v) => pad.t + (1 - (Math.max(lo, Math.min(hi, v)) - lo) / (hi - lo)) * (H - pad.t - pad.b);
  g.clearRect(0, 0, W, H);
  g.font = "24px system-ui, sans-serif"; g.fillStyle = col("--mute"); g.strokeStyle = col("--line"); g.lineWidth = 2;
  for (let v = lo; v <= hi; v += 10) {
    g.beginPath(); g.moveTo(pad.l, Y(v)); g.lineTo(W - pad.r, Y(v)); g.stroke();
    g.textAlign = "right"; g.fillText(`${v}`, pad.l - 12, Y(v) + 8);
  }
  const step = res.seconds > 120 ? 30 : res.seconds > 40 ? 10 : 5;
  g.textAlign = "center";
  for (let t = 0; t <= res.seconds; t += step) g.fillText(`${t}s`, X(t), H - pad.b + 34);
  g.save(); g.translate(26, (H - pad.b + pad.t) / 2); g.rotate(-Math.PI / 2); g.fillText("LUFS", 0, 0); g.restore();
  g.setLineDash([10, 8]); g.strokeStyle = col("--mute");
  g.beginPath(); g.moveTo(pad.l, Y(TARGET)); g.lineTo(W - pad.r, Y(TARGET)); g.stroke(); g.setLineDash([]);
  const line = (key, c) => {
    g.strokeStyle = c; g.lineWidth = 4; g.beginPath(); let pen = false;
    for (const p of res.curve) {
      if (!(p[key] > lo)) { pen = false; continue; }  // below the chart or silent: break the line
      pen ? g.lineTo(X(p.t), Y(p[key])) : g.moveTo(X(p.t), Y(p[key])); pen = true;
    }
    g.stroke();
  };
  line("inp", col("--in")); line("out", col("--out"));
  if (playhead >= 0) { g.strokeStyle = col("--fg"); g.lineWidth = 2; g.beginPath(); g.moveTo(X(playhead), pad.t); g.lineTo(X(playhead), H - pad.b); g.stroke(); }
}

function stats(res) {
  const live = res.curve.filter((p) => p.inp > -60);
  const spread = (k) => { const v = live.map((p) => p[k]); return Math.max(...v) - Math.min(...v); };
  const peak = (k) => Math.max(...live.map((p) => p[k]));
  const rt = res.seconds / (res.ms / 1000);
  $("stats").innerHTML = [
    [`${spread("inp").toFixed(1)} → ${spread("out").toFixed(1)} LU`, "loudness spread, input → output"],
    [`${peak("inp").toFixed(1)} → ${peak("out").toFixed(1)}`, "loudest moment, LUFS"],
    [`${Math.round(rt).toLocaleString()}x`, `faster than real time here: leveler + output meter, ${res.ms.toFixed(0)} ms for ${res.seconds.toFixed(0)} s`],
  ].map(([b, s]) => `<div class="stat"><b>${b}</b><span>${s}</span></div>`).join("");
}

function stop() {
  if (!nodes) return;
  nodes.src.forEach((s) => { try { s.stop(); } catch {} });
  nodes = null; cancelAnimationFrame(raf);
  $("play").textContent = "Play"; draw(clip.res);
}

function play() {
  if (nodes) return stop();
  ctx ??= new AudioContext({ sampleRate: RATE });
  const buf = (chs) => { const b = ctx.createBuffer(2, chs[0].length, RATE); b.copyToChannel(chs[0], 0); b.copyToChannel(chs[1], 1); return b; };
  clip.bufs ??= [buf(clip.ch), buf(clip.res.out)];
  const src = clip.bufs.map((b) => { const s = ctx.createBufferSource(); s.buffer = b; return s; });
  const gain = src.map(() => ctx.createGain());
  src.forEach((s, i) => s.connect(gain[i]).connect(ctx.destination));
  nodes = { src, gain }; setMix();
  const at = ctx.currentTime + 0.05; src.forEach((s) => s.start(at)); startedAt = at;
  src[0].onended = stop;
  $("play").textContent = "Stop";
  const tick = () => { draw(clip.res, Math.max(0, ctx.currentTime - startedAt)); raf = requestAnimationFrame(tick); };
  tick();
}

function setMix() {
  if (!nodes) return;
  const t = ctx.currentTime;  // 20 ms crossfade so the switch does not click
  nodes.gain[0].gain.setTargetAtTime(levelerOn ? 0 : 1, t, 0.02);
  nodes.gain[1].gain.setTargetAtTime(levelerOn ? 1 : 0, t, 0.02);
}

function load(c) {
  stop();
  clip = c; clip.res = level(c); clip.bufs = null;
  draw(clip.res); stats(clip.res);
  $("status").textContent = `${c.name}: ${clip.res.seconds.toFixed(1)} s levelled.`;
  $("play").disabled = $("toggle").disabled = false;
}

$("play").onclick = play;
$("toggle").onclick = () => {
  levelerOn = !levelerOn;
  $("toggle").setAttribute("aria-pressed", levelerOn);
  $("toggle").textContent = `Leveler: ${levelerOn ? "on" : "off"}`;
  setMix();
};
$("file").onchange = async (e) => {
  const f = e.target.files[0]; if (!f) return;
  $("status").textContent = `Decoding ${f.name}...`;
  try {
    ctx ??= new AudioContext({ sampleRate: RATE });
    const b = await ctx.decodeAudioData(await f.arrayBuffer());  // resampled to 48 kHz by the context
    const L = b.getChannelData(0), R = b.numberOfChannels > 1 ? b.getChannelData(1) : L;
    load({ name: f.name, ch: [L, R] });
  } catch (err) { $("status").textContent = `Could not decode ${f.name}: ${err.message}`; }
};
matchMedia("(prefers-color-scheme: dark)").onchange = () => clip && draw(clip.res);

try {
  const { instance } = await WebAssembly.instantiateStreaming(fetch("leveler.wasm"), IMPORTS);
  x = instance.exports; x._initialize?.();
  load(testProgramme());
} catch (err) {
  $("status").textContent = `The WebAssembly core did not load: ${err.message}`;
}
