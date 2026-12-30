// The public demonstration on Cloudflare's free plan. The website is served as files, and
// one Durable Object is the clinic: the same Express application the containers run, on
// the SQLite store beside it. See docs/public-demo.md.
import { ClinicService } from "./clinic.mjs";
import { film } from "./film.mjs";
export { ClinicService };

// The same policy as frontend/nginx.conf.
const PROTECTION = {
  "Content-Security-Policy":
    "default-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'; img-src 'self' data:; font-src 'self'; style-src 'self'; script-src 'self'; connect-src 'self'",
  "Cross-Origin-Opener-Policy": "same-origin",
  "Cross-Origin-Resource-Policy": "same-origin",
  "Permissions-Policy": "camera=(), geolocation=(), microphone=()",
  "Referrer-Policy": "strict-origin-when-cross-origin",
  "Strict-Transport-Security": "max-age=31536000",
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
};
// Addresses the application knows. Anything else is its own "not found" page.
const KNOWN =
  /^\/(book(\/review)?|team|visits(\/[0-9]+)?|admin(\/[a-z]+(\/[0-9]+)?)?)\/?$/;
// For whoever runs the service, not for whoever visits it.
const PRIVATE = /^\/(health|metrics|cache|rate-limit)(\/|$)/;

function answer(response, { status = response.status, cache } = {}) {
  const headers = new Headers(response.headers);
  for (const [name, value] of Object.entries(PROTECTION))
    headers.set(name, value);
  if (cache) headers.set("Cache-Control", cache);
  return new Response(response.body, { status, headers });
}
const refusal = (status, code, message) =>
  answer(Response.json({ error: { code, message } }, { status }), {
    cache: "no-store",
  });

async function askClinic(request, env, url) {
  const path = url.pathname.slice("/api".length) || "/";
  if (PRIVATE.test(path)) return refusal(404, "NOT_FOUND", "Route not found");
  const headers = new Headers(request.headers);
  // The service counts attempts by address, so it is only ever told the real one.
  headers.set(
    "X-Forwarded-For",
    request.headers.get("CF-Connecting-IP") ?? "127.0.0.1",
  );
  headers.set("X-Forwarded-Proto", url.protocol.slice(0, -1));
  headers.set("X-Request-Id", crypto.randomUUID());
  try {
    const clinic = env.CLINIC.getByName("harbour", { locationHint: "oc" });
    const body = ["GET", "HEAD"].includes(request.method)
      ? undefined
      : await request.arrayBuffer();
    return answer(
      await clinic.fetch(
        new Request(new URL(path + url.search, url), {
          method: request.method,
          headers,
          body,
        }),
      ),
    );
  } catch (error) {
    console.error("The clinic did not answer:", error?.message);
    return refusal(
      502,
      "GATEWAY_NO_ANSWER",
      "The booking service did not answer",
    );
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const { pathname } = url;
    if (pathname.startsWith("/api/")) return askClinic(request, env, url);
    if (!["GET", "HEAD"].includes(request.method))
      return answer(
        new Response(null, { status: 405, headers: { Allow: "GET, HEAD" } }),
      );

    if (pathname === "/film.mp4") return film(request, env.ASSETS);
    const file = (name) =>
      env.ASSETS.fetch(
        new Request(new URL(name, url), {
          method: request.method,
          headers: request.headers,
        }),
      );
    if (pathname === "/index.html")
      return answer(
        new Response(null, { status: 308, headers: { Location: "/" } }),
      );
    if (pathname === "/")
      return answer(await file("/index.html"), { cache: "no-cache" });
    if (pathname === "/observatory")
      return answer(await file("/observatory.html"), { cache: "no-cache" });
    if (KNOWN.test(pathname))
      return answer(await file("/app.html"), { cache: "no-cache" });
    const found = await file(pathname);
    if (found.status !== 404) return answer(found);
    // Moments after a release a file may not have arrived yet. A browser that remembered
    // that it was missing would show an empty page long after it had.
    if (/^\/(assets|fonts)\//.test(pathname))
      return answer(new Response("Not found", { status: 404 }), {
        cache: "no-store",
      });
    const lost = await env.ASSETS.fetch(
      new Request(new URL("/app.html", url), { method: request.method }),
    );
    return answer(lost, { status: 404, cache: "no-cache" });
  },
};
