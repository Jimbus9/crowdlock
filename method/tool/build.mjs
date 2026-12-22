// Builds the command-line tool into one file anybody can download and run:
// get/tool/crowdlock.mjs, with its fingerprint beside it.
//
//   (cd app && npm ci) && cd method/tool && npm ci && node build.mjs [--check]
//
// The source is crowdlock.mjs here and the app's own code; the libraries are
// the ones the app pins. The built file is committed, so using it needs
// nothing but Node. --check builds it again and fails if the committed one
// differs, so what is published is always what the source makes.

import { build } from "esbuild";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const out = resolve(root, "get/tool/crowdlock.mjs");
const result = await build({
  absWorkingDir: root,
  entryPoints: ["method/tool/crowdlock.mjs"],
  bundle: true, write: false, format: "esm", platform: "node", target: "node22",
  minify: false, legalComments: "inline", nodePaths: [resolve(root, "app/node_modules")],
  define: { "process.env.NODE_ENV": '"production"' },
  banner: { js: 'import { createRequire as __cr } from "node:module"; const require = __cr(import.meta.url);' },
  logLevel: "warning",
});
const made = result.outputFiles[0].text;
const sum = `${createHash("sha256").update(made).digest("hex")}  crowdlock.mjs\n`;
if (process.argv.includes("--check")) {
  const same = readFileSync(out, "utf8") === made && readFileSync(`${out}.sha256`, "utf8") === sum;
  console.log(same ? "PASS  the published tool is what the source makes" : "FAIL  get/tool/crowdlock.mjs is not what the source makes: run node method/tool/build.mjs");
  process.exit(same ? 0 : 1);
}
writeFileSync(out, made); writeFileSync(`${out}.sha256`, sum);
console.log(sum.trim());
