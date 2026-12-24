// Makes .site-copy/: crowdlock.org as Cloudflare serves it, with the apps
// inside it, so neither the pages nor the downloads need GitHub.
//
// It takes the site's files as they are (leaving out what .nsyte-ignore lists,
// as the Nostr copy does), downloads the newest published test app and
// real-bitcoin app, and writes them in parts for worker.mjs to join.
//
// If a download fails, this fails and nothing is deployed: the copy already on
// Cloudflare stays up as it was. That is what should happen if GitHub goes.
//
// Run: node method/site/cloudflare/build.mjs   (wrangler deploy runs it too)

import { createHash } from "node:crypto";
import { cpSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const REPO = "https://github.com/Jimbus9/crowdlock";
const PART = 20 * 1024 * 1024; // Cloudflare's limit is 25 MiB a file

const root = fileURLToPath(new URL("../../../", import.meta.url));
const out = join(root, ".site-copy");

// ---- the pages

const ignored = readFileSync(join(root, ".nsyte-ignore"), "utf8").split(/\r?\n/)
  .map((l) => l.trim().replace(/\/$/, "")).filter((l) => l && !l.startsWith("#"));
const leftOut = (name) => name.startsWith(".") || name === "node_modules" || ignored.includes(name);

rmSync(out, { recursive: true, force: true });
mkdirSync(out);
for (const name of readdirSync(root)) if (!leftOut(name)) cpSync(join(root, name), join(out, name), { recursive: true });

// GitHub Pages lets any page read these files; so does this copy.
writeFileSync(join(out, "_headers"), "/*\n  Access-Control-Allow-Origin: *\n  X-Content-Type-Options: nosniff\n");

// ---- the apps

const testPage = readFileSync(join(root, "get/test/index.html"), "utf8");
const testUrl = /href="(https:\/\/github\.com\/Jimbus9\/crowdlock\/releases\/download\/(app-test-[0-9a-z-]+)\/crowdlock-test\.apk)"/.exec(testPage);
if (!testUrl) throw new Error("get/test/index.html doesn't link to a test app");

async function addApp(url, path) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url}: ${res.status}`);
  const bytes = Buffer.from(await res.arrayBuffer());
  // An APK is a zip file; an error page isn't.
  if (bytes.length < 10_000_000 || bytes.readUInt32LE(0) !== 0x04034b50) throw new Error(`${url} didn't give an app file (${bytes.length} bytes)`);
  const name = path.split("/").pop();
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  mkdirSync(join(out, dirname(path)), { recursive: true });
  const parts = [];
  for (let at = 0; at < bytes.length; at += PART) {
    const part = `/${path}.part${parts.length + 1}`;
    writeFileSync(join(out, part), bytes.subarray(at, at + PART));
    parts.push(part);
  }
  writeFileSync(join(out, `${path}.parts.json`), JSON.stringify({ name, size: bytes.length, sha256, parts }));
  writeFileSync(join(out, `${path}.sha256`), `${sha256}  ${name}\n`);
  console.log(`${path}  ${bytes.length} bytes  ${sha256}`);
}

await addApp(testUrl[1], "get/test/crowdlock-test.apk");
// Not linked from any page: the real app's button waits for the outside review.
await addApp(`${REPO}/releases/latest/download/crowdlock-mainnet.apk`, "get/app/crowdlock-mainnet.apk");

// The test app's page here starts this copy's own download, not GitHub's.
writeFileSync(join(out, "get/test/index.html"), testPage.replaceAll(testUrl[1], "crowdlock-test.apk"));
