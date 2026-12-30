// Rolls a drawing out as numbered pictures: node roll.mjs <page?query> <folder> [WxH] [density] [from] [to] [every]
import { mkdirSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const { chromium } = createRequire(fileURLToPath(new URL("../../../frontend/package.json", import.meta.url)))("@playwright/test");
const [name, folder, size = "1280x680", density = "2", from = "0", to, every = "1"] = process.argv.slice(2);
const [width, height] = size.split("x").map(Number);
mkdirSync(folder, { recursive: true });
const browser = await chromium.launch({ channel: "chromium", args: ["--use-angle=d3d11", "--enable-gpu", "--ignore-gpu-blocklist", "--force-color-profile=srgb"] });
const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: +density });
page.on("console", (m) => /vite/.test(m.text()) || console.log(m.text()));
page.on("pageerror", (e) => console.log("page error:", e.message));
const [file, query = ""] = name.split("?");
await page.goto(`http://127.0.0.1:5290/scripts/readme/room/${file}.html?${query}`);
await page.waitForSelector("body[data-ready]", { timeout: 90000 });
const cdp = await page.context().newCDPSession(page);
const total = await page.evaluate("total");
const began = Date.now();
let done = 0;
for (let n = +from; n < Math.min(total, +(to ?? total)); n += +every) {
  await page.evaluate((k) => window.frame(k), n);
  const { data } = await cdp.send("Page.captureScreenshot", { format: "png", optimizeForSpeed: true });
  writeFileSync(join(folder, `${String(n).padStart(5, "0")}.png`), Buffer.from(data, "base64"));
  done += 1;
}
console.log(done, "pictures of", total, `${((Date.now() - began) / done).toFixed(0)} ms each`);
await browser.close();
