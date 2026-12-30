import assert from "node:assert/strict";
import test from "node:test";
import { film } from "../../cloudflare/film.mjs";

const store = {
  fetch: async () =>
    new Response("0123456789", {
      headers: { ETag: '"new"', "Content-Length": "10" },
    }),
};
const ask = (headers = {}, method = "GET") =>
  film(new Request("https://clinic.test/film.mp4", { method, headers }), store);

test("the film is handed over in parts, which Safari needs to play it", async () => {
  for (const [range, body, where] of [
    ["bytes=0-1", "01", "bytes 0-1/10"],
    ["bytes=4-", "456789", "bytes 4-9/10"],
    ["bytes=-3", "789", "bytes 7-9/10"],
    ["bytes=8-99", "89", "bytes 8-9/10"],
  ]) {
    const answer = await ask({ Range: range });
    assert.equal(answer.status, 206);
    assert.equal(answer.headers.get("Content-Range"), where);
    assert.equal(answer.headers.get("Content-Type"), "video/mp4");
    assert.equal(await answer.text(), body);
  }
  const beyond = await ask({ Range: "bytes=10-" });
  assert.equal(beyond.status, 416);
  assert.equal(beyond.headers.get("Content-Range"), "bytes */10");
});

test("the whole film is sent when no part, or a part of an older film, is asked for", async () => {
  for (const headers of [
    {},
    { Range: "bytes=5-2" },
    { Range: "bytes=2-4", "If-Range": '"old"' },
  ]) {
    const answer = await ask(headers);
    assert.equal(answer.status, 200);
    assert.equal(await answer.text(), "0123456789");
  }
  const head = await ask({}, "HEAD");
  assert.equal(head.headers.get("Accept-Ranges"), "bytes");
  assert.equal(await head.text(), "");
});
