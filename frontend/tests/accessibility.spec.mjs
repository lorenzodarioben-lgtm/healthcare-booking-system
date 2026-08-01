import { expect, test } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { createFrontendFixtureServer } from "../../scripts/serve-frontend-fixture.mjs";

const patientProfile = { email: "pat@example.test", fullName: "Pat Example" };
const appointment = {
  id: 1,
  patientName: "Pat Example",
  specialist: "General practice",
  date: "2030-04-15T09:00:00.000Z",
  startAt: "2030-04-15T09:00:00.000Z",
  endAt: "2030-04-15T09:30:00.000Z",
  status: "Booked",
};
const clinician = {
  id: 1,
  fullName: "Dr Lee",
  specialty: "General practice",
  location: "Harbour Clinic",
  availableDays: ["Monday"],
};
const pageErrors = new WeakMap();
let fixtureServer;
let frontendBaseUrl;

function responseFor(pathname) {
  if (pathname === "/appointments") return [appointment];
  if (pathname === "/doctors") return [clinician];
  if (pathname === "/doctors/1/availability")
    return [{ dayOfWeek: 1, startTime: "09:00", endTime: "12:00" }];
  if (pathname === "/patients")
    return [{ ...patientProfile, id: 1, phone: "", dateOfBirth: "" }];
  if (pathname === "/health") return { status: "OK", database: "connected" };
  if (pathname === "/cache/status") return { enabled: false, connected: false };
  if (pathname === "/rate-limit/status")
    return { enabled: false, lastDecision: "disabled" };
  return {};
}

async function mockApi(page) {
  await page.route("**/api/**", async (route) => {
    const url = new URL(route.request().url());
    await route.fulfill({
      contentType: "application/json",
      body: JSON.stringify(responseFor(url.pathname.replace(/^\/api/, ""))),
    });
  });
}

async function expectNoSeriousAccessibilityViolations(page) {
  const results = await new AxeBuilder({ page }).analyze();
  const seriousOrCritical = results.violations.filter((violation) =>
    ["serious", "critical"].includes(violation.impact),
  );
  expect(seriousOrCritical).toEqual([]);
}

test.beforeEach(async ({ page }) => {
  const errors = [];
  pageErrors.set(page, errors);
  page.on("pageerror", (error) => errors.push(error.message));
});

async function expectNoPageErrors(page) {
  expect(pageErrors.get(page)).toEqual([]);
}

test.beforeAll(async () => {
  fixtureServer = createFrontendFixtureServer();
  await new Promise((resolve) => fixtureServer.listen(0, "127.0.0.1", resolve));
  const address = fixtureServer.address();
  frontendBaseUrl = `http://127.0.0.1:${address.port}`;
});

test.afterAll(async () => {
  await new Promise((resolve, reject) =>
    fixtureServer.close((error) => (error ? reject(error) : resolve())),
  );
});

test("frontend fixture serves only frontend assets", async ({ request }) => {
  const response = await request.get(`${frontendBaseUrl}/..%2Fpackage.json`);
  expect(response.status()).toBe(404);
});

test("patient portal has semantic login controls, supports reduced motion, and avoids serious axe findings", async ({
  page,
}) => {
  await mockApi(page);
  await page.goto(`${frontendBaseUrl}/`);
  await expect(
    page.getByRole("heading", {
      name: "Sign in to manage your health appointments.",
    }),
  ).toBeVisible();
  await expect(page.getByRole("tab", { name: "Sign in" })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  await expect(page.locator("#auth-notice")).toHaveAttribute("role", "status");
  await expect(page.locator("#auth-notice")).toHaveAttribute(
    "aria-live",
    "polite",
  );
  const signInForm = page.locator("#sign-in-form");
  await expect(signInForm.getByLabel("Email address")).toBeVisible();
  await signInForm.getByLabel("Email address").press("Tab");
  await expect(signInForm.getByLabel("Password")).toBeFocused();
  await page.getByRole("tab", { name: "Create account" }).press("Enter");
  await expect(
    page.getByRole("tab", { name: "Create account" }),
  ).toHaveAttribute("aria-selected", "true");
  await expect(
    page.getByRole("button", { name: "Create patient account" }),
  ).toBeVisible();
  await page.emulateMedia({ reducedMotion: "reduce" });
  await expect
    .poll(() =>
      page.evaluate(
        () => matchMedia("(prefers-reduced-motion: reduce)").matches,
      ),
    )
    .toBe(true);
  await expectNoSeriousAccessibilityViolations(page);
  await expectNoPageErrors(page);
});

test("patient portal renders a mocked authenticated workspace without contacting a live service", async ({
  page,
}) => {
  await page.addInitScript(
    ({ profile }) => {
      sessionStorage.setItem("healthcare-token", "test-token");
      sessionStorage.setItem("healthcare-profile", JSON.stringify(profile));
    },
    { profile: patientProfile },
  );
  await mockApi(page);
  await page.goto(`${frontendBaseUrl}/`);
  await expect(page.getByRole("heading", { name: "Your care" })).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Book an appointment" }),
  ).toBeVisible();
  await expect(page.getByRole("link", { name: "Find a doctor" })).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Care operations" }),
  ).toHaveCount(0);
  await expectNoSeriousAccessibilityViolations(page);
  await expectNoPageErrors(page);
});

test("administrator portal has semantic login controls and a mocked authenticated workspace", async ({
  page,
}) => {
  await mockApi(page);
  await page.goto(`${frontendBaseUrl}/admin.html`);
  await expect(
    page.getByRole("heading", { name: "Administrator sign in" }),
  ).toBeVisible();
  await expect(page.locator("#auth-notice")).toHaveAttribute("role", "status");
  await expect(page.locator("#auth-notice")).toHaveAttribute(
    "aria-live",
    "polite",
  );
  await expect(page.getByLabel("Email address")).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Sign in to operations" }),
  ).toBeVisible();
  await expectNoSeriousAccessibilityViolations(page);

  await page.addInitScript(() => {
    sessionStorage.setItem("healthcare-admin-token", "test-token");
    sessionStorage.setItem("healthcare-admin-email", "admin@example.test");
  });
  await page.goto(`${frontendBaseUrl}/admin.html`);
  await expect(
    page.getByRole("heading", { name: "Care operations" }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Refresh status" }),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", {
      name: "Sign in to manage your health appointments.",
    }),
  ).toHaveCount(0);
  await expectNoSeriousAccessibilityViolations(page);
  await expectNoPageErrors(page);
});
