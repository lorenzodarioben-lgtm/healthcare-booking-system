import { expect, test, type Page } from "@playwright/test";
import {
  book,
  call,
  freeDay,
  isWrite,
  loseAnswer,
  mine,
  register,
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
const say = (at: string) =>
  new Intl.DateTimeFormat("en-AU", {
    timeZone: "Australia/Melbourne",
    hour: "numeric",
    minute: "2-digit",
  })
    .format(new Date(at))
    .replace(/\s/g, " ");
const block = (page: Page, id: number) =>
  page.locator(`.paper [data-visit="${id}"]`);
const minutes = 60_000;

async function setting(page: Page, name = "Alex Sample", at = 6) {
  const [patient, staff] = await Promise.all([
    register(someone(name)),
    staffToken(),
  ]);
  const day = await freeDay(1, test.info().parallelIndex);
  // A place from which an hour, an hour and a half and two hours later are all free.
  const free = new Set(day.map((slot) => Date.parse(slot.startAt)));
  const slot = [...day.slice(at), ...day.slice(0, at)].find((item) =>
    [60, 90, 120].every((later) =>
      free.has(Date.parse(item.startAt) + later * minutes),
    ),
  )!;
  const { data: visit } = await book(slot, patient);
  await signedIn(page, staff, "staff");
  const open = async () => {
    await page.goto(`/admin?view=times&date=${dayOf(visit.startAt)}&visit=${visit.id}`);
    await expect(block(page, visit.id)).toHaveAttribute("aria-pressed", "true");
  };
  return { patient, staff, day, visit, open };
}
const record = async (id: number, token: string) =>
  (await call(`/appointments/${id}`, { token })).data;

test("one booking, two people: staff drag it, the patient sees it, the old time is free", async ({
  page,
  browser,
}) => {
  const { patient, day, visit, open } = await setting(page);
  await open();
  const writes: string[] = [];
  page.on(
    "request",
    (request) => isWrite(request.method()) && writes.push(request.method()),
  );
  const from = (await block(page, visit.id).boundingBox())!;
  await page.mouse.move(from.x + 40, from.y + 12);
  await page.mouse.down();
  await page.mouse.move(from.x + 44, from.y + 40, { steps: 4 });
  await expect(page.locator(".run").first()).toBeVisible();
  // One hour is 96 pixels of paper. An hour and a half later.
  await page.mouse.move(from.x + 40, from.y + 12 + 144, { steps: 12 });
  await expect(page.locator(".proposed")).toBeVisible();
  await page.mouse.up();
  await expect(page.locator(".proposed")).toContainText("Proposed");
  // Both are on the paper, and nothing has been saved.
  await expect(block(page, visit.id)).toBeVisible();
  expect(writes).toEqual([]);
  const proposed = await page.locator(".facts--proposed b").innerText();
  await page.getByRole("button", { name: "Save move" }).click();
  await expect(page.locator(".card__told")).toContainText(
    `Moved from ${say(visit.startAt)}`,
  );
  await expect(page.locator(".proposed")).toHaveCount(0);
  expect(writes).toEqual(["PUT"]);

  const now = await record(visit.id, patient);
  expect(now.startAt).not.toBe(visit.startAt);
  const other = await browser.newContext();
  const theirs = await other.newPage();
  await signedIn(theirs, patient);
  await theirs.goto(`/visits/${visit.id}`);
  await expect(
    theirs.getByRole("article", { name: "Appointment pass" }),
  ).toContainText(proposed);
  await other.close();
  // The interval it left can be booked again.
  await book(day[6], await register(someone()));
});

test("a refused drop, Escape, a lost pointer and a lost window never move anything", async ({
  page,
}) => {
  const { patient, visit, open } = await setting(page);
  await open();
  let writes = 0;
  page.on("request", (request) => isWrite(request.method()) && (writes += 1));
  const from = (await block(page, visit.id).boundingBox())!;
  const lift = async () => {
    await page.mouse.move(from.x + 40, from.y + 12);
    await page.mouse.down();
    await page.mouse.move(from.x + 40, from.y - 90, { steps: 6 });
    await expect(page.locator(".ghost")).toBeVisible();
  };
  await lift();
  await page.keyboard.press("Escape");
  await expect(page.locator(".ghost")).toHaveCount(0);
  await expect(page.locator(".run")).toHaveCount(0);
  await page.mouse.up();
  for (const sign of ["blur", "pointercancel"]) {
    await lift();
    await page.evaluate(
      (name) =>
        dispatchEvent(
          name === "blur"
            ? new Event("blur")
            : new PointerEvent("pointercancel", { pointerId: 1 }),
        ),
      sign,
    );
    await expect(page.locator(".ghost")).toHaveCount(0);
    await page.mouse.up();
    await expect(page.locator(".proposed")).toHaveCount(0);
  }
  // Let go over somebody who cannot take this kind of visit.
  const gutter = (await page.locator(".gutter").boundingBox())!;
  await lift();
  await expect(page.locator(".run").first()).toBeVisible();
  await page.mouse.move(gutter.x + 10, from.y, { steps: 5 });
  await page.mouse.up();
  await expect(page.locator(".proposed")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(block(page, visit.id)).toHaveAttribute("aria-pressed", "true");
  expect(writes).toBe(0);
  expect((await record(visit.id, patient)).startAt).toBe(visit.startAt);
});

test("a move by keyboard alone, to another time and then saved", async ({
  page,
}) => {
  const { patient, visit, open } = await setting(page);
  await open();
  await block(page, visit.id).focus();
  await page.keyboard.press("m");
  await expect(page.locator(".run").first()).toBeVisible();
  await page.keyboard.press("ArrowDown");
  await expect(page.locator(".proposed")).toBeVisible();
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("button", { name: "Save move" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.locator(".card__told")).toContainText("Moved from");
  await expect(page.locator("[data-details]")).toBeFocused();
  expect(
    Date.parse((await record(visit.id, patient)).startAt) -
      Date.parse(visit.startAt),
  ).toBeGreaterThanOrEqual(15 * minutes);
});

test("someone else gets there first, or changes the record first", async ({
  page,
}) => {
  const { patient, day, visit, open } = await setting(page);
  await open();
  await page.getByRole("button", { name: "Reschedule" }).click();
  const place = page.getByRole("button", {
    name: new RegExp(`^Propose ${say(day[12].startAt)}, Dr Mei Chen`),
  });
  await place.click();
  await book(day[12], await register(someone("Jordan Rival")));
  await page.getByRole("button", { name: "Save move" }).click();
  await expect(page.getByRole("alert")).toContainText(
    `${say(day[12].startAt)} has just been taken.`,
  );
  await expect(page.getByRole("alert")).toContainText("hasn’t moved");
  await expect(page.locator(".proposed")).toHaveCount(0);
  expect((await record(visit.id, patient)).startAt).toBe(visit.startAt);

  await page
    .getByRole("button", {
      name: new RegExp(`^Propose ${say(day[8].startAt)}, Dr Mei Chen`),
    })
    .click();
  // Meanwhile the patient moves it themself.
  const version = (await record(visit.id, patient)).version;
  const moved = await call(`/appointments/${visit.id}`, {
    method: "PUT",
    token: patient,
    body: {
      version,
      doctorId: 1,
      startAt: day[0].startAt,
      endAt: day[0].endAt,
    },
  });
  expect(moved.status, JSON.stringify(moved.data)).toBe(200);
  await page.getByRole("button", { name: "Save move" }).click();
  await expect(page.getByRole("alert")).toContainText(
    "Someone else changed this visit first.",
  );
  await expect(page.getByRole("alert")).toContainText(
    "Your move wasn’t saved.",
  );
  expect((await record(visit.id, patient)).startAt).toBe(day[0].startAt);
  await page.getByRole("button", { name: "Move the current visit" }).click();
  await expect(page.locator(".facts__when").first()).toContainText(
    say(day[0].startAt).split(" ")[0],
  );
});

test("a new visit for a patient, with an answer that gets lost on the way", async ({
  page,
}) => {
  const { staff, day } = await setting(page, "Existing Person");
  const person = someone(
    `Quinn Fable ${Math.random().toString(36).slice(2, 7)}`,
  );
  const patient = await register(person);
  const searches: string[] = [];
  page.on(
    "request",
    (request) =>
      request.url().includes("/api/patients?") && searches.push(request.url()),
  );
  let sent = 0;
  await page.route("**/api/appointments", (route) =>
    route.request().method() === "POST" && ++sent === 1
      ? loseAnswer(route)
      : route.continue(),
  );
  await page.goto(`/admin?view=times&date=${dayOf(day[0].startAt)}&new=1`);
  await page
    .getByLabel("Patient", { exact: true })
    .pressSequentially(person.fullName, { delay: 25 });
  await page.getByRole("button", { name: person.fullName }).click();
  expect(searches.length).toBeLessThanOrEqual(3);
  await page
    .getByRole("button", {
      name: new RegExp(`^Propose ${say(day[9].startAt)}, Dr Mei Chen`),
    })
    .click();
  await page.getByRole("button", { name: "Book visit" }).click();
  await expect(page.getByRole("alert")).toContainText(
    "It may already be booked.",
  );
  await page.getByRole("button", { name: "Book visit" }).click();
  await expect(page.locator(".card__told")).toContainText("Booked.");
  expect(sent).toBe(2);
  const visits = await mine(patient);
  expect(visits).toHaveLength(1);
  expect(visits[0].startAt).toBe(day[9].startAt);

  await page.getByRole("button", { name: "Cancel visit" }).click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Keep the visit" })
    .click();
  expect((await record(visits[0].id, staff)).status).toBe("Booked");
  await page.getByRole("button", { name: "Cancel visit" }).click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Cancel visit" })
    .click();
  await expect(page.locator(".panel .status")).toHaveText("Cancelled");
  expect((await record(visits[0].id, staff)).status).toBe("Cancelled");
  await expect(page.getByRole("button", { name: "Reschedule" })).toHaveCount(0);
});

test("a patient cannot open the desk, whatever their browser says", async ({
  page,
}) => {
  const person = someone();
  const token = await register(person);
  const refused: number[] = [];
  page.on(
    "response",
    (response) =>
      response.url().includes("/api/appointments") &&
      refused.push(response.status()),
  );
  await signedIn(page, token, "staff");
  await page.goto("/admin");
  await expect(page.getByRole("heading", { level: 1 })).toContainText(
    "of the desk",
  );
  await expect(page.locator(".paper, .tracks, .said")).toHaveCount(0);
  await page.getByLabel("Email").fill(person.email);
  await page.getByLabel("Password").fill(person.password);
  await page.getByRole("button", { name: "Sign in to the desk" }).click();
  await expect(page.getByRole("alert")).toContainText(
    "isn’t for this entrance",
  );
  expect(refused).toEqual([]);
  // The service says no as well, which is the part that counts.
  const fresh = await call<{ token: string }>("/auth/login", {
    method: "POST",
    body: { email: person.email, password: person.password },
  });
  for (const path of ["/patients", "/audit-events", "/patients/1"])
    expect((await call(path, { token: fresh.data.token })).status).toBe(403);
});

test("find a day, a person and a page from the keyboard", async ({ page }) => {
  const { visit, open } = await setting(page, "Marlowe Quick");
  await open();
  await page.keyboard.press("Control+k");
  const find = page.getByRole("combobox", { name: /^Find/ });
  await expect(find).toBeFocused();
  await find.fill("marlowe");
  const option = page.getByRole("option", { name: /Marlowe Quick/ }).first();
  await expect(option).toBeVisible();
  await find.fill("31 dec");
  await expect(page.locator(".finds [role=option]").first()).toHaveText(
    /Thursday 31 December/,
  );
  await page.keyboard.press("Enter");
  await expect(page.getByRole("heading", { level: 1 })).toContainText(
    "31 December",
  );
  await page.goBack();
  await expect(block(page, visit.id)).toBeVisible();
  await page.keyboard.press("Control+k");
  await page.keyboard.press("Escape");
  await expect(find).toHaveCount(0);
});

test("weekly hours: a break, a clash refused in words, and nothing saved by accident", async ({
  page,
}) => {
  await signedIn(page, await staffToken(), "staff");
  const name = `Dr Test ${Math.random().toString(36).slice(2, 8)}`;
  await page.goto("/admin/clinicians?new=1");
  await page.getByLabel("Name").fill(name);
  await page.getByLabel("Specialty").fill("Test Medicine");
  await page.getByLabel("Clinic", { exact: true }).fill("Harbour Clinic");
  await page.route("**/api/doctors", (route) =>
    route.request().method() === "POST"
      ? route.fulfill({
          status: 503,
          contentType: "application/json",
          body: JSON.stringify({
            error: { code: "DATABASE_UNAVAILABLE", message: "x" },
          }),
        })
      : route.continue(),
  );
  await page.getByRole("button", { name: "Add and set hours" }).click();
  // Clinicians cannot be removed again, so this run stops at a refusal.
  await expect(page.getByRole("alert")).toContainText("briefly unavailable");

  let saved: unknown = null;
  await page.route("**/api/doctors/5/availability**", async (route) => {
    if (route.request().method() !== "PUT") return route.continue();
    saved = route.request().postDataJSON();
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify(saved),
    });
  });
  await page.goto("/admin/clinicians?id=5");
  const panel = page.locator(".panel");
  await expect(panel.getByLabel("Monday, from").first()).toHaveValue("08:00");
  await panel.getByLabel("Monday, until").first().selectOption("17:00");
  await expect(panel.getByRole("alert")).toContainText(
    "Monday has hours that overlap.",
  );
  await panel
    .getByRole("button", { name: "Save hours" })
    .click({ force: true });
  expect(saved).toBeNull();
  await panel.getByLabel("Monday, until").first().selectOption("11:00");
  await panel.getByRole("button", { name: "Save hours" }).click();
  await expect(panel).toContainText("Hours saved.");
  expect(saved).toContainEqual({
    dayOfWeek: 1,
    startTime: "08:00",
    endTime: "11:00",
  });
});

// The shape of the day: the view the desk opens on.
const bar = (page: Page, id: number) =>
  page.locator(`.tracks [data-visit="${id}"]`);

test("the day opens as a sentence and tracks, and each phrase lights its own hours", async ({
  page,
}) => {
  const { visit } = await setting(page, "Marlowe Quick");
  await page.goto(`/admin?date=${dayOf(visit.startAt)}`);
  await expect(bar(page, visit.id)).toBeVisible();
  const said = page.locator(".said");
  await expect(said).toContainText(
    `One visit, starting with Marlowe Quick at ${say(visit.startAt)}.`,
  );
  await expect(said).toContainText("The longest clear stretch is");
  // It is drawn to scale: as wide as it is long, where its hour is.
  const [water, drawn] = await Promise.all([
    page.locator(".track", { hasText: "Mei Chen" }).locator(".track__water").boundingBox(),
    bar(page, visit.id).boundingBox(),
  ]);
  const hours = await page.locator(".tracks").evaluate((node) => Number(getComputedStyle(node).getPropertyValue("--hours")));
  expect(drawn!.width / water!.width).toBeCloseTo(0.5 / hours, 2);
  const phrase = said.getByRole("button", { name: /Marlowe Quick/ });
  await phrase.focus();
  await expect(page.locator(".tracks .lit")).toBeVisible();
  const lit = (await page.locator(".tracks .lit").boundingBox())!;
  expect(Math.abs(lit.x - drawn!.x)).toBeLessThan(2);
  await phrase.press("Enter");
  await expect(page.locator("[data-details]")).toContainText("Marlowe Quick");
  await expect(page).toHaveURL(new RegExp(`visit=${visit.id}`));
});

test("on the tracks a visit is carried past a neighbour, refused in words, then moved", async ({
  page,
}) => {
  const { patient, day, visit } = await setting(page);
  const at = day.findIndex((slot) => slot.startAt === visit.startAt);
  const beside = day.find(
    (slot) =>
      Date.parse(slot.startAt) === Date.parse(day[at].startAt) + 60 * minutes,
  )!;
  const other = await book(beside, await register(someone("Jordan Rival")));
  await page.goto(`/admin?date=${dayOf(visit.startAt)}`);
  await expect(bar(page, visit.id)).toBeVisible();
  let writes = 0;
  page.on("request", (request) => isWrite(request.method()) && (writes += 1));
  const from = (await bar(page, visit.id).boundingBox())!;
  const rival = (await bar(page, other.data.id).boundingBox())!;
  const hour = rival.x - from.x;
  const y = from.y + from.height - 10;
  await page.mouse.move(from.x + 6, y);
  await page.mouse.down();
  await page.mouse.move(from.x + 6 + hour * 0.5, y, { steps: 5 });
  await expect(page.locator(".reach").first()).toBeVisible();
  // The day stays exactly where it was under the hand, whatever the words above it say.
  expect((await bar(page, visit.id).boundingBox())!.y).toBeCloseTo(from.y, 0);
  await page.mouse.move(from.x + 6 + hour, y, { steps: 6 });
  await expect(page.locator(".carry span")).toContainText(/Jordan Rival/);
  await expect(page.locator(".carry")).not.toHaveAttribute("data-fits", /.*/);
  await page.mouse.move(from.x + 6 + hour * 2, y, { steps: 6 });
  await expect(page.locator(".carry")).toHaveAttribute("data-fits", /.*/);
  await page.mouse.up();
  await expect(page.locator(".proposed-bar")).toBeVisible();
  expect(writes).toBe(0);
  await expect(bar(page, visit.id)).toBeVisible();
  await page.getByRole("button", { name: "Save move" }).click();
  await expect(page.locator(".card__told")).toContainText(
    `Moved from ${say(visit.startAt)}`,
  );
  expect(writes).toBe(1);
  expect(
    Date.parse((await record(visit.id, patient)).startAt) -
      Date.parse(visit.startAt),
  ).toBe(120 * minutes);
});

test("on the tracks, keys alone move a visit, and Escape leaves it where it was", async ({
  page,
}) => {
  const { patient, visit } = await setting(page);
  await page.goto(`/admin?date=${dayOf(visit.startAt)}`);
  await bar(page, visit.id).focus();
  await page.keyboard.press("m");
  await expect(page.locator(".reach").first()).toBeVisible();
  // Nearby places that really are free are offered as plain buttons too.
  await expect(page.locator(".nearest .slot").first()).toBeVisible();
  await page.keyboard.press("ArrowRight");
  await expect(page.locator(".proposed-bar")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.locator(".proposed-bar, .reach")).toHaveCount(0);
  expect((await record(visit.id, patient)).startAt).toBe(visit.startAt);
  await bar(page, visit.id).focus();
  await page.keyboard.press("m");
  await expect(page.locator(".reach").first()).toBeVisible();
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("button", { name: "Save move" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.locator(".card__told")).toContainText("Moved from");
  expect(
    Date.parse((await record(visit.id, patient)).startAt) -
      Date.parse(visit.startAt),
  ).toBeGreaterThanOrEqual(15 * minutes);
});

test("room for a longer visit is found on the tracks and starts a booking there", async ({
  page,
}) => {
  const { visit } = await setting(page);
  await page.goto(`/admin?date=${dayOf(visit.startAt)}`);
  await expect(bar(page, visit.id)).toBeVisible();
  await page.getByLabel("Find room for").selectOption("45");
  const fits = page.locator(".gap[data-fits]");
  await expect(fits.first()).toBeVisible();
  await fits.first().click();
  await expect(page.getByLabel("Patient", { exact: true })).toBeVisible();
  await expect(page.locator(".proposed-bar")).toBeVisible();
});

test("a late answer for one day never replaces the day being looked at", async ({
  page,
}) => {
  const { visit } = await setting(page, "Late Arrival");
  const date = dayOf(visit.startAt);
  let held: (() => void) | undefined;
  await page.route(/\/api\/appointments\?/, async (route) => {
    if (!held) await new Promise<void>((go) => (held = go));
    await route.continue().catch(() => {});
  });
  await page.goto(`/admin?date=${date}`);
  await expect.poll(() => Boolean(held)).toBe(true);
  // Further away than anything asked for in advance.
  await page.evaluate(() => {
    history.pushState({}, "", "/admin?date=2026-12-31");
    dispatchEvent(new PopStateEvent("popstate", { state: {} }));
  });
  await expect(page.getByRole("heading", { level: 1 })).toContainText("31 December");
  await expect(page.locator(".tracks .bar").first()).toBeVisible();
  const before = await page.locator(".tracks").innerText();
  held!();
  await page.waitForTimeout(700);
  expect(await page.locator(".tracks").innerText()).toBe(before);
  await expect(page.getByText("Late Arrival")).toHaveCount(0);
});

test("the staff entrance moves with the pointer and asks for no graphics", async ({ page }) => {
  await page.goto("/admin");
  const near = page.locator(".entrance__view picture").nth(2);
  const at = () => near.evaluate((node) => new DOMMatrix(getComputedStyle(node).transform).m41);
  // A hand keeps moving. One move could land before the page is listening for it.
  const lean = (x: number) => async () => {
    await page.mouse.move(x, 300 + Math.random() * 20);
    return at();
  };
  await expect.poll(lean(5)).toBeGreaterThan(5);
  await expect.poll(lean(page.viewportSize()!.width - 5)).toBeLessThan(-5);
  await expect(page.locator("canvas")).toHaveCount(0);
});
