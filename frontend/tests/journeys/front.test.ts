// The front page below the room: the tide, the team and the pass that acts out a visit.
import { expect, test, type Page } from "@playwright/test";

const ball = (page: Page) => page.getByRole("slider", { name: "Day" });
const see = (page: Page) => page.locator(".tide__say .act");
/** Where the ball is along the water, from 0 to 1. */
const along = (page: Page) =>
  page.evaluate(() => {
    const [sea, sun] = [".tide__sea", ".tide__ball"].map((name) =>
      document.querySelector(name)!.getBoundingClientRect(),
    );
    return (sun.left + sun.width / 2 - sea.left) / sea.width;
  });
const still = async (page: Page) => {
  let last = -1;
  await expect
    .poll(async () => {
      const [before, now] = [last, (last = await along(page))];
      return Math.abs(before - now) < 0.0005;
    }, { intervals: [120] })
    .toBe(true);
};
async function tide(page: Page) {
  await page.goto("/");
  // Its times are only asked for once somebody is on the way to it.
  await page.locator(".tide").evaluate((node) => node.scrollIntoView({ block: "center", behavior: "instant" }));
  await expect(page.locator(".tide[data-ready]")).toBeAttached();
  await still(page);
  const box = (await page.locator(".tide__sea").boundingBox())!;
  const open = await page.locator(".tide li").evaluateAll((rows) =>
    rows.flatMap((row, k) => (row.querySelector("a") ? [k] : [])),
  );
  expect(open.length).toBeGreaterThan(3);
  return { box, open, x: (k: number) => box.x + ((k + 0.5) / 14) * box.width };
}

test("the sun on the tide is carried to a day, and the button below goes there", async ({ page }) => {
  const { box, open, x } = await tide(page);
  const [from, to] = [Number(await ball(page).getAttribute("aria-valuenow")) - 1, open[0] === 0 ? open[1] : open[0]];
  const grip = (await page.locator(".tide__ball").boundingBox())!;
  await page.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2);
  await page.mouse.down();
  await page.mouse.move((x(from) + x(to)) / 2, box.y + 40, { steps: 8 });
  // A hand that strays off the water still has hold of it.
  await page.mouse.move(x(to) + 3, box.y - 60, { steps: 8 });
  await expect(ball(page)).toHaveAttribute("aria-valuenow", String(to + 1));
  await page.mouse.up();
  await still(page);
  expect(await along(page)).toBeCloseTo((to + 0.5) / 14, 2);
  const link = page.locator(".tide li").nth(to).locator("a");
  await expect(see(page)).toHaveAttribute("href", (await link.getAttribute("href"))!);
  await ball(page).press("End");
  await expect(ball(page)).toHaveAttribute("aria-valuenow", String(open.at(-1)! + 1));
  await ball(page).press("Home");
  await expect(ball(page)).toHaveAttribute("aria-valuenow", String(open[0] + 1));
  await see(page).click();
  await expect(page).toHaveURL(/\/book\?date=\d{4}-\d\d-\d\d/);
});

test("the sun sets off as soon as the pointer moves anywhere over the tide, and keeps the day it is left on", async ({
  page,
}) => {
  const { box, open, x } = await tide(page);
  const began = Number(await ball(page).getAttribute("aria-valuenow")) - 1;
  const other = open.reduce((far, k) => (Math.abs(k - began) > Math.abs(far - began) ? k : far), began);
  await page.evaluate(() => {
    const sun = document.querySelector<HTMLElement>(".tide__float")!;
    const seen = ((window as any).seen = { off: 0, there: 0 });
    document.querySelector(".tide__sea")!.addEventListener(
      "pointermove",
      () => {
        const since = performance.now();
        const [from, at] = [sun.style.transform, () => sun.getBoundingClientRect().left];
        let last = at();
        const look = () => {
          const now = performance.now() - since;
          if (!seen.off && sun.style.transform !== from) seen.off = now;
          const here = at();
          if (seen.off && Math.abs(here - last) < 0.4 && now > 60) return void (seen.there = now);
          last = here;
          requestAnimationFrame(look);
        };
        look();
      },
      { once: true, capture: true },
    );
  });
  await page.mouse.move(x(other), box.y + 12);
  await expect(ball(page)).toHaveAttribute("aria-valuenow", String(other + 1));
  await expect.poll(() => page.evaluate(() => (window as any).seen.there)).toBeGreaterThan(0);
  const { off, there } = await page.evaluate(() => (window as any).seen);
  expect(off, "sets off").toBeLessThan(100);
  expect(there, "arrives").toBeLessThan(900);
  await page.mouse.move(x(other), box.y - 200);
  await still(page);
  expect(await along(page)).toBeCloseTo((other + 0.5) / 14, 2);
  await expect(ball(page)).toHaveAttribute("aria-valuenow", String(other + 1));
});

