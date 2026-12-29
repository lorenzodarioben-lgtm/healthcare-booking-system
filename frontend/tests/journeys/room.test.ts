// The clinic as a place: it arrives by itself, answers the visitor, and never stands in the way.
import { expect, test, type Page } from "@playwright/test";
import { signedIn, staffToken } from "./clinic.ts";

const room = (page: Page) => page.locator(".room");
const sun = (page: Page) => page.getByRole("button", { name: /Change the light/ });
const isLive = (page: Page) =>
  expect(room(page)).toHaveAttribute("data-mode", "live", { timeout: 25_000 });
/** Where the last finished frame was seen from, and in which light, as the drawing reports it. */
const eye = async (page: Page) =>
  ((await room(page).getAttribute("data-eye")) ?? "").split(" ").map(Number);
const lit = (page: Page) => room(page).getAttribute("data-light");

/** Files only the place itself needs. */
const PLACE =
  /\/(front|engine|live)[.\w-]*\.js|\/(early|noon|dusk|night)-[\w-]+\.(webp|avif)|\/room-[\w-]+\.bin/;
const LIGHTS = /\/(early|noon|dusk|night)-(room|slabs|sky)[\w-]*\.webp/;
/** Hold the baked light back until told, as a slow connection would. */
async function slow(page: Page) {
  let release = () => {};
  const gate = new Promise<void>((done) => (release = done));
  await page.route(LIGHTS, async (route) => {
    await gate;
    await route.continue().catch(() => {});
  });
  return release;
}
/** How far apart two pictures are, as an average step out of 255, and how varied the first is. */
const compare = (page: Page, one: Buffer, other: Buffer) =>
  page.evaluate(
    async (files) => {
      const [a, b] = await Promise.all(
        files.map(async (file) => {
          const image = new Image();
          image.src = `data:image/png;base64,${file}`;
          await image.decode();
          const sheet = Object.assign(document.createElement("canvas"), {
            width: image.width,
            height: image.height,
          });
          const pen = sheet.getContext("2d")!;
          pen.drawImage(image, 0, 0);
          return pen.getImageData(0, 0, image.width, image.height).data;
        }),
      );
      let apart = 0;
      const seen = new Set<number>();
      for (let k = 0; k < a.length; k += 1) {
        if (k % 4 === 3) continue;
        apart += Math.abs(a[k] - b[k]);
        seen.add(a[k]);
      }
      return { apart: apart / ((a.length * 3) / 4), tones: seen.size };
    },
    [one, other].map((file) => file.toString("base64")),
  );
