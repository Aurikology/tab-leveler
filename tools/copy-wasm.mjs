// Copies the built module into the extension. Build it first with dsp\build-wasm.cmd.
import { copyFileSync, existsSync, statSync } from "node:fs";

const from = new URL("../dsp/out/leveler.wasm", import.meta.url);
const to = new URL("../extension/leveler.wasm", import.meta.url);
if (!existsSync(from)) {
  console.error("dsp/out/leveler.wasm is missing: run dsp\\build-wasm.cmd first");
  process.exit(1);
}
copyFileSync(from, to);
console.log(`extension/leveler.wasm ${statSync(to).size} bytes`);
