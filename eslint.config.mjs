import globals from "globals";

export default [
  {
    files: [
      "appointment-service/src/**/*.js",
      "notification-service/src/**/*.js",
      "notification-service/server.js",
      "scripts/*.mjs",
      "scripts/lib/*.mjs",
      "scripts/tests/*.mjs",
      "frontend/tests/*.mjs",
      "playwright.config.mjs",
      "load-tests/lib/*.js",
    ],
    languageOptions: { ecmaVersion: "latest", globals: globals.node },
    rules: {
      "no-console": "off",
    },
  },
];