test("whoever is under the pointer comes forward at once, and a name leads to their times", async ({ page }) => {
  await page.goto("/");
  const names = page.locator(".cast__index a");
  await expect(names).toHaveCount(6);
  await page.locator("#team").evaluate((node) => node.scrollIntoView({ block: "start", behavior: "instant" }));
  const rows = await names.evaluateAll((all) =>
    all.map((node) => {
      const { left, top, width, height } = node.getBoundingClientRect();
      return { x: left + width * 0.6, y: top + height / 2 };
    }),
  );
  await page.evaluate(() => {
    const waits: number[] = ((window as any).waits = []);
    let since = 0;
    document.querySelector(".cast")!.addEventListener("pointermove", () => (since = performance.now()), true);
    new MutationObserver(() => waits.push(performance.now() - since)).observe(
      document.querySelector(".cast__index")!,
      { subtree: true, attributeFilter: ["aria-current"] },
    );
  });
  for (const k of [3, 1, 5, 2, 4]) {
    await page.mouse.move(rows[k].x, rows[k].y);
    await expect(names.nth(k)).toHaveAttribute("aria-current", "true");
    await expect(page.locator(".cast__index [aria-current]")).toHaveCount(1);
  }
  const waits: number[] = await page.evaluate(() => (window as any).waits);
  expect(waits.length).toBeGreaterThanOrEqual(5);
  expect(Math.max(...waits)).toBeLessThan(100);
  const who = await names.nth(4).locator("span").first().innerText();
  await expect(page.locator("#cast-person")).toHaveAccessibleName(new RegExp(who));
  await names.nth(4).focus();
  await page.keyboard.press("ArrowDown");
  await expect(names.nth(5)).toBeFocused();
  await expect(names.nth(5)).toHaveAttribute("aria-current", "true");
  const href = (await names.nth(5).getAttribute("href"))!;
  await names.nth(5).click();
  await expect(page).toHaveURL(new RegExp(href.replace(/[?]/g, "\\$&")));
});

test("the example pass is large, and stays on its wall when it opens", async ({ page }) => {
  await page.goto("/");
  const wall = page.locator(".plan__pass");
  await page.locator("#plan").evaluate((node) => node.scrollIntoView({ block: "start", behavior: "instant" }));
  const front = (await page.locator(".plan__pass .pass__front").boundingBox())!;
  const room = (await wall.boundingBox())!;
  expect(front.height).toBeGreaterThan(480);
  expect(front.height).toBeLessThan(room.height * 0.8);
  await page.getByRole("button", { name: /^Keep/ }).click();
  await expect(wall.getByRole("button", { name: "Close the window" })).toBeVisible();
  await page.waitForTimeout(1_600);
  for (const part of [".pass__leaf", ".pass__inside"]) {
    const at = await wall.locator(part).first().boundingBox();
    if (!at) continue;
    expect(at.x, part).toBeGreaterThanOrEqual(room.x);
    expect(at.x + at.width, part).toBeLessThanOrEqual(room.x + room.width);
  }
});
