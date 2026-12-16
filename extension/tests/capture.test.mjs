// The whole extension in a real Chromium: a page plays a quiet then a loud tone, the popup's toggle
// is clicked, and the tab's audio goes through tabCapture, the offscreen document and the worklet.
//
// One thing differs from a user's browser. Chrome lets an extension capture a tab only after its
// toolbar button is clicked, and automation can't click the toolbar. The --allowlisted-extension-id
// flag grants that permission instead, and the popup opens as a page that is told which tab to use.
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const ext = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const profile = mkdtempSync(path.join(tmpdir(), "tab-leveler-"));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const server = createServer((_req, res) => {
  res.setHeader("content-type", "text/html");
  res.end(`<title>tone</title><button>play</button><script>
    document.querySelector("button").onclick = () => {
      const ac = window.ac = new AudioContext(), osc = ac.createOscillator();
      window.level = ac.createGain();
      osc.frequency.value = 997; window.level.gain.value = 0.02;
      osc.connect(window.level).connect(ac.destination); osc.start();
    };</script>`);
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const url = `http://127.0.0.1:${server.address().port}/`;

async function launch(extra = []) {
  const ctx = await chromium.launchPersistentContext(profile, {
    headless: false,
    ignoreDefaultArgs: ["--mute-audio"],
    args: ["--headless=new", "--disable-audio-output", `--disable-extensions-except=${ext}`, `--load-extension=${ext}`, ...extra],
  });
  const worker = ctx.serviceWorkers()[0] ?? await ctx.waitForEvent("serviceworker", { timeout: 20000 });
  return { ctx, worker, id: new URL(worker.url()).host };
}

let failed = 0;
const check = (ok, what) => { console.log(`${ok ? "PASS" : "FAIL"}  ${what}`); if (!ok) failed++; };

let browser;
try {
  // An unpacked extension's id comes from its folder, so ask for it once and start again with the flag.
  browser = await launch();
  const { id } = browser;
  await browser.ctx.close();
  browser = await launch([`--allowlisted-extension-id=${id}`]);
  const { ctx, worker } = browser;

  const page = await ctx.newPage();
  await page.goto(url);
  await page.click("button");
  const tabId = await worker.evaluate(async () => (await chrome.tabs.query({ active: true }))[0].id);

  const popup = await ctx.newPage();
  await popup.addInitScript((tab) => { chrome.tabs.query = async () => [{ id: tab }]; }, tabId);
  await popup.goto(`chrome-extension://${id}/popup.html`);
  // The click handler is attached once the popup has asked the service worker for this tab's state.
  await popup.waitForSelector("#meters.off");
  await page.bringToFront();

  const toggle = () => popup.evaluate(() => document.getElementById("toggle").click());
  const state = () => popup.evaluate(() => ({
    on: document.getElementById("toggle").getAttribute("aria-checked") === "true",
    error: document.getElementById("error").textContent,
  }));
  const stats = () => popup.evaluate((tab) => chrome.runtime.sendMessage({ to: "offscreen", type: "stats", tabId: tab }), tabId)
    .then((r) => r?.stats);
  const badge = () => worker.evaluate((tab) => chrome.action.getBadgeText({ tabId: tab }), tabId);
  const until = async (what, ok, ms = 15000) => {
    for (const end = Date.now() + ms; Date.now() < end; await sleep(100)) if (await ok()) return;
    assert.fail(`${what}: ${JSON.stringify({ ...(await state()), stats: await stats().catch(String) })}`);
  };

  const near = (got, want, tol, what) => check(Math.abs(got - want) <= tol, `${what}: ${got.toFixed(2)} (want ${want})`);
  const on = () => until("the toggle turns on", async () => (await state()).on);
  const off = () => until("the toggle turns off", async () => !(await state()).on);
  const settled = async (want, tol = 0.5) => {  // the gain moves slowly by design
    let held = 0;  // it must stay there, not just pass through on the way
    await until(`the gain settles at ${want} dB`, async () => {
      held = Math.abs(((await stats())?.gain ?? 99) - want) <= tol ? held + 1 : 0;
      return held >= 30;
    }, 30000);
    return stats();
  };

  await toggle();
  await on();
  check(await badge() === "ON", "one click captures the tab and shows the ON badge");
  const quiet = await settled(12);
  near(quiet.shortTerm, -33.98, 0.2, "a real tab's quiet tone is measured at its true loudness, LUFS");
  near(quiet.gain, 12, 0.5, "and is lifted by the 12 dB boost cap");

  await page.evaluate(() => { window.level.gain.value = 0.7; });
  near((await settled(-14.9)).shortTerm, -3.1, 0.2, "the same tab turned loud, LUFS");
  check(true, "and is cut to the -18 LUFS target");

  await popup.locator("#target").fill("-24");
  await settled(-20.9);
  check(true, "moving the target slider changes the live gain");

  await page.reload();
  await page.click("button");
  await page.evaluate(() => { window.level.gain.value = 0.7; });
  await sleep(1500);
  check((await stats())?.momentary > -10, "still levelling after the page reloads");
  check(await badge() === "ON", `and the badge still says so (badge "${await badge()}")`);

  await toggle();
  await off();
  const contexts = () => worker.evaluate(async () => (await chrome.runtime.getContexts({ contextTypes: ["OFFSCREEN_DOCUMENT"] })).length);
  check(await badge() === "" && await contexts() === 0, "a second click releases the tab and closes the audio document");

  await toggle();
  await on();
  check(await badge() === "ON", "it can be turned on again");
  await page.close();
  await until("closing the tab cleans up", async () => await contexts() === 0);
  check(Object.keys((await worker.evaluate(() => chrome.storage.session.get("tabs"))).tabs).length === 0, "closing the tab cleans up");
} finally {
  await browser?.ctx.close().catch(() => {});
  server.close();
  try { rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); } catch { /* Windows may hold it a moment longer */ }
}
process.exit(failed ? 1 : 0);
