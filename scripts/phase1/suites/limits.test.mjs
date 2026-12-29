// The ordinary rate limit, on the main instance, checked on its own so that no other
// suite can mistake a refused request for a lost race.
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { openClient } from "../lib/client.mjs";
import { until } from "../lib/process.mjs";

const client = openClient();
const { urls, call, stack } = client;
after(() => client.close());

test("G7 the rate limit refuses the request after the last allowed one, then recovers", async (t) => {
  const { max, windowSeconds } = stack.rateLimit;
  // Invalid sign-ups are counted like valid ones and create nothing.
  const attempt = () =>
    call(urls.api, "POST", "/auth/register", { body: { fullName: "X" } });
  const seen = [];
  for (let index = 0; index < max + 5; index += 1) seen.push(await attempt());
  const allowed = seen.filter((result) => result.status === 400).length;
  const refused = seen.filter((result) => result.status === 429);
  assert.equal(allowed + refused.length, seen.length);
  assert.ok(allowed <= max && allowed > 0);
  assert.ok(refused.length >= 5);
  assert.equal(refused[0].code, "RATE_LIMITED");
  assert.equal(refused[0].headers.get("retry-after"), String(windowSeconds));
  assert.equal((await call(urls.api, "GET", "/doctors")).status, 200);
  await until(
    async () => (await attempt()).status === 400,
    "the window passes",
    (windowSeconds + 10) * 1000,
    1000,
  );
  t.diagnostic(
    `${allowed} allowed, then ${refused.length} refused with 429 and Retry-After ${windowSeconds}; allowed again after the window`,
  );
});
