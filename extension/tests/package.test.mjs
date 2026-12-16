// Extracts the release zip with the system's own tool and loads it in Chromium as an extension, so
// the file people download is what is tested: the service worker starts, the popup talks to it,
// and leveler.wasm compiles under the manifest's CSP. Capturing a tab needs a real toolbar click,
// so that part is not covered here.
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const root = fileURLToPath(new URL("../../", import.meta.url));
const { version } = JSON.parse(readFileSync(join(root, "extension/manifest.json"), "utf8"));
const zip = join(root, `dist/tab-leveler-${version}.zip`);
const tmp = mkdtempSync(join(tmpdir(), "tab-leveler-")), ext = join(tmp, "ext");

let failed = 0;
const check = (ok, what) => { console.log(`${ok ? "PASS" : "FAIL"}  ${what}`); if (!ok) failed++; };

mkdirSync(ext);
if (process.platform === "win32") execFileSync(join(process.env.SystemRoot, "System32/tar.exe"), ["-xf", zip, "-C", ext]);
else execFileSync("unzip", ["-q", zip, "-d", ext]);
check(existsSync(join(ext, "manifest.json")) && !existsSync(join(ext, "tests")), "manifest at the zip's root, tests left out");

const ctx = await chromium.launchPersistentContext(join(tmp, "profile"), {
  headless: false,  // the old headless mode cannot load extensions; --headless=new can
  args: ["--headless=new", `--disable-extensions-except=${ext}`, `--load-extension=${ext}`],
});
try {
  const sw = ctx.serviceWorkers()[0] ?? await ctx.waitForEvent("serviceworker", { timeout: 15000 });
  const base = sw.url().replace("background.js", "");
  check(await sw.evaluate(() => chrome.runtime.getManifest().version) === version, `service worker runs, version ${version}`);

  const errors = [];
  const open = async (path) => {
    const page = await ctx.newPage();
    page.on("pageerror", (e) => errors.push(`${path}: ${e.message}`));
    page.on("console", (m) => { if (m.type() === "error") errors.push(`${path}: ${m.text()}`); });
    await page.goto(base + path);
    return page;
  };

  const popup = await open("popup.html");
  await popup.locator("#target").fill("-22");
  await popup.waitForFunction(async () => (await chrome.storage.local.get("target")).target === -22, null, { timeout: 5000 });
  check(await popup.locator("#targetVal").textContent() === "-22 LUFS", "popup sends the new target and the service worker saves it");
  check(await popup.evaluate(async () => {
    const bytes = await (await fetch(chrome.runtime.getURL("leveler.wasm"))).arrayBuffer();
    return (await WebAssembly.compile(bytes)) instanceof WebAssembly.Module;
  }), "leveler.wasm compiles under the extension's CSP");
  await popup.reload();
  await popup.waitForFunction(() => document.getElementById("targetVal").textContent === "-22 LUFS", null, { timeout: 5000 });
  await open("offscreen.html");
  check(errors.length === 0, `popup and offscreen page load without errors ${errors.join("; ")}`);
} finally {
  await ctx.close();
  rmSync(tmp, { recursive: true, force: true, maxRetries: 5 });
}
process.exit(failed ? 1 : 0);
