import globals from "globals";

export default [
  {
    files: [
      "appointment-service/src/**/*.js",
      "notification-service/src/**/*.js",
      "notification-service/server.js",
      "scripts/verify-repository.mjs",
    ],
    languageOptions: { ecmaVersion: "latest", globals: globals.node },
    rules: {
      "no-console": "off",
    },
  },
];
