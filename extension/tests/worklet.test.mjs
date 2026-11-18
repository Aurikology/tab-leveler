// Runs the shipped audio path (audio.js -> worklet.js -> leveler.wasm) in headless Chromium.
// An OfflineAudioContext renders 6 s of a quiet tone then 6 s of a loud one through the leveler,
// so the test checks the real worklet, the WASM hand-off and the copy in/out, not a mock.
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const root = fileURLToPath(new URL("..", import.meta.url));
const types = { ".js": "text/javascript", ".mjs": "text/javascript", ".html": "text/html", ".wasm": "application/wasm" };
const server = createServer(async (req, res) => {
  try {
    const path = req.url === "/" ? "tests/harness.html" : req.url.slice(1).split("?")[0];
    const body = await readFile(root + path);
    res.writeHead(200, { "content-type": types[extname(path)] || "application/octet-stream" });
    res.end(body);
  } catch {
    res.writeHead(404).end();
  }
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const url = `http://127.0.0.1:${server.address().port}/`;

let failed = 0;
const check = (ok, what) => { console.log(`${ok ? "PASS" : "FAIL"}  ${what}`); if (!ok) failed++; };

const browser = await chromium.launch();
try {
  const page = await browser.newPage();
  page.on("pageerror", (e) => console.log("page error:", e.message));
  await page.goto(url);
  const r = await page.evaluate(() => window.runLeveler());
  const db = (a) => 20 * Math.log10(a);
  // A stereo sine at X dBFS peak reads X LUFS, so at the -18 LUFS target the peak is -18 dBFS.
  check(Math.abs(db(r.quietPeak) - -18.5) <= 1.0,
    `quiet tone (-30.5 dBFS) lifted to ${db(r.quietPeak).toFixed(2)} dBFS (want -18.5: +12 dB boost cap)`);
  check(Math.abs(db(r.loudPeak) - -18) <= 1.0, `loud tone (-3.1 dBFS) cut to ${db(r.loudPeak).toFixed(2)} dBFS (want -18)`);
  check(r.maxPeak <= 0.8913 + 1e-6, `output never exceeds -1 dBFS (max ${db(r.maxPeak).toFixed(2)} dBFS)`);
  check(r.rightMatchesLeft, "mono input is played on both channels");
  console.log(`rendered 12 s in ${r.ms.toFixed(0)} ms`);
} finally {
  await browser.close();
  server.close();
}
console.log(failed ? `\n${failed} failed` : "\nall passed");
process.exit(failed ? 1 : 0);
