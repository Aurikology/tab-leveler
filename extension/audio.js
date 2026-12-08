// Builds the leveler AudioWorkletNode. Shared by the offscreen document and the browser test, so
// the test exercises exactly the code the extension ships.
let modulePromise = null;

function wasmModule(base) {
  modulePromise ??= fetch(new URL("leveler.wasm", base)).then((r) => r.arrayBuffer()).then((b) => WebAssembly.compile(b));
  return modulePromise;
}

const loaded = new WeakSet();

export async function createLevelerNode(ac, { target = -18, base = import.meta.url } = {}) {
  if (!loaded.has(ac)) {
    await ac.audioWorklet.addModule(new URL("worklet.js", base));
    loaded.add(ac);
  }
  const module = await wasmModule(base);
  return new AudioWorkletNode(ac, "tab-leveler", {
    numberOfInputs: 1,
    numberOfOutputs: 1,
    outputChannelCount: [2],
    channelCount: 2,
    channelCountMode: "explicit",
    processorOptions: { module, target },
  });
}
