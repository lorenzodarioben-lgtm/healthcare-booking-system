// Takes one picture of a drawing, for looking at: node try.mjs <out.png> <js> [WxH] [density] [page]
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const { chromium } = createRequire(fileURLToPath(new URL("../../../frontend/package.json", import.meta.url)))("@playwright/test");
const [out, js, size = "1280x640", density = "1", name = "backstage"] = process.argv.slice(2);
const [width, height] = size.split("x").map(Number);
const browser = await chromium.launch({ channel: "chromium", args: ["--use-angle=d3d11", "--enable-gpu", "--ignore-gpu-blocklist"] });
const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: +density });
page.on("console", (m) => console.log(m.text()));
page.on("pageerror", (e) => console.log("page error:", e.message));
await page.goto(`http://127.0.0.1:5290/scripts/readme/room/${name}.html`);
await page.waitForSelector("body[data-ready]", { timeout: 60000 });
console.log(await page.evaluate(js));
await page.screenshot({ path: out });
await browser.close();
