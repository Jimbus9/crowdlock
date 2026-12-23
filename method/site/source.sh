#!/usr/bin/env bash
# Makes get/source/crowdlock-source.zip: this repository at its last commit,
# without its history. Run it at each release, after committing everything
# else, then commit what it makes.
set -euo pipefail
cd "$(dirname "$0")/../.."
[ -z "$(git status --porcelain -- . ':!get/source')" ] || { echo "Commit everything else first: the zip holds only what is committed."; exit 1; }
mkdir -p get/source
rm -f get/source/crowdlock-source.zip
git archive --format=zip --prefix=crowdlock/ -o get/source/crowdlock-source.zip HEAD
(cd get/source && sha256sum crowdlock-source.zip > crowdlock-source.zip.sha256)
at="$(git show -s --format=%cd --date=format:'%-d %B %Y' HEAD), commit <code>$(git rev-parse --short HEAD)</code>"
sed -i -E "s#(<span id=\"at\">).*(</span>)#\\1${at}\\2#" get/source/index.html
ls -l get/source
