// The README's film, a part at a time. Safari only plays a video whose server can hand
// over any part of it, and every browser needs that to jump ahead. Cloudflare's own file
// store always sends the whole thing.

/** The first and last byte asked for, null for all of it, or undefined if there is no such part. */
export function part(range, size) {
  const asked = /^bytes=(\d*)-(\d*)$/.exec(range?.trim() ?? "");
  if (!asked || (!asked[1] && !asked[2])) return null;
  const [from, to] = [asked[1], asked[2]];
  if (!from)
    return Number(to) ? [Math.max(0, size - Number(to)), size - 1] : undefined;
  const last = to ? Math.min(Number(to), size - 1) : size - 1;
  if (to && Number(to) < Number(from)) return null;
  return Number(from) < size ? [Number(from), last] : undefined;
}

export async function film(request, assets) {
  const headers = new Headers({
    "Content-Type": "video/mp4",
    "Accept-Ranges": "bytes",
    "Cache-Control": "public, max-age=86400",
    "Cross-Origin-Resource-Policy": "same-origin",
    "Strict-Transport-Security": "max-age=31536000",
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
  });
  const whole = await assets.fetch(new Request(request.url));
  if (!whole.ok) return whole;
  const etag = whole.headers.get("ETag");
  if (etag) headers.set("ETag", etag);
  // A browser holding part of an older film needs all of the new one.
  const older = request.headers.get("If-Range");
  const range = older && older !== etag ? null : request.headers.get("Range");
  if (request.method === "HEAD" || !range) {
    const length = whole.headers.get("Content-Length");
    if (length) headers.set("Content-Length", length);
    if (request.method !== "HEAD") return new Response(whole.body, { headers });
    await whole.body?.cancel();
    return new Response(null, { headers });
  }
  const bytes = new Uint8Array(await whole.arrayBuffer());
  const wanted = part(range, bytes.length);
  if (wanted === null) return new Response(bytes, { headers });
  if (!wanted) {
    headers.set("Content-Range", `bytes */${bytes.length}`);
    return new Response(null, { status: 416, headers });
  }
  const [from, to] = wanted;
  headers.set("Content-Range", `bytes ${from}-${to}/${bytes.length}`);
  return new Response(bytes.subarray(from, to + 1), { status: 206, headers });
}
