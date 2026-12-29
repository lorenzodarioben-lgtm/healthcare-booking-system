// The Observatory uses recordings that ship with the page, so nothing here needs a
// booking. Every test also fails if the page asks the booking service for anything.
import { readFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";

const recordings = JSON.parse(
  readFileSync(
    new URL("../../src/observatory/recordings.json", import.meta.url),
    "utf8",
  ),
).stories;
const asked: string[] = [];
test.beforeEach(({ page }) => {
  asked.length = 0;
  page.on(
    "request",
    (request) =>
      new URL(request.url()).pathname.startsWith("/api") &&
      asked.push(`${request.method()} ${request.url()}`),
  );
  page.on("pageerror", (error) => asked.push(`error ${error.message}`));
});
test.afterEach(() => expect(asked).toEqual([]));

const head = (page: Page) => page.getByRole("slider", { name: "Playhead" });
const seek = (page: Page, to: number) =>
  head(page).evaluate((input: HTMLInputElement, value) => {
    input.value = String(value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  }, to);
const at = async (page: Page) => Number(await head(page).inputValue());
const count = (page: Page, name: string) =>
  page.locator(".transport__counts div", { hasText: name }).locator("dd");
const answers = (page: Page) => page.locator(".tag--answer").allTextContents();

test("one slot, two requests: a guess, then the recorded result", async ({
  page,
}) => {
  await page.goto("/observatory");
  await expect(page.locator(".glass")).toHaveAttribute("data-mode", "live", {
    timeout: 20_000,
  });
  await page
    .getByRole("button", { name: "2×" })
    .or(page.getByRole("button", { name: /Change speed/ }))
    .click();
  await page.getByRole("button", { name: "Play" }).click();
  await expect(page.getByText("Who gets 4:30 pm?")).toBeVisible();
  expect(await answers(page)).toEqual([]);
  await expect(count(page, "Visits saved")).toHaveText("0");
  await expect(page.locator("details[open]")).toHaveCount(0);
  await page.getByRole("button", { name: "Either" }).click();
  await expect(page.getByRole("button", { name: "Replay" })).toBeVisible({
    timeout: 15_000,
  });
  await expect(page.getByText("you were right")).toBeVisible();
  const [a, b] = recordings[0].requests;
  expect([a, b].map((request) => request.outcome.status).sort()).toEqual([
    201, 409,
  ]);
  expect((await answers(page)).join("|")).toBe("Booked|Already taken");
  await expect(count(page, "Visits saved")).toHaveText(
    String(recordings[0].activeVisits),
  );
});

test("seeking backwards takes the answer away, and forwards brings the same one back", async ({
  page,
}) => {
  await page.goto("/observatory?story=retry");
  await expect(page.locator(".glass")).toHaveAttribute("data-mode", "live", {
    timeout: 20_000,
  });
  const picture = () =>
    page
      .locator(".glass")
      .evaluate((node) =>
        [...node.querySelectorAll("svg, .tag, .glass__time")]
          .map((item) => item.outerHTML)
          .join(""),
      );
  await seek(page, 11_200);
  await expect(
    page.getByRole("heading", { name: "Still one visit" }),
  ).toBeVisible();
  await page.waitForTimeout(100);
  const end = await picture();
  expect(await answers(page)).toEqual(["Reply lost", "Same visit"]);
  await seek(page, 3_000);
  await expect(
    page.getByRole("heading", { name: "The visit is saved" }),
  ).toBeVisible();
  expect(await answers(page)).toEqual([]);
  await seek(page, 0);
  await expect(count(page, "Visits saved")).toHaveText("0");
  await seek(page, 11_200);
  await expect(
    page.getByRole("heading", { name: "Still one visit" }),
  ).toBeVisible();
  await expect.poll(picture).toBe(end);
});

test("the steps, the keyboard and the pause all control one clock", async ({
  page,
}) => {
  await page.goto("/observatory?story=edge");
  await page.getByRole("button", { name: "Play" }).click();
  await expect.poll(() => at(page)).toBeGreaterThan(400);
  await page.getByRole("button", { name: "Pause" }).click();
  const rested = await at(page);
  await page.waitForTimeout(300);
  expect(await at(page)).toBe(rested);
  await page.getByRole("button", { name: "Start again" }).click();
  expect(await at(page)).toBe(0);
  await head(page).focus();
  await page.keyboard.press("ArrowRight");
  expect(await at(page)).toBe(100);
  await page.keyboard.press("End");
  await expect(
    page.getByRole("heading", { name: "It fits exactly" }),
  ).toBeVisible();
  await page.keyboard.press("PageUp");
  await expect(
    page.getByRole("heading", { name: "Someone asks for 5:00 pm" }),
  ).toBeVisible();
  await page.keyboard.press("Home");
  expect(await at(page)).toBe(0);
});

test("changing story while one plays starts the new one at rest", async ({
  page,
}) => {
  await page.goto("/observatory?story=retry");
  await page.getByRole("button", { name: "Play" }).click();
  await expect.poll(() => at(page)).toBeGreaterThan(500);
  await page.getByRole("button", { name: "Side by side" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toContainText(
    "One ends.",
  );
  await expect(page.getByRole("button", { name: "Play" })).toBeVisible();
  await page.waitForTimeout(400);
  expect(await at(page)).toBe(0);
  await page.reload();
  await expect(page.getByRole("heading", { level: 1 })).toContainText(
    "One ends.",
  );
});

test("the edge can be tried by hand", async ({ page }) => {
  await page.goto("/observatory?story=edge");
  await seek(page, 11_000);
  const own = page.getByLabel(/Try another time/);
  await expect(page.locator(".try output")).toContainText("5:00 pm fits");
  await own.focus();
  await page.keyboard.press("ArrowLeft");
  await expect(page.locator(".try output")).toContainText("4:45 pm overlaps");
  // The words and the counts never say something else than the glass.
  await expect(
    page.getByRole("heading", { name: "4:45 pm doesn’t fit" }),
  ).toBeVisible();
  await expect(
    page.getByText("Both visits would need the same 15 minutes."),
  ).toBeVisible();
  await expect(page.locator(".transport__counts")).toBeHidden();
  await page.keyboard.press("ArrowRight");
  await expect(
    page.getByRole("heading", { name: "5:00 pm fits" }),
  ).toBeVisible();
});

test("the transcript and the evidence say what was recorded", async ({
  page,
}) => {
  await page.goto("/observatory?story=retry");
  await page.locator("summary", { hasText: "Read it step by step" }).click();
  await page.getByRole("button", { name: "The reply is lost" }).click();
  await expect(
    page.getByRole("heading", { name: "The reply is lost" }),
  ).toBeVisible();
  await page.locator("summary", { hasText: "Inspect the recording" }).click();
  const rows = page.locator(".record tbody tr");
  await expect(rows).toHaveCount(recordings[1].requests.length);
  for (const [index, request] of recordings[1].requests.entries()) {
    const took = (request.settledAtMs - request.sentAtMs).toFixed(1);
    await expect(rows.nth(index)).toContainText(`${took} ms`);
    await expect(rows.nth(index)).toContainText(
      request.outcome.kind === "response"
        ? String(request.outcome.status)
        : "No answer arrived",
    );
  }
  await expect(page.getByText("Not recorded")).toBeVisible();
});

test("with less motion every step is there at once", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/observatory");
  await expect(page.getByRole("button", { name: "Play" })).toHaveCount(0);
  const next = page.locator(".transport__play");
  await next.click();
  await expect(
    page.getByRole("heading", { name: "Two people ask" }),
  ).toBeVisible();
  await next.click();
  await page.getByRole("button", { name: "Patient B" }).click();
  await expect(
    page.getByRole("heading", { name: "One visit is saved" }),
  ).toBeVisible();
  expect((await answers(page)).length).toBe(2);
});

test("without the live glass the story is still all there", async ({
  page,
}) => {
  await page.addInitScript(() => {
    const real = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (
      this: HTMLCanvasElement,
      kind: string,
      ...rest: unknown[]
    ) {
      return kind === "webgl2"
        ? null
        : (real as Function).call(this, kind, ...rest);
    } as typeof real;
  });
  await page.goto("/observatory");
  await expect(page.locator(".glass")).toHaveAttribute("data-mode", "still");
  await expect(page.locator(".glass__still img")).toBeVisible();
  await seek(page, 9_600);
  expect((await answers(page)).length).toBe(2);
});

test("a lost graphics context falls back, and leaving the page lets go of the glass", async ({
  page,
}) => {
  await page.addInitScript(() => {
    const made: WebGL2RenderingContext[] = ((window as any).made = []);
    const real = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (
      this: HTMLCanvasElement,
      ...rest: any[]
    ) {
      const context = (real as Function).apply(this, rest);
      if (rest[0] === "webgl2" && context && !made.includes(context))
        made.push(context);
      return context;
    } as typeof real;
  });
  await page.goto("/observatory");
  const glass = page.locator(".glass");
  await expect(glass).toHaveAttribute("data-mode", "live", { timeout: 20_000 });
  await page.evaluate(() =>
    ((window as any).lose = (window as any).made[0].getExtension(
      "WEBGL_lose_context",
    )).loseContext(),
  );
  await expect(glass).toHaveAttribute("data-mode", "still");
  await page.evaluate(() => (window as any).lose.restoreContext());
  await expect(glass).toHaveAttribute("data-mode", "live", { timeout: 20_000 });
  for (let visit = 0; visit < 3; visit += 1) {
    await page
      .getByRole("link", { name: "Staff" })
      .or(page.getByRole("link", { name: "Back to the clinic" }))
      .first()
      .click();
    await expect(glass).toHaveCount(0);
    asked.length = 0; // the front page asks for the team
    await page.goBack();
    await expect(glass).toHaveAttribute("data-mode", "live", {
      timeout: 20_000,
    });
  }
  const left = await page.evaluate(
    () =>
      (window as any).made.filter(
        (context: WebGL2RenderingContext) =>
          !(context.canvas as HTMLCanvasElement).isConnected &&
          !context.isContextLost(),
      ).length,
  );
  expect(left).toBeLessThanOrEqual(1); // the front page keeps its own while it is mounted
  asked.length = 0;
});

test("a first visit to the clinic never fetches the glass", async ({
  page,
}) => {
  const files: string[] = [];
  page.on("request", (request) => files.push(request.url()));
  await page.goto("/");
  await page.waitForLoadState("networkidle");
  await page.waitForTimeout(2_500);
  expect(
    files.filter((url) => /observatory|\/glass|\/Stage/.test(url)),
  ).toEqual([]);
  asked.length = 0;
});
