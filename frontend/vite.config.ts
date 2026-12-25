import { resolve } from "node:path";
import preact from "@preact/preset-vite";
import { defineConfig } from "vitest/config";

const api = process.env.API_ORIGIN || "http://localhost:30007";
const dir = import.meta.dirname;

// Three separate documents: patients, staff and the Observatory never share a bundle
// entry, so nobody downloads another role's interface.
export default defineConfig({
  plugins: [preact()],
  build: {
    assetsInlineLimit: 0,
    target: "es2022",
    modulePreload: { polyfill: false },
    rollupOptions: {
      input: {
        index: resolve(dir, "index.html"),
        admin: resolve(dir, "admin.html"),
        observatory: resolve(dir, "observatory.html")
      }
    }
  },
  server: { port: 30080, proxy: { "/api": { target: api, changeOrigin: true, rewrite: (path) => path.replace(/^\/api/, "") } } },
  test: { include: ["tests/**/*.test.ts"], environment: "node" }
});
