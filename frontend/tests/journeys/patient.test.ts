import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import {
  book,
  call,
  freeDay,
  loseAnswer,
  mine,
  register,
  reviewPath,
  signedIn,
  someone,
  staffToken,
  tidy,
} from "./clinic.ts";

test.afterEach(tidy);

test("from the room to a saved pass, creating an account on the way", async ({
  page,
}) => {
  const person = someone("Alex Sample");
  await page.goto("/");
  await page.locator("[data-find]").first().click();
  await expect(page).toHaveURL(/\/book$/);
  await expect(page.getByRole("heading", { level: 1 })).toBeFocused();
  await page.goto("/book?near=16%3A30");

  const go = page.getByRole("button", { name: /Review appointment/ });
  await expect(go).toBeEnabled();
  await expect(go).toContainText("4:30 pm");
  // The sample fortnight belongs to everybody, so this run books much further ahead.
  const [slot] = await freeDay(1, test.info().parallelIndex);
  await page.goto(reviewPath(slot));

  await expect(page.getByText("This time isn’t held yet.")).toBeVisible();
  await page.getByRole("button", { name: "Create an account" }).click();
  await page.getByLabel("Name").fill(person.fullName);
  await page.getByLabel("Email").fill(person.email);
  await page.getByLabel("Password").fill("short");
  await page
    .getByRole("button", { name: "Create account and continue" })
    .click();
  await expect(page.getByLabel("Password")).toBeFocused();
  await expect(page.getByText("Use at least 12 characters.")).toBeVisible();
  await page.getByLabel("Password").fill(person.password);
  await page
    .getByRole("button", { name: "Create account and continue" })
    .click();
  await expect(page.getByText(person.fullName)).toBeVisible();
  expect(page.url()).not.toContain(encodeURIComponent(person.email));

  const posts: string[] = [];
  page.on(
    "request",
    (request) =>
      request.method() === "POST" &&
      request.url().endsWith("/appointments") &&
      posts.push(request.headers()["idempotency-key"]),
  );
  await page.getByRole("button", { name: "Confirm appointment" }).dblclick();
  await expect(page).toHaveURL(/\/visits\/\d+$/);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(
    "See you then, Alex",
  );
  expect(posts).toHaveLength(1);

  await page.reload();
  await expect(
    page.getByRole("article", { name: "Appointment pass" }),
  ).toContainText("Confirmed");
  await page.getByRole("link", { name: "All your visits" }).click();
  await expect(
    page.getByRole("article", { name: "Appointment pass" }),
  ).toContainText("Dr Mei Chen");
  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page.getByLabel("Email")).toBeVisible();
  expect(
    await page.evaluate(() => sessionStorage.getItem("harbour.patient")),
  ).toBeNull();
});

test("a lost answer is checked with the same request, and books once", async ({
  page,
}) => {
  const token = await register(someone());
  const [slot] = await freeDay(1, test.info().parallelIndex);
  await signedIn(page, token);
  const sent: { key: string; body: string }[] = [];
  await page.route("**/api/appointments", async (route) => {
    const request = route.request();
    if (request.method() !== "POST") return route.continue();
    sent.push({
      key: request.headers()["idempotency-key"],
      body: request.postData()!,
    });
    return sent.length === 1 ? loseAnswer(route) : route.continue();
  });
  await page.goto(reviewPath(slot));
  await page.getByRole("button", { name: "Confirm appointment" }).click();
  await expect(
    page.getByText("We didn’t hear back, so this visit may already be booked."),
  ).toBeVisible();
  await expect(page.getByText("Confirmed")).toHaveCount(0);

  // The question survives a reload, because the request is still unanswered.
  await page.reload();
  const again = page.waitForResponse(
    (response) =>
      response.request().method() === "POST" &&
      response.url().endsWith("/appointments"),
  );
  await page.getByRole("button", { name: "Check again" }).click();
  expect((await again).headers()["idempotency-replayed"]).toBe("true");
  await expect(page).toHaveURL(/\/visits\/\d+$/);
  expect(sent).toHaveLength(2);
  expect(sent[1]).toEqual(sent[0]);
  expect(await mine(token)).toHaveLength(1);
});

