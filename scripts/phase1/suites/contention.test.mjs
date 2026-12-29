// Races and retries between two API containers that share one database.
import assert from "node:assert/strict";
import { after, test } from "node:test";
import {
  clinicDay,
  interval,
  newKey,
  openClient,
  visitBody,
} from "../lib/client.mjs";
import { boundaries, lostResponse, twoPatients } from "../lib/scenarios.mjs";

const client = openClient();
const { urls, call, expect, one } = client;
after(() => client.close());
const day = clinicDay(30);
const people = async () => ({
  staff: await client.staff(),
  first: await client.register(urls.raceA, "Race Patient One"),
  second: await client.register(urls.raceB, "Race Patient Two"),
});

// Half the rounds hold both requests at the clinician's lock, so they are certain to
// overlap. The other half simply arrive together, as they would in real use.
const ROUNDS = 20;

test("G6 two patients wanting one time: one visit, one conflict, one event, every time", async (t) => {
  const { staff, first, second } = await people();
  const wins = { "patient-1": 0, "patient-2": 0 };
  for (let round = 0; round < ROUNDS; round += 1) {
    const overlap = round % 2 === 0;
    const { results, doctorId, database } = await twoPatients(client, {
      staff,
      first,
      second,
      date: day,
      overlap,
    });
    const statuses = results.map((result) => result?.status);
    assert.deepEqual([...statuses].sort(), [201, 409], `round ${round}`);
    const loser = results.find((result) => result.status === 409);
    assert.equal(loser.code, "APPOINTMENT_CONFLICT");
    assert.deepEqual(await client.stored(doctorId), {
      active: 1,
      cancelled: 0,
      creationEvents: 1,
    });
    wins[database.visits[0].heldBy] += 1;
  }
  t.diagnostic(
    `${ROUNDS} rounds over two API instances (${ROUNDS / 2} with proven overlap): ${ROUNDS}x201, ${ROUNDS}x409 APPOINTMENT_CONFLICT, 1 active visit and 1 creation event each; won by ${JSON.stringify(wins)}`,
  );
});

test("G6 a lost answer is replayed by another instance, and the same key cannot mean something else", async (t) => {
  const { staff, first } = await people();
  const { results, doctorId, requests } = await lostResponse(client, {
    staff,
    patient: first,
    date: day,
  });
  assert.equal(results.lost, null, "the client never received an answer");
  assert.equal(results.answered, 1, "the server did send one");
  assert.deepEqual(results.afterLoss, {
    active: 1,
    cancelled: 0,
    creationEvents: 1,
  });
  assert.deepEqual(
    [results.replay.status, results.replay.replayed],
    [201, true],
  );
  const saved = await one("SELECT id FROM appointments WHERE doctor_id = $1", [
    doctorId,
  ]);
  assert.equal(results.replay.body.id, saved.id);
  assert.deepEqual(
    [results.changed.status, results.changed.code],
    [409, "IDEMPOTENCY_KEY_REUSED"],
  );
  assert.deepEqual(await client.stored(doctorId), results.afterLoss);
  assert.equal(requests[0].outcome.kind, "connection-lost");
  t.diagnostic(
    "1 lost answer, 1 replay from the other instance with the same visit, 1 changed payload refused; still 1 visit and 1 event",
  );
});

test("G6 simultaneous copies, a second account, an API restart and an expired key", async (t) => {
  const { staff, first, second } = await people();
  const doctorId = await client.clinician(staff);
  const key = newKey();
  const send = (base, as, times, useKey = key) =>
    call(base, "POST", "/appointments", {
      as,
      key: useKey,
      body: visitBody({ doctorId, ...times }),
    });
  const visit = interval(day, "16:30", "17:00");
  const copies = await Promise.all(
    Array.from({ length: 8 }, (_, index) =>
      send(index % 2 ? urls.raceA : urls.raceB, first, visit),
    ),
  );
  const original = copies.filter(
    (copy) => copy.status === 201 && !copy.replayed,
  );
  assert.equal(original.length, 1);
  for (const copy of copies)
    assert.ok(
      copy.status === 201 || copy.code === "IDEMPOTENCY_REQUEST_IN_PROGRESS",
      copy.code,
    );
  const other = await send(urls.raceA, second, interval(day, "09:00", "09:30"));
  assert.equal(other.status, 201, "another account's key is unrelated");

  await client.stack.must(["restart", "--timeout", "10", "api-race-b"]);
  await client.stack.must([
    "up",
    "--detach",
    "--no-build",
    "--wait",
    "api-race-b",
  ]);
  const replay = await send(urls.raceB, first, visit);
  assert.deepEqual(
    [replay.status, replay.replayed, replay.body.id],
    [201, true, original[0].body.id],
  );
  // Expiry is moved into the past in this disposable database instead of waited for.
  await client.db.query(
    "UPDATE idempotency_keys SET expires_at = NOW() - INTERVAL '1 second' WHERE idempotency_key = $1",
    [key],
  );
  const expired = await send(urls.raceA, first, visit);
  assert.deepEqual(
    [expired.status, expired.code],
    [409, "APPOINTMENT_CONFLICT"],
  );
  assert.deepEqual(await client.stored(doctorId), {
    active: 2,
    cancelled: 0,
    creationEvents: 2,
  });
  const inProgress = copies.filter((copy) => copy.status === 409).length;
  t.diagnostic(
    `8 copies: 1 created, ${copies.length - 1 - inProgress} replayed, ${inProgress} told to retry; replayed again after a restart; after expiry the taken time still prevents a second visit`,
  );
});

