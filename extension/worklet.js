// Runs on the audio thread. Each 128-frame render quantum is copied into the WASM buffers,
// levelled in place by the C++ core, and copied out. Nothing here allocates per block.
const noop = () => 0;
const IMPORTS = {
  env: { emscripten_notify_memory_growth: noop },
  wasi_snapshot_preview1: { fd_close: noop, fd_write: noop, fd_seek: noop },
};
const STATS_EVERY = 0.1;  // seconds between meter reports to the popup

class TabLevelerProcessor extends AudioWorkletProcessor {
  constructor({ processorOptions }) {
    super();
    const { module, target } = processorOptions;
    this.x = new WebAssembly.Instance(module, IMPORTS).exports;
    this.x._initialize?.();
    this.h = this.x.tl_create(sampleRate, 2, 128, target);
    this.alive = true;
    this.sinceStats = 0;
    this.views();
    this.port.onmessage = ({ data }) => {
      if (data.type === "target") this.x.tl_set_target(this.h, data.target);
      if (data.type === "destroy") { this.x.tl_destroy(this.h); this.alive = false; }
    };
  }

  views() {
    this.mem = this.x.memory.buffer;
    this.L = new Float32Array(this.mem, this.x.tl_buffer(this.h, 0), 128);
    this.R = new Float32Array(this.mem, this.x.tl_buffer(this.h, 1), 128);
  }

  process(inputs, outputs) {
    if (!this.alive) return false;
    const input = inputs[0], out = outputs[0];
    const n = out[0].length;
    if (this.x.memory.buffer !== this.mem) this.views();  // memory grew: old views are detached
    if (input.length === 0) { this.L.fill(0, 0, n); this.R.fill(0, 0, n); }  // keep the limiter's delay line flowing
    else { this.L.set(input[0]); this.R.set(input[1] ?? input[0]); }  // mono tabs play on both sides
    this.x.tl_process(this.h, n);
    out[0].set(this.L.subarray(0, n));
    out[1].set(this.R.subarray(0, n));

    this.sinceStats += n / sampleRate;
    if (this.sinceStats >= STATS_EVERY) {
      this.sinceStats = 0;
      this.port.postMessage({
        momentary: this.x.tl_input_momentary(this.h),
        shortTerm: this.x.tl_input_short_term(this.h),
        gain: this.x.tl_gain_db(this.h),
        limiter: this.x.tl_limiter_db(this.h),
        latencyMs: (this.x.tl_latency_frames(this.h) / sampleRate) * 1000,
      });
    }
    return true;
  }
}

registerProcessor("tab-leveler", TabLevelerProcessor);