/** Draw on the page's own thread, where the test can count what is made and let go. */
const inPage = (page: Page) =>
  page.addInitScript(() => {
    delete (HTMLCanvasElement.prototype as any).transferControlToOffscreen;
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

test("the place arrives unasked and moves with the visitor, while the words stand still", async ({
  page,
}) => {
  const wrong: string[] = [];
  page.on("pageerror", (error) => wrong.push(error.message));
  page.on(
    "console",
    (message) => message.type() === "error" && wrong.push(message.text()),
  );
  await page.goto("/");
  await isLive(page);
  await expect(room(page).locator("canvas")).toHaveCount(1);
  const fixed = [page.locator("h1"), page.locator("[data-find]").first()];
  const boxes = () => Promise.all(fixed.map((item) => item.boundingBox()));
  const words = await boxes();
  const stand = async (x: number, reached: (x: number) => boolean) => {
    await page.mouse.move(x, 120, { steps: 8 });
    await expect.poll(async () => reached((await eye(page))[0])).toBe(true);
    await page.waitForTimeout(300);
    return {
      eye: await eye(page),
      seen: await page.screenshot({
        clip: { x: 800, y: 380, width: 480, height: 280 },
      }),
    };
  };
  const left = await stand(8, (x) => x < -0.2);
  const right = await stand(1432, (x) => x > 0.2);
  // A person's head, moved nearly half a metre from side to side. Not a slid photograph.
  expect(right.eye[0] - left.eye[0]).toBeGreaterThan(0.42);
  expect(right.eye[1]).toBe(left.eye[1]);
  const { apart, tones } = await compare(page, left.seen, right.seen);
  expect(apart).toBeGreaterThan(8);
  expect(tones).toBeGreaterThan(100);
  expect(await boxes()).toEqual(words);
  expect(await lit(page)).toBe("early");
  // Looking away lets go of it.
  await page.evaluate(() => dispatchEvent(new Event("blur")));
  await expect.poll(async () => Math.abs((await eye(page))[0])).toBeLessThan(0.06);
  expect(wrong).toEqual([]);
});

test("the room is made of its own shapes, with every held picture refused", async ({
  page,
}) => {
  await page.route(/\/(early|noon|dusk|night)-(wide|tall)[\w-]*\./, (route) =>
    route.abort(),
  );
  await page.goto("/");
  await isLive(page);
  expect(
    await room(page)
      .locator("img")
      .evaluate((node: HTMLImageElement) => node.naturalWidth),
  ).toBe(0);
  await page.waitForTimeout(800);
  const seen = await page.screenshot({
    clip: { x: 760, y: 200, width: 600, height: 600 },
  });
  expect((await compare(page, seen, seen)).tones).toBeGreaterThan(180);
});

test("the held picture stands exactly where the room will, so nothing jumps", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  for (const [width, height] of [
    [1440, 900],
    [390, 844],
  ]) {
    await page.setViewportSize({ width, height });
    const release = await slow(page);
    await page.goto("/");
    const clip =
      width > height
        ? { x: 700, y: 60, width: 700, height: 760 }
        : { x: 0, y: 220, width, height: 300 };
    await page
      .locator(".room__still")
      .evaluate((node: HTMLImageElement) => node.decode());
    await page.waitForTimeout(300);
    const held = await page.screenshot({ clip });
    release();
    await isLive(page);
    await expect(room(page)).toHaveAttribute("data-fine", "", { timeout: 20_000 });
    await page.waitForTimeout(600);
    const { apart } = await compare(page, held, await page.screenshot({ clip }));
    // Only the water and the leaves may differ. A few pixels' slip would be over twenty.
    expect(apart, `${width} by ${height}`).toBeLessThan(7);
    await page.unrouteAll({ behavior: "ignoreErrors" });
  }
});

test("the full stop lets in another light by hand, key or touch, and never picks a time", async ({
  page,
}) => {
  const release = await slow(page);
  await page.goto("/");
  // One thing here slides, and it is the light. Nothing on the wall slides through times.
  await expect(page.locator(".stage, .hero").getByRole("slider")).toHaveAccessibleName("Light in the room");
  await expect(page.locator(".rail, .lens, [data-minutes]")).toHaveCount(0);
  const find = page.locator("[data-find]").first();
  await expect(find).toHaveAttribute("href", "/book");
  const next = page.locator(".hero__next");
  await expect(next).toContainText("take the next one");
  const offered = await next.getAttribute("href");
  // Changed before the room is ready, it is still changed when the room arrives.
  await expect(sun(page)).toHaveAccessibleName(/Now first light, next midday/);
  await sun(page).click();
  await expect(sun(page)).toHaveAccessibleName(/Now midday, next evening/);
  await sun(page).press("ArrowRight");
  await expect(sun(page)).toHaveAccessibleName(/Now evening/);
  await expect(page.locator(".hero")).toHaveAttribute("data-pale", "true");
  release();
  await isLive(page);
  await expect.poll(() => lit(page)).toBe("dusk");
  await expect(sun(page)).toBeFocused();
  await sun(page).press("ArrowLeft");
  await expect.poll(() => lit(page)).toBe("noon");
  await expect(find).toHaveAttribute("href", "/book");
  expect(await next.getAttribute("href")).toBe(offered);
  // Scrolling is only scrolling.
  await page.mouse.wheel(0, 1_200);
  await page.waitForTimeout(500);
  await page.evaluate(() => scrollTo(0, 0));
  expect(await lit(page)).toBe("noon");
});

const dial = (page: Page) => page.getByRole("slider", { name: "Light in the room" });
const between = async (page: Page) => Number(await room(page).getAttribute("data-at"));

test("the day is drawn through the room by hand, rests between lights while held, and settles when let go", async ({
  page,
}) => {
  await page.goto("/");
  await isLive(page);
  const box = (await page.locator(".dial__rule").boundingBox())!;
  const at = (share: number) => [box.x + box.width * share, box.y + box.height / 2] as const;
  await page.mouse.move(...at(0));
  await page.mouse.down();
  await page.mouse.move(...at(0.5), { steps: 8 });
  await expect.poll(() => between(page), { timeout: 15_000 }).toBeGreaterThan(1.4);
  expect(await between(page)).toBeLessThan(1.6);
  // It is held there, in both lights at once, for as long as the hand is.
  await page.waitForTimeout(700);
  expect(await between(page)).toBeCloseTo(1.5, 1);
  await page.mouse.move(...at(0.95), { steps: 8 });
  await expect(page.locator(".hero")).toHaveAttribute("data-pale", "true");
  await page.mouse.up();
  await expect.poll(() => between(page)).toBe(3);
  await expect(dial(page)).toHaveAttribute("aria-valuetext", "Moonlight");
  await expect(sun(page)).toHaveAccessibleName(/Now moonlight/);
  // The sun in the headline and the one on the rule are the same sun.
  await sun(page).click();
  await expect(dial(page)).toHaveAttribute("aria-valuetext", "First light");
  await expect.poll(() => between(page)).toBe(0);
  await dial(page).press("End");
  await expect.poll(() => between(page)).toBe(3);
  await dial(page).press("ArrowLeft");
  await expect.poll(() => between(page)).toBe(2);
  // Changing its mind on the way, and leaving for the booking mid-way, are both fine.
  await dial(page).press("Home");
  await dial(page).press("End");
  await page.locator("[data-find]").first().click();
  await expect(page).toHaveURL(/\/book/);
  await expect(page.locator(".slot").first()).toBeVisible();
  await expect(page.locator("[data-find]")).toHaveCount(0);
});

test("things in the room answer when they are pointed at or pressed", async ({
  page,
}) => {
  await page.goto("/");
  await isLive(page);
  const wall = page.locator("#hero-say");
  await expect(wall).toContainText("An independent clinic");
  await page.getByRole("button", { name: "The table" }).focus();
  await page.keyboard.press("Enter");
  await expect(wall).toContainText("No clipboard");
  await page.keyboard.press("Escape");
  await expect(wall).toContainText("An independent clinic");
  await page.getByRole("button", { name: "The chair" }).hover();
  await expect(wall).toContainText("Take the chair");
  await page.mouse.move(300, 40);
  await page.getByRole("button", { name: "The bay" }).focus();
  await page.keyboard.press("Enter");
  // Only what the service said is ever offered here.
  await expect(wall).toContainText(/The next opening is .+, with Dr /);
});

test("circling quickly over everything leaves the words alone until the hand rests", async ({
  page,
}) => {
  await page.goto("/");
  await isLive(page);
  const at = await Promise.all(
    ["The chair", "The table", "The branches"].map(async (name) => {
      const box = (await page.getByRole("button", { name }).boundingBox())!;
      return [box.x + box.width / 2, box.y + box.height / 2] as const;
    }),
  );
  await page.evaluate(
    ([chair, table, branch]) => {
      // Real pointer speed: another thing every sixtieth of a second, whatever this machine is doing.
      const words = document.querySelector("#hero-say > div")!;
      const seen = ((window as any).seen = [] as string[]);
      new MutationObserver(() => seen.push(words.textContent!)).observe(words, {
        childList: true,
        characterData: true,
        subtree: true,
      });
      const things = [chair, table, branch].map(([x, y]) => document.elementFromPoint(x, y)!);
      const say = (node: Element, type: string) =>
        node.dispatchEvent(new PointerEvent(type, { pointerType: "mouse", bubbles: false }));
      for (let lap = 0; lap < 60; lap += 1) {
        const node = things[lap % 3];
        say(node, "pointerenter");
        say(node, "pointerleave");
      }
    },
    at,
  );
  await page.waitForTimeout(700);
  expect(await page.evaluate(() => (window as any).seen)).toEqual([]);
  await page.mouse.move(...at[1], { steps: 3 });
  await expect(page.locator("#hero-say")).toContainText("No clipboard");
  await expect(page.locator("#hero-say > div")).toHaveCSS("opacity", "1");
});

test("the photographs further down can be looked into, and are let go of behind you", async ({
  page,
}) => {
  const wrong: string[] = [];
  page.on("pageerror", (error) => wrong.push(error.message));
  await page.goto("/");
  for (const place of [".look__wide", ".look__desk", ".look__book", ".last__room:not(.last__room--tall)"]) {
    const photo = page.locator(`${place} .photo`);
    await photo.evaluate((node) => node.scrollIntoView({ block: "center", behavior: "instant" }));
    await expect(photo, place).toHaveAttribute("data-live", "", { timeout: 15_000 });
    const box = (await photo.boundingBox())!;
    const y = Math.max(40, Math.min(box.y + box.height / 2, 680));
    const looks: Buffer[] = [];
    for (const [x, eye] of [
      [box.x + 8, /^-/],
      [box.x + box.width - 8, /^[^-]/],
    ] as const) {
      await page.mouse.move(x, y, { steps: 6 });
      await expect(photo, place).toHaveAttribute("data-eye", eye);
      looks.push(await photo.screenshot());
    }
    expect(looks[0].equals(looks[1]), place).toBe(false);
  }
  await page.evaluate(() => scrollTo({ top: 0, behavior: "instant" }));
  await expect(page.locator(".photo[data-live]")).toHaveCount(0);
  await expect(page.locator(".photo canvas")).toHaveCount(0);
  expect(wrong).toEqual([]);
});

test("a photograph answers even when a busy page is told late that it is in sight", async ({ page }) => {
  // A page that was busy hears "out of sight" and "in sight" together, oldest first.
  await page.addInitScript(() => {
    const Real = IntersectionObserver;
    (window as any).IntersectionObserver = class extends Real {
      constructor(call: IntersectionObserverCallback, options?: IntersectionObserverInit) {
        super((entries, self) => {
          const last = entries.at(-1)!;
          const stale = Object.create(last, { isIntersecting: { value: !last.isIntersecting } });
          call([stale, ...entries], self);
        }, options);
      }
    };
  });
  await page.goto("/");
  for (const place of [".look__desk", ".look__book"]) {
    const photo = page.locator(`${place} .photo`);
    await photo.evaluate((node) => node.scrollIntoView({ block: "center", behavior: "instant" }));
    await expect(photo, place).toHaveAttribute("data-live", "", { timeout: 15_000 });
    const box = (await photo.boundingBox())!;
    const y = Math.max(40, Math.min(box.y + box.height / 2, 860));
    await page.mouse.move(box.x + 8, y, { steps: 6 });
    await page.waitForTimeout(1_500);
    const left = await photo.screenshot();
    await page.mouse.move(box.x + box.width - 8, y, { steps: 6 });
    await page.waitForTimeout(1_500);
    expect((await compare(page, left, await photo.screenshot())).apart, place).toBeGreaterThan(3);
  }
});

test("with less motion the photographs stay photographs", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");
  const photo = page.locator(".look__wide .photo");
  await photo.evaluate((node) => node.scrollIntoView({ block: "center", behavior: "instant" }));
  await expect
    .poll(() => photo.locator("img").evaluate((node: HTMLImageElement) => node.naturalWidth))
    .toBeGreaterThan(1000);
  await page.waitForTimeout(800);
  await expect(page.locator(".photo canvas")).toHaveCount(0);
});

