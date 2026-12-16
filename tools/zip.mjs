// Packs the extension into dist/tab-leveler-<version>.zip: the file for "Load unpacked" (after
// extracting) and for the Chrome Web Store. manifest.json sits at the root, as the store requires.
// Tests stay out. Dates are fixed, so the same source gives the same bytes.
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join, posix } from "node:path";
import { fileURLToPath } from "node:url";
import { crc32, deflateRawSync } from "node:zlib";

const root = fileURLToPath(new URL("../extension/", import.meta.url));
const dist = fileURLToPath(new URL("../dist/", import.meta.url));
const { version } = JSON.parse(readFileSync(join(root, "manifest.json"), "utf8"));

function list(dir = "") {
  return readdirSync(join(root, dir), { withFileTypes: true }).flatMap((e) => {
    const path = posix.join(dir, e.name);
    if (e.isDirectory()) return path === "tests" ? [] : list(path);
    return [path];
  });
}

const DATE = (1 << 5) | 1;  // 1980-01-01, the earliest date a zip can hold
const locals = [], centrals = [];
let offset = 0;
const files = list().sort();
for (const path of files) {
  const name = Buffer.from(path), raw = readFileSync(join(root, path)), data = deflateRawSync(raw, { level: 9 });
  const common = Buffer.alloc(26);  // the fields both headers share, from "version needed" on
  common.writeUInt16LE(20, 0);
  common.writeUInt16LE(8, 4);  // deflate
  common.writeUInt16LE(DATE, 8);
  common.writeUInt32LE(crc32(raw), 10);
  common.writeUInt32LE(data.length, 14);
  common.writeUInt32LE(raw.length, 18);
  common.writeUInt16LE(name.length, 22);
  locals.push(Buffer.from("PK\x03\x04"), common, name, data);
  const tail = Buffer.alloc(14);
  tail.writeUInt32LE(offset, 10);
  centrals.push(Buffer.from("PK\x01\x02"), Buffer.from([20, 0]), common, tail, name);
  offset += 30 + name.length + data.length;
}
const central = Buffer.concat(centrals), end = Buffer.alloc(22);
end.write("PK\x05\x06", 0, "latin1");
end.writeUInt16LE(files.length, 8);
end.writeUInt16LE(files.length, 10);
end.writeUInt32LE(central.length, 12);
end.writeUInt32LE(offset, 16);

mkdirSync(dist, { recursive: true });
const zip = Buffer.concat([...locals, central, end]);
writeFileSync(join(dist, `tab-leveler-${version}.zip`), zip);
console.log(`dist/tab-leveler-${version}.zip ${files.length} files, ${zip.length} bytes`);