test("G6 half-open boundaries, another clinician, and a refused move that changes nothing", async (t) => {
  const { staff, first, second } = await people();
  const { results, doctorId } = await boundaries(client, {
    staff,
    first,
    second,
    date: day,
  });
  assert.equal(results.booked.status, 201);
  assert.equal(results.overlapping.code, "APPOINTMENT_CONFLICT");
  assert.equal(results.adjacent.status, 201);
  assert.equal(results.elsewhere.status, 201);
  assert.equal(results.moved.code, "APPOINTMENT_CONFLICT");
  const kept = await expect(
    200,
    urls.raceA,
    "GET",
    `/appointments/${results.booked.body.id}`,
    { as: first },
  );
  assert.deepEqual(kept.body, results.booked.body);
  assert.deepEqual(await client.stored(doctorId), {
    active: 2,
    cancelled: 0,
    creationEvents: 2,
  });
  t.diagnostic(
    "16:45-17:15 refused, 17:00-17:30 accepted, 16:30 with a colleague accepted, refused move left the visit identical",
  );
});

test("G6 two staff edits from the same copy, and an hours change racing a booking", async (t) => {
  const { staff, first } = await people();
  const doctorId = await client.clinician(staff);
  const { body: visit } = await expect(
    201,
    urls.raceA,
    "POST",
    "/appointments",
    {
      as: first,
      body: visitBody({ doctorId, ...interval(day, "09:00", "09:30") }),
    },
  );
  const edits = await Promise.all(
    [urls.raceA, urls.raceB].map((base, index) =>
      call(base, "PUT", `/appointments/${visit.id}`, {
        as: staff,
        body: { version: visit.version, notes: `Desk ${index + 1}` },
      }),
    ),
  );
  assert.deepEqual(edits.map((edit) => edit.status).sort(), [200, 409]);
  assert.equal(
    edits.find((edit) => edit.status === 409).code,
    "APPOINTMENT_STALE",
  );
  // Whichever is first at the lock, the answer must fit the hours that are then stored.
  const seen = { booked: 0, refused: 0 };
  for (let round = 0; round < 6; round += 1) {
    const busy = await client.clinician(staff);
    const gate = await client.holdClinician(busy);
    const booking = () =>
      call(urls.raceA, "POST", "/appointments", {
        as: first,
        body: visitBody({ doctorId: busy, ...interval(day, "16:30", "17:00") }),
      });
    const closing = () =>
      call(urls.raceB, "PUT", `/doctors/${busy}/availability`, {
        as: staff,
        body: [],
      });
    const order = round % 2 ? [booking, closing] : [closing, booking];
    const pending = [order[0]()];
    await gate.waiting(1);
    pending.push(order[1]());
    await gate.waiting(2);
    await gate.release();
    const results = await Promise.all(pending);
    const [closed, booked] = round % 2 ? [...results].reverse() : results;
    assert.equal(closed.status, 200);
    const { active, creationEvents } = await client.stored(busy);
    // Advisory locks are granted in the order they were asked for.
    if (round % 2) assert.equal(booked.status, 201);
    else assert.equal(booked.code, "DOCTOR_UNAVAILABLE");
    assert.deepEqual([active, creationEvents], round % 2 ? [1, 1] : [0, 0]);
    seen[round % 2 ? "booked" : "refused"] += 1;
  }
  t.diagnostic(
    `one edit kept and one told to reload; hours change against booking: ${JSON.stringify(seen)}, decided by lock order`,
  );
});