test("booking does not wait for the place, and going back finds one room in the same light", async ({
  page,
}) => {
  const release = await slow(page);
  await page.goto("/");
  await sun(page).click();
  await page.locator("[data-find]").first().dblclick();
  await expect(page).toHaveURL(/\/book/);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(/time/i);
  await expect(page.getByRole("heading", { level: 1 })).toHaveCount(1);
  release();
  await page.waitForTimeout(2_500);
  await expect(page).toHaveURL(/\/book/);
  await expect(page.locator("canvas")).toHaveCount(1);
  for (let turn = 0; turn < 3; turn += 1) {
    await page.goBack();
    await page.waitForTimeout(turn * 160);
    await page.goForward();
    await page.waitForTimeout(120);
  }
  await page.goBack();
  await expect(sun(page)).toHaveAccessibleName(/Now midday/);
  await isLive(page);
  await expect(page.locator("canvas")).toHaveCount(1);
  await expect(page.getByRole("heading", { level: 1 })).toHaveCount(1);
  await expect.poll(() => lit(page)).toBe("noon");
});

test("with less motion the light changes and the eye does not", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");
  await isLive(page);
  await expect.poll(async () => (await eye(page)).length).toBe(3);
  const before = await eye(page);
  await page.mouse.move(40, 300, { steps: 5 });
  await page.mouse.move(1_400, 500, { steps: 5 });
  await page.waitForTimeout(800);
  expect(await eye(page)).toEqual(before);
  await sun(page).click();
  await expect.poll(() => lit(page)).toBe("noon");
  expect(await eye(page)).toEqual(before);
  // Without a glide, the sun is simply where it was put.
  await dial(page).press("End");
  await expect.poll(() => lit(page)).toBe("night");
  expect(await eye(page)).toEqual(before);
});

