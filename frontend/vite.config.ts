import preact from "@preact/preset-vite";
import { resolve } from "node:path";
import { defineConfig } from "vite";

const gateway = process.env.HARBOUR_GATEWAY ?? "http://localhost:30080";

// Three documents share one application. index.html is only served for the front page,
// so it alone preloads the room. observatory.html is dark from its first paint, and
// app.html answers every other address.
export default defineConfig({
  plugins: [
    preact(),
    {
      name: "documents",
      configureServer(server) {
        server.middlewares.use((request, _response, next) => {
          const path = request.url?.split("?")[0];
          if (path === "/observatory") request.url = "/observatory.html";
          else if (/^\/(book|team|visits|admin)(\/|$)/.test(path ?? "")) request.url = "/app.html";
          next();
        });
      },
    },
  ],
  build: {
    target: "es2022",
    assetsInlineLimit: 0,
    rollupOptions: {
      input: {
        index: resolve(import.meta.dirname, "index.html"),
        app: resolve(import.meta.dirname, "app.html"),
        observatory: resolve(import.meta.dirname, "observatory.html"),
      },
    },
  },
  worker: { format: "es" },
  server: {
    port: 5173,
    strictPort: true,
    proxy: { "/api": { target: gateway } },
  },
});