test("when someone else takes the time, the page stays and offers what is left", async ({
  page,
}) => {
  const [token, rival] = await Promise.all([
    register(someone()),
    register(someone("Jordan Rival")),
  ]);
  const day = await freeDay(1, test.info().parallelIndex);
  await signedIn(page, token);
  await page.goto(reviewPath(day[4]));
  const confirm = page.getByRole("button", { name: "Confirm appointment" });
  await expect(confirm).toBeEnabled();
  await book(day[4], rival);
  await confirm.click();
  await expect(page.getByText(/Someone else has just booked/)).toBeVisible();
  await expect(page).toHaveURL(/\/book\/review/);
  expect(await mine(token)).toHaveLength(0);
  const offered = page.locator(".near .slot");
  await expect(offered.first()).toBeVisible();
  const label = await offered.first().innerText();
  await offered.first().click();
  await expect(page.locator(".review__hour")).toContainText(
    label.split(" ")[0],
  );
  await page.getByRole("button", { name: "Confirm appointment" }).click();
  await expect(page).toHaveURL(/\/visits\/\d+$/);
  expect(await mine(token)).toHaveLength(1);
});

test("an ended session keeps the choice and comes back to it", async ({
  page,
}) => {
  const person = someone();
  const token = await register(person);
  const [slot] = await freeDay(1, test.info().parallelIndex);
  await signedIn(page, token);
  await page.goto(reviewPath(slot));
  const confirm = page.getByRole("button", { name: "Confirm appointment" });
  await expect(confirm).toBeEnabled();
  await call("/auth/logout", { method: "POST", token });
  await confirm.click();
  await expect(page.getByText(/Your session ended/)).toBeVisible();
  await page.getByLabel("Email").fill(person.email);
  await page.getByLabel("Password").fill("not the password");
  await page.getByRole("button", { name: "Sign in and continue" }).click();
  await expect(page.getByRole("alert")).toContainText("don’t match");
  await page.getByLabel("Password").fill(person.password);
  await page.getByRole("button", { name: "Sign in and continue" }).click();
  await page.getByRole("button", { name: "Confirm appointment" }).click();
  await expect(page).toHaveURL(/\/visits\/\d+$/);
});

test("changing a visit: a conflict, a lost answer and a stale copy never lose the original", async ({
  page,
}) => {
  const [token, rival, staff] = await Promise.all([
    register(someone()),
    register(someone()),
    staffToken(),
  ]);
  const day = await freeDay(1, test.info().parallelIndex);
  const { data: visit } = await book(day[2], token);
  await signedIn(page, token);
  const to = (slot: { startAt: string; endAt: string }) =>
    `${reviewPath(slot)}&move=${visit.id}`;

  await page.goto(to(day[5]));
  const confirm = page.getByRole("button", { name: "Confirm new time" });
  await expect(confirm).toBeEnabled();
  await book(day[5], rival);
  await confirm.click();
  await expect(page.getByText(/Someone else has just booked/)).toBeVisible();
  await expect(
    page.getByText("Your current appointment hasn’t changed."),
  ).toBeVisible();
  expect(
    (await call(`/appointments/${visit.id}`, { token })).data.startAt,
  ).toBe(day[2].startAt);

  await page.goto(to(day[0]));
  await expect(confirm).toBeEnabled();
  const seen = (await call(`/appointments/${visit.id}`, { token })).data;
  expect(
    (
      await call(`/appointments/${visit.id}`, {
        method: "PUT",
        token: staff,
        body: { version: seen.version, notes: "Moved to room two" },
      })
    ).status,
  ).toBe(200);
  await confirm.click();
  await expect(
    page.getByText(/changed somewhere else since you opened it/),
  ).toBeVisible();
  expect(
    (await call(`/appointments/${visit.id}`, { token })).data.startAt,
  ).toBe(day[2].startAt);

  await page.route(`**/api/appointments/${visit.id}`, (route) =>
    route.request().method() === "PUT" ? loseAnswer(route) : route.continue(),
  );
  await page.goto(to(day[0]));
  await confirm.click();
  await expect(page).toHaveURL(new RegExp(`/visits/${visit.id}$`));
  await expect(page.getByText(/Your new time is confirmed/)).toBeVisible();
  expect(
    (await call(`/appointments/${visit.id}`, { token })).data.startAt,
  ).toBe(day[0].startAt);
});