for (const [name, prepare] of [
  [
    "without WebGL",
    (page: Page) =>
      page.addInitScript(() => {
        delete (HTMLCanvasElement.prototype as any).transferControlToOffscreen;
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
      }),
  ],
  [
    "when its light never arrives",
    (page: Page) => page.route(LIGHTS, (route) => route.abort()),
  ],
  [
    "when its code never arrives",
    (page: Page) =>
      page.route(/\/engine[\w.-]+\.js/, (route) => route.abort()),
  ],
  [
    "when the visitor is saving data",
    (page: Page) =>
      page.addInitScript(() =>
        Object.defineProperty(navigator, "connection", {
          value: { saveData: true },
        }),
      ),
  ],
] as const)
  test(`${name}, pictures of the place carry the visitor to a booking`, async ({
    page,
  }) => {
    await prepare(page);
    await page.goto("/");
    await expect(room(page)).toHaveAttribute("data-gone", /./, {
      timeout: 15_000,
    });
    await expect(room(page)).toHaveAttribute("data-mode", "still");
    await sun(page).press("ArrowLeft");
    await expect(sun(page)).toHaveAccessibleName(/Now moonlight/);
    const picture = room(page).locator('img[src*="night"]');
    await expect
      .poll(() =>
        picture.evaluate((node: HTMLImageElement) => node.naturalWidth),
      )
      .toBeGreaterThan(1000);
    await page.locator("[data-find]").first().click();
    await expect(page).toHaveURL(/\/book/);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(/time/i);
    await expect(page.locator(".slot").first()).toBeVisible();
  });

