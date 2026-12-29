// The whole site in a second browser engine: every address, one booking, no surprises.
import { expect, test } from "@playwright/test";
import {
  freeDay,
  mine,
  register,
  reviewPath,
  signedIn,
  someone,
  tidy,
} from "./clinic.ts";

test.afterEach(tidy);

for (const [path, words] of [
  ["/", /Be seen\s+by the sea/],
  ["/book", /./],
  ["/team", /./],
  ["/visits", /./],
  ["/admin", /./],
  ["/observatory", /Two requests/],
  ["/observatory?story=edge", /One ends/],
  ["/nowhere", /./],
] as const)
  test(`${path} opens, reloads and speaks for itself`, async ({ page }) => {
    const wrong: string[] = [];
    page.on("pageerror", (error) => wrong.push(error.message));
    page.on(
      "console",
      (message) =>
        message.type() === "error" &&
        !/webgl|preload/i.test(message.text()) &&
        wrong.push(message.text()),
    );
    for (const open of [() => page.goto(path), () => page.reload()]) {
      await open();
      await expect(
        page.getByRole("heading", { level: 1 }).first(),
      ).toHaveText(words);
      expect(
        await page.evaluate(
          () =>
            document.documentElement.scrollWidth -
            document.documentElement.clientWidth,
        ),
      ).toBeLessThanOrEqual(0);
      // Firefox reports a font it was still fetching when the page was left.
      await page.evaluate(() => document.fonts.ready.then(() => {}));
    }
    expect(wrong).toEqual([]);
  });

test("a half-hour can be booked", async ({ page }) => {
  const token = await register(someone());
  const [slot] = await freeDay(1, 8);
  await signedIn(page, token);
  await page.goto(reviewPath(slot));
  await page.getByRole("button", { name: /Confirm/ }).click();
  await expect(page).toHaveURL(/\/visits\/\d+/);
  const visits = await mine(token);
  expect(visits).toHaveLength(1);
  expect(visits[0].startAt).toBe(slot.startAt);
});

test("the replay runs to its end", async ({ page }) => {
  await page.goto("/observatory?story=retry");
  await page.getByRole("button", { name: /Change speed/ }).click();
  await page.getByRole("button", { name: "Play" }).click();
  await expect(page.getByRole("button", { name: "Replay" })).toBeVisible({
    timeout: 20_000,
  });
  await expect(
    page.locator(".tag--answer", { hasText: "Same visit" }),
  ).toBeVisible();
});
