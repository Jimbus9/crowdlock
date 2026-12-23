// Builds crowdlock.org's document pages from the Markdown files, so the
// documents can be read on the site itself, or on any copy of it, without
// GitHub. The Markdown stays the source; the pages are generated from it and
// committed, because the site is served as plain files with no build step.
//
//   node method/site/build.mjs           write the pages
//   node method/site/build.mjs --check   fail if any page is out of date
//
// Raw HTML in the Markdown is shown as text, never passed through.

import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { Marked } from "marked";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const check = process.argv.includes("--check");

// source, output, the menu item it sits under, one-line description
const DOCS = [
  ["spec/registration-format.md", "spec/registration-format.html", "docs", "What a membership record is, how to make one and how to check one."],
  ["spec/counting-rule.md", "spec/counting-rule.html", "docs", "How every published figure is worked out from public data."],
  ["spec/lock-format.md", "spec/lock-format.html", "docs", "How locked bitcoin is held, and the only two ways out."],
  ["spec/proposal-and-settlement.md", "spec/proposal-and-settlement.html", "docs", "How locked bitcoin is spent, and what happens when a proposal fails."],
  ["spec/commitment-format.md", "spec/commitment-format.html", "docs", "How one person backs one purchase."],
  ["spec/destinations-format.md", "spec/destinations-format.html", "docs", "The only addresses a proposal is allowed to pay."],
  ["spec/signed-file.md", "spec/signed-file.html", "docs", "How anybody can tell a Crowdlock's real rules from a copy."],
  ["spec/running-your-own.md", "spec/running-your-own.html", "docs", "Starting a Crowdlock of your own."],
  ["REVIEWING.md", "reviewing.html", "review", "How to review Crowdlock, and what has and hasn't been checked."],
  ["REVIEW-HISTORY.md", "review-history.html", "review", "Every fault the project's own reviews have found."],
];

const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

// Heading ids as GitHub makes them, so links like #the-minimum keep working.
function slugger() {
  const seen = new Map();
  return (text) => {
    let s = text.toLowerCase().trim().replace(/<[^>]+>/g, "").replace(/[^\p{L}\p{N}\s_-]/gu, "").replace(/\s/g, "-");
    const n = seen.get(s) ?? 0;
    seen.set(s, n + 1);
    return n ? `${s}-${n}` : s;
  };
}

function render(md) {
  const slug = slugger();
  const marked = new Marked({ gfm: true });
  marked.use({
    renderer: {
      html({ text }) { return esc(text); },
      heading({ tokens, depth, text }) {
        const inner = this.parser.parseInline(tokens);
        const id = slug(text.replace(/[`*_]/g, ""));
        return `<h${depth} id="${esc(id)}">${inner}</h${depth}>\n`;
      },
      table(token) {
        // Wide tables scroll sideways on a phone instead of breaking the page.
        const head = token.header.map((c) => `<th>${this.parser.parseInline(c.tokens)}</th>`).join("");
        const rows = token.rows.map((r) => `<tr>${r.map((c) => `<td>${this.parser.parseInline(c.tokens)}</td>`).join("")}</tr>`).join("\n");
        return `<div class="scroller"><table>\n<thead><tr>${head}</tr></thead>\n<tbody>\n${rows}\n</tbody></table></div>\n`;
      },
    },
  });
  return marked.parse(md);
}

function page({ title, description, out, src, body, menu }) {
  const depth = out.split("/").length - 1;
  const up = depth ? "../".repeat(depth) : "";
  const canonical = `https://crowdlock.org/${out}`;
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>${esc(title)} — Crowdlock</title>
<meta name="description" content="${esc(description)}">
<link rel="canonical" href="${canonical}">
<meta property="og:type" content="article">
<meta property="og:site_name" content="Crowdlock">
<meta property="og:title" content="${esc(title)} — Crowdlock">
<meta property="og:description" content="${esc(description)}">
<meta property="og:url" content="${canonical}">
<meta property="og:image" content="https://crowdlock.org/assets/og-image.png">
<meta name="twitter:card" content="summary_large_image">
<link rel="icon" href="${up}assets/favicon.svg" type="image/svg+xml">
<link rel="apple-touch-icon" href="${up}assets/apple-touch-icon.png">
<link rel="stylesheet" href="${up}style.css">
</head>
<body>
<!-- Generated from ${src} by method/site/build.mjs. Edit the Markdown, not this page. -->

<header class="top"><div class="wrap">
  <a class="brand" href="${up}./">
    <svg class="mark" width="40" height="40" viewBox="0 0 96 100" role="img" aria-label="Crowdlock"><path d="M9,78 V55 a13,13 0 0 1 26,0 V78 M35,55 a13,13 0 0 1 26,0 V78 M61,55 a13,13 0 0 1 26,0 V78"></path><circle cx="22" cy="27" r="7.5"></circle><circle cx="74" cy="27" r="7.5"></circle><circle class="mid" cx="48" cy="27" r="7.5"></circle></svg>
    Crowdlock
  </a>
  <nav aria-label="Main">
    <a href="${up}spec/"${menu === "docs" ? ' aria-current="true"' : ""}>The documents</a>
    <a href="${up}reviewing.html"${menu === "review" ? ' aria-current="true"' : ""}>Reviewing</a>
    <a href="https://github.com/Jimbus9/crowdlock">Source</a>
  </nav>
</div></header>

<main class="wrap doc">
${body}
<p class="note">This page is generated from <a href="${up}${src}">${esc(src.split("/").pop())}</a>, the plain text it was written in.</p>
</main>

<footer class="foot"><div class="wrap">
  <p>Questions, problems or ideas: <a href="mailto:hello@crowdlock.org">hello@crowdlock.org</a>.</p>
  <p>Code: MIT licence. Documents: CC BY 4.0.</p>
  <p>Crowdlock is not a financial investment service. Nothing here is legal or financial advice.</p>
</div></footer>

</body>
</html>
`;
}

let stale = 0;
for (const [src, out, menu, description] of DOCS) {
  const md = readFileSync(join(root, src), "utf8");
  const title = (md.match(/^#\s+(.+)$/m)?.[1] ?? src).replace(/[`*_]/g, "").trim();
  const html = page({ title, description, out, src, body: render(md), menu });
  const path = join(root, out);
  if (check) {
    if (!existsSync(path) || readFileSync(path, "utf8") !== html) { console.log(`OUT OF DATE  ${out}   (from ${src})`); stale++; }
  } else {
    writeFileSync(path, html);
    console.log(`wrote ${out}`);
  }
}
if (check) {
  console.log(stale ? `\nFAIL  ${stale} page(s) out of date: run  node method/site/build.mjs  and commit.` : `PASS  every document page matches its Markdown (${DOCS.length} pages)`);
  process.exit(stale ? 1 : 0);
}
