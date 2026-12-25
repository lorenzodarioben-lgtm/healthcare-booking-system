// Subsets the two typefaces to the characters the interface can show and trims the
// variable axes to the range it uses. Both are SIL Open Font License 1.1.
import { mkdir, readFile, writeFile, copyFile } from "node:fs/promises";
import subsetFont from "subset-font";

const root = new URL("../", import.meta.url);
const from = (path) => new URL(`node_modules/@fontsource-variable/${path}`, root);
const to = (name) => new URL(`src/assets/fonts/${name}`, root);
await mkdir(to("."), { recursive: true });

const range = (start, end) => String.fromCodePoint(...Array.from({ length: end - start + 1 }, (_, index) => start + index));
const latin = range(0x20, 0x7e) + range(0xa0, 0xff) + "–—‘’“”…·•×→←↑↓↗✓′″−\u2009\u202f";

const jobs = [
  ["newsreader/files/newsreader-latin-opsz-normal.woff2", "newsreader.woff2", { wght: { min: 350, max: 560, default: 400 }, opsz: { min: 14, max: 72, default: 16 } }],
  ["newsreader/files/newsreader-latin-opsz-italic.woff2", "newsreader-italic.woff2", { wght: { min: 350, max: 560, default: 400 }, opsz: { min: 14, max: 72, default: 16 } }],
  ["hanken-grotesk/files/hanken-grotesk-latin-wght-normal.woff2", "hanken-grotesk.woff2", { wght: { min: 400, max: 700, default: 400 } }]
];
for (const [source, name, variationAxes] of jobs) {
  const input = await readFile(from(source));
  const output = await subsetFont(input, latin, { targetFormat: "woff2", variationAxes });
  await writeFile(to(name), output);
  console.log(name, input.length, "->", output.length);
}
await copyFile(from("newsreader/LICENSE"), to("newsreader-LICENSE.txt"));
await copyFile(from("hanken-grotesk/LICENSE"), to("hanken-grotesk-LICENSE.txt"));