test("cancelling asks first, keeps by default and finishes clearly; the calendar file is sound", async ({
  page,
}) => {
  const token = await register(someone());
  const [slot] = await freeDay(1, test.info().parallelIndex);
  const { data: visit } = await book(slot, token);
  await signedIn(page, token);
  await page.goto(`/visits/${visit.id}`);

  const [file] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: "Add to calendar" }).click(),
  ]);
  expect(file.suggestedFilename()).toMatch(
    /^harbour-health-\d{4}-\d\d-\d\d\.ics$/,
  );
  const text = await readFile(await file.path(), "utf8");
  const compact = (at: string) => at.replace(/[-:]/g, "").replace(".000", "");
  expect(text).toContain(`UID:visit-${visit.id}@`);
  expect(text).toContain(`DTSTART:${compact(slot.startAt)}`);
  expect(text).toContain(`DTEND:${compact(slot.endAt)}`);
  expect(text).not.toMatch(/Robin|Chen|General Practice/);

  // On paper there is no back of a page: only the facts and the cover are printed.
  await page.emulateMedia({ media: "print" });
  await expect(page.locator(".pass__facts")).toBeVisible();
  await expect(page.locator(".pass__front")).toBeVisible();
  await expect(page.locator(".pass__inside")).toBeHidden();
  await expect(page.getByRole("button", { name: "Print" })).toBeHidden();
  await page.emulateMedia({ media: null });

  const ask = page.getByRole("button", { name: "Cancel appointment" });
  await ask.click();
  const dialog = page.getByRole("dialog");
  await dialog
    .getByRole("button", { name: "Keep current appointment" })
    .click();
  await expect(dialog).toHaveCount(0);
  await expect(ask).toBeFocused();
  expect((await call(`/appointments/${visit.id}`, { token })).data.status).toBe(
    "Booked",
  );
  await ask.click();
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await ask.click();
  await dialog.getByRole("button", { name: "Cancel appointment" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(
    "This visit is cancelled",
  );
  expect((await call(`/appointments/${visit.id}`, { token })).data.status).toBe(
    "Cancelled",
  );
  await expect(
    page.getByRole("button", { name: "Add to calendar" }),
  ).toHaveCount(0);
});

test("a slow answer for one clinician never replaces another", async ({
  page,
}) => {
  let held: (() => void) | undefined;
  await page.route("**/api/doctors/2/openings**", async (route) => {
    await new Promise<void>((go) => (held = go));
    await route.continue().catch(() => {});
  });
  await page.goto("/book?doctor=2");
  await expect.poll(() => Boolean(held)).toBe(true);
  await page.getByRole("radio", { name: /Ruth Wong/ }).check({ force: true });
  await expect(page.getByRole("radio", { name: /Ruth Wong/ })).toBeChecked();
  await expect(page.locator(".day[data-status=open]").first()).toBeVisible();
  const before = await page.locator(".week").innerText();
  held!();
  await page.waitForTimeout(500);
  expect(await page.locator(".week").innerText()).toBe(before);
  // Dr Wong's Wednesdays are full in the sample data, and the page says so.
  await page.getByRole("button", { name: "Next week" }).click();
  await expect(
    page.locator(".day[data-status=closed], .day[data-status=full]").first(),
  ).toBeVisible();
});

test("another person's visit is simply not available", async ({ page }) => {
  const [owner, other] = await Promise.all([
    register(someone("Private Person")),
    register(someone()),
  ]);
  const [slot] = await freeDay(1, test.info().parallelIndex);
  const { data: visit } = await book(slot, owner);
  await signedIn(page, other);
  await page.goto(`/visits/${visit.id}`);
  await expect(page.getByRole("alert")).toContainText("That isn’t available.");
  await expect(page.getByText("Private Person")).toHaveCount(0);
});

test("one clinician's times lost to a busy moment are asked for again, and nobody has to press anything", async ({
  page,
}) => {
  const asked: string[] = [];
  await page.route(/\/doctors\/\d+\/openings/, async (route) => {
    const who = /doctors\/(\d+)/.exec(route.request().url())![1];
    asked.push(who);
    if (who === "2" && asked.filter((id) => id === "2").length === 1)
      return route.fulfill({
        status: 503,
        contentType: "application/json",
        body: JSON.stringify({ error: { code: "DATABASE_UNAVAILABLE", message: "Busy" } }),
      });
    return route.continue();
  });
  await page.goto("/book");
  await expect(page.locator(".slot").first()).toBeVisible();
  expect(asked.filter((id) => id === "2")).toHaveLength(2);
  expect(asked.filter((id) => id === "1")).toHaveLength(1);
});
