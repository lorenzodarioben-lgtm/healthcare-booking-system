import globals from "globals";

export default [
  {
    files: [
      "appointment-service/server.js",
      "appointment-service/src/**/*.js",
      "appointment-service/tests/integration/*.js",
      "notification-service/src/**/*.js",
      "notification-service/server.js",
      "cloudflare/*.mjs",
      "cloudflare/*.cjs",
      "scripts/*.mjs",
      "scripts/lib/*.mjs",
      "scripts/phase1/**/*.mjs",
      "scripts/phase2/*.mjs",
      "scripts/tests/*.mjs",
      "load-tests/lib/*.js",
    ],
    languageOptions: { ecmaVersion: "latest", globals: globals.node },
    rules: {
      "no-console": "off",
    },
  },
];
