// Automated accessibility over every page in the states people actually meet. It can't
// judge everything, so keyboard, focus and announcements are tested in the journeys.
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import {
  book,
  freeDay,
  register,
  reviewPath,
  signedIn,
  someone,
  staffToken,
  tidy,
} from "./clinic.ts";

test.afterEach(tidy);

async function sound(page: Page, what: string) {
  // Colours are judged at rest, not halfway through an arrival.
  await page.evaluate(() =>
    Promise.all(
      document
        .getAnimations()
        .filter(
          (item) =>
            // What follows the scroll is always where it should be, and never finishes.
            item.timeline === document.timeline &&
            item.effect?.getComputedTiming().iterations !== Infinity,
        )
        .map((item) => item.finished.catch(() => null)),
    ),
  );
  const { violations } = await new AxeBuilder({ page })
    .withTags([
      "wcag2a",
      "wcag2aa",
      "wcag21a",
      "wcag21aa",
      "wcag22aa",
      "best-practice",
    ])
    .analyze();
  expect
    .soft(
      violations.map(
        ({ id, nodes }) =>
          `${what}: ${id} at ${nodes
            .slice(0, 4)
            .map(
              (node) =>
                `${node.target.join(" ")} (${node.any[0]?.message ?? node.failureSummary})`,
            )
            .join(" | ")}`,
      ),
    )
    .toEqual([]);
}
const heading = (page: Page) =>
  expect(page.getByRole("heading", { level: 1 }).first()).toBeVisible();

test("the pages anybody can open", async ({ page }) => {
  for (const path of ["/", "/book", "/team", "/visits", "/admin", "/nowhere"]) {
    await page.goto(path);
    await heading(page);
    await page.waitForLoadState("networkidle");
    await sound(page, path);
  }
});

test("a patient’s own pages", async ({ page }) => {
  const token = await register(someone());
  const day = await freeDay(1, test.info().parallelIndex + 4);
  const { data: visit } = await book(day[4], token);
  await page.goto(reviewPath(day[8]));
  await heading(page);
  await sound(page, "review, signed out");
  await signedIn(page, token);
  for (const [path, name] of [
    [reviewPath(day[8]), "review"],
    ["/visits", "visits"],
    [`/visits/${visit.id}`, "pass"],
  ]) {
    await page.goto(path);
    await heading(page);
    await page.waitForLoadState("networkidle");
    await sound(page, name);
  }
  await page
    .getByRole("button", { name: /Cancel/ })
    .first()
    .click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await sound(page, "cancel dialog");
});

test("the staff desk", async ({ page }) => {
  await signedIn(page, await staffToken(), "staff");
  for (const path of [
    "/admin",
    "/admin?date=2026-12-31",
    "/admin?view=times",
    "/admin?view=week",
    "/admin/people",
    "/admin/clinicians",
    "/admin/activity",
    "/admin/health",
  ]) {
    await page.goto(path);
    await heading(page);
    await page.waitForLoadState("networkidle");
    await sound(page, path);
  }
  await page.keyboard.press("Control+k");
  await expect(page.getByRole("dialog")).toBeVisible();
  await sound(page, "find");
});

test("the Observatory", async ({ page }) => {
  for (const story of ["slot", "retry", "edge"]) {
    await page.goto(`/observatory?story=${story}`);
    await heading(page);
    await page.locator("summary").first().click();
    await page.locator("summary").last().click();
    await page.getByRole("slider", { name: "Playhead" }).press("End");
    await sound(page, story);
  }
});
