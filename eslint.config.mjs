import globals from "globals";

export default [
  {
    files: [
      "appointment-service/server.js",
      "appointment-service/src/**/*.js",
      "notification-service/src/**/*.js",
      "notification-service/server.js",
      "scripts/*.mjs",
      "scripts/lib/*.mjs",
      "scripts/tests/*.mjs",
      "load-tests/lib/*.js",
    ],
    languageOptions: { ecmaVersion: "latest", globals: globals.node },
    rules: {
      "no-console": "off",
      "no-undef": "error",
      "no-unused-vars": [
        "error",
        { argsIgnorePattern: "^_", caughtErrorsIgnorePattern: "^_" },
      ],
      "no-unreachable": "error",
      "no-dupe-keys": "error",
      "no-dupe-args": "error",
      "no-redeclare": "error",
      "no-constant-condition": "error",
      "no-func-assign": "error",
      "no-import-assign": "error",
      "use-isnan": "error",
      "valid-typeof": "error",
      eqeqeq: ["error", "always"],
    },
  },
];
