const assert = require("node:assert/strict");
const { after, before, test } = require("node:test");
const { app } = require("../server");

let server; let baseUrl;
before(async () => new Promise((resolve) => { server = app.listen(0, "127.0.0.1", () => { baseUrl = `http://127.0.0.1:${server.address().port}`; resolve(); }); }));
after(async () => new Promise((resolve) => server.close(resolve)));

test("notification readiness is explicit when the optional broker is disabled", async () => {
  const response = await fetch(`${baseUrl}/ready`);
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { status: "ready", rabbitmq: "disabled" });
});
