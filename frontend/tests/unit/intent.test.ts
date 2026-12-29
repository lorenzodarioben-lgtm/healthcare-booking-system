import assert from "node:assert/strict";
import test, { afterEach } from "node:test";
import { intentFor, readIntent, sendIntent } from "../../src/lib/intent.ts";

const memory = () => {
  const kept = new Map<string, string>();
  return {
    getItem: (name: string) => kept.get(name) ?? null,
    setItem: (name: string, value: string) => void kept.set(name, value),
    removeItem: (name: string) => void kept.delete(name),
  };
};
const body = (startAt = "2026-12-31T05:30:00.000Z") =>
  ({ doctorId: 1, startAt, endAt: "2026-12-31T06:00:00.000Z" }) as Parameters<
    typeof intentFor
  >[0];
const real = globalThis.fetch;
afterEach(() => void (globalThis.fetch = real));
const answers = (...list: (Response | Error)[]) => {
  const keys: (string | null)[] = [];
  globalThis.fetch = (async (_url: unknown, options: RequestInit) => {
    keys.push(new Headers(options.headers).get("Idempotency-Key"));
    const next = list.shift()!;
    if (next instanceof Error) throw next;
    return next;
  }) as typeof fetch;
  return keys;
};
const refusal = (status: number, code: string) =>
  new Response(JSON.stringify({ error: { code, message: "No" } }), {
    status,
    headers: { "Content-Type": "application/json" },
  });
const visit = (replayed = false) =>
  new Response(JSON.stringify({ id: 1 }), {
    status: 201,
    headers: {
      "Content-Type": "application/json",
      ...(replayed ? { "Idempotency-Replayed": "true" } : {}),
    },
  });

test("one choice keeps one key, and another choice gets another", () => {
  const store = memory();
  const first = intentFor(body(), store);
  assert.equal(intentFor(body(), store).key, first.key);
  assert.notEqual(
    intentFor(body("2026-12-31T05:15:00.000Z"), store).key,
    first.key,
  );
});

test("a lost answer is asked about again with the same key", async () => {
  const store = memory();
  const intent = intentFor(body(), store);
  const keys = answers(new TypeError("lost"), visit(true));
  await assert.rejects(sendIntent(intent, "t", { store }));
  const kept = readIntent(store)!;
  assert.equal(kept.unanswered, true);
  await sendIntent(kept, "t", { store });
  assert.deepEqual(keys, [intent.key, intent.key]);
  assert.equal(readIntent(store), null);
});

test("a time that is taken ends the intent", async () => {
  const store = memory();
  answers(refusal(409, "APPOINTMENT_CONFLICT"));
  await assert.rejects(sendIntent(intentFor(body(), store), "t", { store }));
  assert.equal(readIntent(store), null);
});

test("a request still being worked on is waited for, not repeated as new", async () => {
  const store = memory();
  const intent = intentFor(body(), store);
  const keys = answers(
    refusal(409, "IDEMPOTENCY_REQUEST_IN_PROGRESS"),
    visit(),
  );
  await sendIntent(intent, "t", { store, wait: async () => undefined });
  assert.deepEqual(keys, [intent.key, intent.key]);
});
