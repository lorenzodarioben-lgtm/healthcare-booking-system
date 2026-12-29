// The held pictures, taken by the live renderer through the same eye, so that the first
// paint and the running room agree to the pixel. Needs `npx vite` running.
//   node tools/room/pictures.mjs http://127.0.0.1:5199 <folder for the PNGs> [light...]
import { chromium } from "@playwright/test";
const [base, out, ...only] = process.argv.slice(2);
const CUTS = { wide: [2552, 1485], tall: [1220, 2240] };
const browser = await chromium.launch({
  channel: "chromium",
  args: ["--use-angle=d3d11", "--enable-gpu", "--ignore-gpu-blocklist"],
});
for (const [cut, [width, height]] of Object.entries(CUTS)) {
  const page = await browser.newPage({ viewport: { width, height } });
  for (const light of only.length ? only : ["early", "noon", "dusk", "night"]) {
    await page.goto(`${base}/tools/room/look.html?light=${light}&cover=${cut}`);
    await page.waitForSelector("body[data-done]");
    await page.screenshot({ path: `${out}/${light}-${cut}.png` });
  }
  await page.close();
}
await browser.close();
