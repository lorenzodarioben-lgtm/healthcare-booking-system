// Cloudflare Worker serving Harbour Health's static browser preview across all three
// independent entry documents:
//   /                  -> Patient booking & visits workspace (index.html)
//   /admin.html        -> Separate staff operations workspace (/admin redirects here)
//   /observatory.html  -> Booking Observatory (/observatory redirects here)

const SECURITY_HEADERS = {
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
  "Referrer-Policy": "strict-origin-when-cross-origin",
  "Permissions-Policy": "camera=(), geolocation=(), microphone=()",
  "Cross-Origin-Opener-Policy": "same-origin",
  "Cross-Origin-Resource-Policy": "same-origin",
  "Content-Security-Policy":
    "default-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'; object-src 'none'; font-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'"
};

function withSecurityHeaders(response, pathname) {
  const headers = new Headers(response.headers);
  for (const [name, value] of Object.entries(SECURITY_HEADERS)) {
    headers.set(name, value);
  }
  if (pathname.startsWith("/assets/")) {
    headers.set("Cache-Control", "public, max-age=31536000, immutable");
  } else if (pathname === "/" || pathname.endsWith(".html")) {
    headers.set("Cache-Control", "no-cache");
  }
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers
  });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const { pathname } = url;

    if (pathname === "/admin" || pathname === "/admin/") {
      return Response.redirect(new URL("/admin.html", url), 302);
    }
    if (pathname === "/observatory" || pathname === "/observatory/") {
      return Response.redirect(new URL("/observatory.html", url), 302);
    }

    const assetPath = pathname === "/" ? "/index.html" : pathname;
    const assetRequest = new Request(new URL(assetPath, url), request);
    const response = await env.ASSETS.fetch(assetRequest);

    if (response.status === 404) {
      return withSecurityHeaders(
        new Response("Not found", {
          status: 404,
          headers: { "Content-Type": "text/plain; charset=utf-8" }
        }),
        pathname
      );
    }

    return withSecurityHeaders(response, pathname);
  }
};
