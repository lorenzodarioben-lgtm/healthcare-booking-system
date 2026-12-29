import { expect, test } from "@playwright/test";
import {
  book,
  call,
  freeDay,
  register,
  reviewPath,
  signedIn,
  someone,
  staffToken,
  tidy,
} from "./clinic.ts";

test.afterEach(tidy);

const dayOf = (at: string) =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "Australia/Melbourne" }).format(
    new Date(at),
  );
const fits = (page: import("@playwright/test").Page) =>
  page.evaluate(
    () =>
      document.documentElement.scrollWidth <=
      document.documentElement.clientWidth,
  );

test("a patient books and changes a visit on a phone", async ({ page }) => {
  const token = await register(someone());
  const day = await freeDay(1, test.info().parallelIndex);
  await signedIn(page, token);
  await page.goto("/");
  expect(await fits(page)).toBe(true);
  await page.goto(reviewPath(day[3]));
  await page.getByRole("button", { name: "Confirm appointment" }).tap();
  await expect(page).toHaveURL(/\/visits\/\d+$/);
  await expect(
    page.getByRole("article", { name: "Appointment pass" }),
  ).toContainText("Confirmed");
  expect(await fits(page)).toBe(true);
  await page.getByRole("link", { name: "Change time" }).tap();
  await expect(page.locator(".slot").first()).toBeVisible();
  expect(await fits(page)).toBe(true);
});

test("staff read the agenda and move a visit with taps", async ({ page }) => {
  const [patient, staff] = await Promise.all([
    register(someone("Alex Sample")),
    staffToken(),
  ]);
  const day = await freeDay(1, test.info().parallelIndex);
  const { data: visit } = await book(day[6], patient);
  await signedIn(page, staff, "staff");
  await page.goto(`/admin?date=${dayOf(visit.startAt)}`);
  await page.getByRole("button", { name: "Dr Mei Chen", exact: true }).tap();
  const entry = page.locator(`.agenda [data-visit="${visit.id}"]`);
  await entry.tap();
  const sheet = page.getByRole("dialog");
  await expect(sheet.getByRole("heading", { level: 2 })).toHaveText(
    "Alex Sample",
  );
  await sheet.getByRole("button", { name: "Reschedule" }).tap();
  await sheet.locator(".slot--place").first().tap();
  await expect(sheet.locator(".facts__when")).toHaveCount(2);
  expect(await fits(page)).toBe(true);
  await sheet.getByRole("button", { name: "Save move" }).tap();
  await expect(sheet.locator(".card__told")).toContainText("Moved from");
  await sheet.getByRole("button", { name: "Close these details" }).tap();
  await expect(sheet).toHaveCount(0);
  await expect(entry).toBeFocused();
  expect(
    (await call(`/appointments/${visit.id}`, { token: patient })).data.startAt,
  ).not.toBe(visit.startAt);
});

test("on a phone the place is live, a sideways finger looks around and an upward one scrolls", async ({
  page,
}) => {
  await page.goto("/");
  const room = page.locator(".room");
  await expect(room).toHaveAttribute("data-mode", "live", { timeout: 25_000 });
  const eye = async () =>
    Number((await room.getAttribute("data-eye"))!.split(" ")[0]);
  const look = (await page.locator("[data-look]").boundingBox())!;
  const [x, y] = [look.x + look.width / 2, look.y + look.height / 2];
  const cdp = await page.context().newCDPSession(page);
  const touch = (type: string, points: { x: number; y: number }[]) =>
    cdp.send("Input.dispatchTouchEvent", {
      type: type as "touchStart",
      touchPoints: points,
    });
  const before = await eye();
  await touch("touchStart", [{ x, y }]);
  for (let step = 1; step <= 10; step += 1)
    await touch("touchMove", [{ x: x + step * 12, y: y + step }]);
  await expect
    .poll(async () => Math.abs((await eye()) - before))
    .toBeGreaterThan(0.02);
  expect(await page.evaluate(() => scrollY)).toBe(0);
  await touch("touchEnd", []);
  await touch("touchStart", [{ x, y }]);
  for (let step = 1; step <= 10; step += 1)
    await touch("touchMove", [{ x: x + step, y: y - step * 16 }]);
  await touch("touchEnd", []);
  await expect.poll(() => page.evaluate(() => scrollY)).toBeGreaterThan(60);
});

