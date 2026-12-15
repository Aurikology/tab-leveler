// Keeps site/privacy.html true: the extension asks for exactly the permissions the policy lists,
// has no host access or content scripts, and its code makes no network call outside its package.
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import assert from "node:assert/strict";

const dir = new URL("..", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1");
const manifest = JSON.parse(readFileSync(join(dir, "manifest.json"), "utf8"));
const policy = readFileSync(join(dir, "..", "site", "privacy.html"), "utf8");

assert.deepEqual([...manifest.permissions].sort(), ["offscreen", "storage", "tabCapture"]);
for (const p of manifest.permissions) assert.ok(policy.includes(`<code>${p}</code>`), `policy explains ${p}`);
for (const key of ["host_permissions", "optional_permissions", "optional_host_permissions", "content_scripts",
                   "externally_connectable", "web_accessible_resources"]) {
  assert.equal(manifest[key], undefined, `manifest has no ${key}`);
}

const banned = [/https?:\/\//, /\bXMLHttpRequest\b/, /\bWebSocket\b/, /\bsendBeacon\b/, /\bEventSource\b/,
                /\bimportScripts\s*\(/, /\beval\s*\(/, /\bnew Function\s*\(/];
const js = readdirSync(dir).filter((f) => f.endsWith(".js") || f.endsWith(".html"));
assert.ok(js.length >= 5, "found the extension's code");
for (const f of js) {
  const src = readFileSync(join(dir, f), "utf8");
  for (const re of banned) assert.ok(!re.test(src), `${f} matches ${re}`);
  // the one fetch loads the bundled leveler.wasm relative to the extension's own URL
  for (const m of src.matchAll(/fetch\(([^)]*)/g)) assert.match(m[1], /^new URL\("leveler\.wasm"/, `${f}: ${m[0]}`);
}
console.log(`privacy: ${manifest.permissions.length} permissions match the policy; ${js.length} files, no network calls`);
