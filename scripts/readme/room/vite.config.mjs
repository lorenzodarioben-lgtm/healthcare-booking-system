// Serves the README's own drawings, which borrow the site's room, type and marks as they are.
import { resolve } from "node:path";

const root = resolve(import.meta.dirname, "../../..");
export default {
  root,
  configFile: false,
  publicDir: resolve(root, "frontend/public"),
  cacheDir: resolve(root, "tmp/readme-vite"),
  server: { port: 5290, strictPort: true, host: "127.0.0.1", fs: { allow: [root] }, hmr: false, watch: { ignored: ["**/node_modules/**", "**/tmp/**", "**/docs/**", "**/appointment-service/**"] } },
  optimizeDeps: { noDiscovery: true, include: [] },
};