test("a finger drawn across the glass moves the replay, and stays where it is left", async ({
  page,
}) => {
  await page.goto("/observatory");
  const glass = (await page.locator(".glass").boundingBox())!;
  const playhead = () =>
    page.locator("#playhead").evaluate((node: HTMLInputElement) => +node.value);
  const [x, y] = [glass.x + 60, glass.y + glass.height / 2];
  const cdp = await page.context().newCDPSession(page);
  const touch = (type: string, points: { x: number; y: number }[]) =>
    cdp.send("Input.dispatchTouchEvent", {
      type: type as "touchStart",
      touchPoints: points,
    });
  await touch("touchStart", [{ x, y }]);
  for (let step = 1; step <= 12; step += 1)
    await touch("touchMove", [{ x: x + step * 12, y }]);
  await touch("touchEnd", []);
  await expect.poll(playhead).toBeGreaterThan(1_500);
  const left = await playhead();
  await page.waitForTimeout(400);
  expect(await playhead()).toBe(left);
});

// A phone widens its own window around a page that is too wide, so the page has to be
// measured against the screen it was given.
test("nothing is wider than the narrowest phones", async ({ page }) => {
  await signedIn(page, await staffToken(), "staff");
  for (const width of [320, 360])
    for (const path of [
      "/",
      "/book",
      "/team",
      "/visits",
      "/admin",
      "/admin/people",
      "/admin/clinicians",
      "/admin/activity",
      "/admin/health",
      "/observatory",
      "/observatory?story=edge",
    ]) {
      await page.setViewportSize({ width, height: 640 });
      await page.goto(path);
      await expect(
        page.getByRole("heading", { level: 1 }).first(),
      ).toBeVisible();
      await page.waitForLoadState("networkidle");
      expect
        .soft(
          await page.evaluate(() => document.documentElement.scrollWidth),
          `${path} at ${width}`,
        )
        .toBeLessThanOrEqual(width);
    }
});

test("a finger draws the day through the room, carries the tide's sun, and meets a person before booking them", async ({
  page,
}) => {
  await page.goto("/");
  await expect(page.locator(".room")).toHaveAttribute("data-mode", "live", { timeout: 25_000 });
  const touch = await page.context().newCDPSession(page);
  const drag = async (from: [number, number], to: [number, number]) => {
    const say = (type: string, at?: [number, number]) =>
      touch.send("Input.dispatchTouchEvent", {
        type: type as "touchStart",
        touchPoints: at ? [{ x: at[0], y: at[1] }] : [],
      });
    await say("touchStart", from);
    for (let k = 1; k <= 8; k += 1)
      await say("touchMove", [from[0] + ((to[0] - from[0]) * k) / 8, from[1] + ((to[1] - from[1]) * k) / 8]);
    await say("touchEnd");
  };
  const dial = page.getByRole("slider", { name: "Light in the room" });
  expect((await dial.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  const line = (await page.locator(".dial__rule").boundingBox())!;
  const level = line.y + line.height / 2;
  await drag([line.x + 4, level], [line.x + line.width * 0.95, level]);
  await expect(dial).toHaveAttribute("aria-valuetext", "Moonlight");
  await expect(page.locator(".room")).toHaveAttribute("data-light", "night", { timeout: 15_000 });
  expect(await page.evaluate(() => scrollY)).toBe(0);

  // Its times are only asked for once somebody is on the way to it.
  await page.locator(".tide").evaluate((node) => node.scrollIntoView({ block: "center", behavior: "instant" }));
  await expect(page.locator(".tide[data-ready]")).toBeAttached();
  const ball = page.getByRole("slider", { name: "Day" });
  const began = Number(await ball.getAttribute("aria-valuenow"));
  await page.waitForTimeout(500);
  const sun = (await page.locator(".tide__ball").boundingBox())!;
  const middle: [number, number] = [sun.x + sun.width / 2, sun.y + sun.height / 2];
  await drag(middle, [middle[0] < 195 ? middle[0] + 110 : middle[0] - 110, middle[1]]);
  await expect.poll(async () => Number(await ball.getAttribute("aria-valuenow"))).not.toBe(began);

  // Straight after a quick one, when a browser that took it for a flick would swallow the tap.
  const name = page.locator(".cast__index a").nth(2);
  await name.tap();
  await expect(name).toHaveAttribute("aria-current", "true");
  await expect(page).toHaveURL(/\/$/);
  await name.tap();
  await expect(page).toHaveURL(/\/book\?doctor=/);
});

test("the words under each photograph stay clear of the next one", async ({ page }) => {
  await page.goto("/");
  const gaps = await page.locator(".look figure:has(figcaption)").evaluateAll((all) =>
    all.map((figure) => {
      const box = (query: string) => figure.querySelector(query)!.getBoundingClientRect();
      const words = box("figcaption");
      return {
        above: words.top - box("picture").bottom,
        below: figure.getBoundingClientRect().bottom - words.bottom,
      };
    }),
  );
  expect(gaps).toHaveLength(2);
  for (const { above, below } of gaps) {
    expect(above).toBeGreaterThan(8);
    expect(below).toBeGreaterThanOrEqual(-1);
  }
});
