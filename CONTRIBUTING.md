# Contributing

Thanks for improving the Healthcare Booking System. Contributions should make the
reference safer, clearer, or more maintainable without representing it as a
production clinical service.

## Before opening a pull request

1. Start from the current `main` branch and keep each change focused.
2. Do not commit credentials, real patient information, production endpoints, or
   generated coverage, browser, or build artifacts.
3. Add or update tests and documentation when behavior, deployment, API contracts,
   security boundaries, or operational instructions change.
4. Run the relevant checks locally. The baseline set is `npm ci`, `npm run lint`,
   `npm run test:scripts`, `npm run test:frontend`, and both service test suites.
5. Explain the problem, approach, verification performed, and any remaining limits
   in the pull request description.

## Engineering expectations

- Preserve role separation: patient-facing code must not expose administrative
  controls, and server-side authorization remains the authority.
- Treat PostgreSQL constraints and migrations as part of the correctness contract.
  Production migrations belong in the explicit one-shot workload, not API startup.
- Keep external actions and downloaded tools pinned and verifiable. Do not weaken
  CI checks merely to obtain a passing run.
- Use accessible semantic HTML and retain the browser smoke coverage when changing
  either frontend portal.

Maintainers may request smaller commits, additional tests, or documentation before
merging. By contributing, you agree to follow the [Code of Conduct](CODE_OF_CONDUCT.md).