test("a lost place becomes pictures until the graphics come back, and is let go of after a visit elsewhere", async ({
  page,
}) => {
  await inPage(page);
  await page.goto("/");
  await isLive(page);
  await page.evaluate(() =>
    ((window as any).lose = (window as any).made
      .at(-1)
      .getExtension("WEBGL_lose_context")).loseContext(),
  );
  await expect(room(page)).toHaveAttribute("data-mode", "still");
  await expect(room(page)).toHaveAttribute("data-gone", "lost");
  await sun(page).click();
  await expect(sun(page)).toHaveAccessibleName(/Now midday/);
  await page.evaluate(() => (window as any).lose.restoreContext());
  await isLive(page);
  await expect.poll(() => lit(page)).toBe("noon");

  await page.reload();
  await isLive(page);
  for (let visit = 0; visit < 3; visit += 1) {
    await page.locator('a[href="/team"]').first().click();
    await expect(room(page)).toHaveCount(0);
    await page.goBack();
    await isLive(page);
  }
  const kept = await page.evaluate(
    () =>
      (window as any).made.filter(
        (context: WebGL2RenderingContext) => !context.isContextLost(),
      ).length,
  );
  expect(kept).toBe(1);
  await expect(page.locator("canvas")).toHaveCount(1);
});

test("the desk and the Observatory never fetch the clinic", async ({
  page,
}) => {
  await signedIn(page, await staffToken(), "staff");
  const files: string[] = [];
  page.on("request", (request) => files.push(request.url()));
  for (const path of ["/admin", "/admin/people", "/observatory"]) {
    await page.goto(path);
    await expect(page.getByRole("heading", { level: 1 }).first()).toBeVisible();
    await page.waitForTimeout(2_000);
  }
  expect(files.length).toBeGreaterThan(10);
  expect(files.filter((url) => PLACE.test(url))).toEqual([]);
  // The same check does find them where they belong.
  await page.goto("/");
  await isLive(page);
  expect(files.filter((url) => PLACE.test(url)).length).toBeGreaterThan(5);
});

