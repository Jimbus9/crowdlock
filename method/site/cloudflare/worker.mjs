// Serves the app files on the Cloudflare copy of crowdlock.org.
//
// Every page is a plain file and never reaches this code. An app is about
// 75 MB and Cloudflare takes no single file over 25 MiB, so build.mjs cuts each
// app into parts and this sends the parts one after another, as one download.

const reply = (text, status, headers = {}) =>
  new Response(text, { status, headers: { "content-type": "text/plain; charset=utf-8", ...headers } });

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const file = (path) => env.ASSETS.fetch(new Request(new URL(path, url.origin)));

    const listed = url.pathname.endsWith(".apk") ? await file(`${url.pathname}.parts.json`) : null;
    if (!listed?.ok) return reply("Nothing here.", 404);
    if (request.method !== "GET" && request.method !== "HEAD") return reply("Only GET and HEAD.", 405, { allow: "GET, HEAD" });

    const { name, size, sha256, parts } = await listed.json();
    const headers = {
      "content-type": "application/vnd.android.package-archive",
      "content-disposition": `attachment; filename="${name}"`,
      "content-length": String(size),
      "cache-control": "no-cache",
      "access-control-allow-origin": "*",
      "x-content-type-options": "nosniff",
      etag: `"${sha256}"`,
    };
    if (request.method === "HEAD") return new Response(null, { headers });

    // The first part is fetched before answering, so a missing one is an error
    // and not a broken download. FixedLengthStream fails the download if the
    // parts don't add up to the size promised.
    const first = await file(parts[0]);
    if (!first.ok) return reply("The app file is missing here.", 502);
    const { readable, writable } = new FixedLengthStream(size);
    const send = async () => {
      try {
        for (let i = 0; i < parts.length; i++) {
          const part = i === 0 ? first : await file(parts[i]);
          if (!part.ok) throw new Error(`${parts[i]}: ${part.status}`);
          await part.body.pipeTo(writable, { preventClose: true, preventAbort: true });
        }
        await writable.close();
      } catch (e) {
        await writable.abort(e).catch(() => {});
      }
    };
    send();
    return new Response(readable, { headers });
  },
};
