// Takes the picture that holds the Observatory's glass while it loads, from the glass itself.
// Needs the development server. node tools/glass.mjs <folder>, then see tools/room/README.md
import { writeFileSync } from "node:fs";
import { chromium } from "@playwright/test";

const folder = process.argv[2];
const browser = await chromium.launch({
  args: ["--use-angle=d3d11", "--ignore-gpu-blocklist"],
});
const page = await browser.newPage({
  viewport: { width: 1440, height: 900 },
  deviceScaleFactor: 2,
});
await page.goto(`${process.env.BASE ?? "http://localhost:5173"}/observatory`);
await page.waitForSelector('.glass[data-mode="live"]', { timeout: 30000 });
await page.waitForTimeout(800);
// Where the top face's left and right corners are, from the place the present picture is given.
const at = await page.evaluate(async () => {
  const { STILL } = await import("/src/observatory/still.ts");
  const box = document.querySelector(".glass").getBoundingClientRect();
  const { width, transform } =
    document.querySelector(".glass__still img").style;
  const [x, y] = transform.match(/-?[\d.]+px/g).map(parseFloat);
  const scale = parseFloat(width) / STILL.width;
  // Only the glass itself, on the page's own ground.
  for (const node of document.querySelectorAll("body *"))
    node.style.visibility = node.matches(".glass canvas")
      ? "visible"
      : "hidden";
  return {
    left: box.left + x + STILL.left * scale,
    right: box.left + x + STILL.right * scale,
    middle: box.top + y + STILL.middle * scale,
  };
});
const wide = at.right - at.left;
const side = Math.round(wide * 1.34);
const clip = {
  x: Math.round((at.left + at.right) / 2 - side / 2),
  y: Math.round(at.middle + wide * 0.1 - side / 2),
  width: side,
  height: side,
};
writeFileSync(`${folder}/glass.png`, await page.screenshot({ clip }));
const k = 1100 / side;
console.log(
  JSON.stringify({
    width: 1100,
    height: 1100,
    left: Math.round((at.left - clip.x) * k * 10) / 10,
    right: Math.round((at.right - clip.x) * k * 10) / 10,
    middle: Math.round((at.middle - clip.y) * k * 10) / 10,
  }),
);
await browser.close();