test("no light and no section ever widens the page", async ({ page }) => {
  await page.goto("/");
  for (const width of [1440, 1024, 768, 390]) {
    await page.setViewportSize({ width, height: 844 });
    for (let turn = 0; turn < 4; turn += 1) {
      await sun(page).click();
      expect(
        await page.evaluate(
          () =>
            document.documentElement.scrollWidth -
            document.documentElement.clientWidth,
        ),
        String(width),
      ).toBe(0);
    }
  }
});

test("both lines, the sun and the way to book are whole on every screen", async ({
  page,
}) => {
  for (const [width, height] of [
    [844, 390], [720, 450], [640, 360], [1024, 768], [768, 1024], [1024, 1366],
    [430, 932], [390, 844], [360, 740], [320, 640],
  ]) {
    const name = `${width} by ${height}`;
    await page.setViewportSize({ width, height });
    await page.goto("/");
    const [mark, title, dot, find, arc] = (await Promise.all(
      [
        page.locator(".hero__top .wordmark"),
        page.locator("h1"),
        sun(page),
        page.locator("[data-find]").first(),
        dial(page),
      ].map((item) => item.boundingBox()),
    )) as { x: number; y: number; width: number; height: number }[];
    expect(title.y, `${name}, headline under the mark`).toBeGreaterThan(
      mark.y + mark.height * 0.6,
    );
    expect(find.y, `${name}, button under the headline`).toBeGreaterThan(
      title.y + title.height * 0.8,
    );
    for (const [what, box] of Object.entries({ title, dot, find, arc })) {
      expect(box.x, `${name}, ${what}`).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width, `${name}, ${what}`).toBeLessThanOrEqual(width);
      expect(box.y + box.height, `${name}, ${what}`).toBeLessThanOrEqual(height);
    }
    expect(find.height, name).toBeGreaterThanOrEqual(44);
    // The day runs from one side of the screen to the other, and never over the button.
    expect(arc.width, name).toBeGreaterThan(width * 0.95);
    expect(arc.height, name).toBeGreaterThanOrEqual(44);
    expect(find.y >= arc.y + arc.height - 1 || find.y + find.height <= arc.y + 1, `${name}, button and arc`).toBe(true);
    // The sun is small in the smallest headline, but the place to press never is.
    const reached = await sun(page).evaluate((node) => {
      const box = node.getBoundingClientRect();
      const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
      return [[-20, 0], [20, 0], [0, -20], [0, 20]].map(([dx, dy]) =>
        node.contains(document.elementFromPoint(x + dx, y + dy)),
      );
    });
    expect(reached, name).toEqual([true, true, true, true]);
  }
});

test("the booking always has its room, however the code happens to arrive", async ({ context }) => {
  // The fault this guards against came and went with the timing, so it is asked many times.
  for (const wait of [0, 0, 0, 0, 40, 40, 90, 90]) {
    const page = await context.newPage();
    await page.route(/\/assets\/front-[^/]*\.js$/, async (route) => {
      await new Promise((done) => setTimeout(done, wait));
      await route.continue();
    });
    await page.goto("/book");
    await expect(page.locator(".room")).toBeAttached();
    await expect(page.getByRole("heading", { name: "Choose a time" })).toBeVisible();
    await page.close();
  }
});
