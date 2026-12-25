// Regenerates the committed picture derivatives from the original art.
//   node scripts/build-art.mjs <folder with registered room plates> <folder with other art>
// The four room plates must already be registered to one another,
// because every crop below uses one coordinate system.
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";

const [plates, art] = process.argv.slice(2);
if (!plates || !art) throw new Error("Pass the registered plate folder and the art folder");
const out = fileURLToPath(new URL("../src/assets/art/", import.meta.url));
await mkdir(out, { recursive: true });

async function write(input, name, { crop, widths, avif = 52, webp = 76 }) {
  for (const width of widths) {
    let image = sharp(input);
    if (crop) image = image.extract(crop);
    image = image.resize({ width, withoutEnlargement: true, kernel: "lanczos3" });
    await image.clone().avif({ quality: avif, effort: 6, chromaSubsampling: "4:4:4" }).toFile(join(out, `${name}-${width}.avif`));
    await image.clone().webp({ quality: webp, effort: 6, smartSubsample: true }).toFile(join(out, `${name}-${width}.webp`));
  }
}

// The aperture shows curtain, window and counter. The phone crop is narrower but keeps
// the tree fork, the sun and the lamp.
const arch = { left: 446, top: 0, width: 1140, height: 992 };
const tall = { left: 686, top: 0, width: 800, height: 992 };
for (const plate of ["morning", "noon", "afternoon", "evening"]) {
  const input = `${plates}/${plate}.png`;
  await write(input, `arch-${plate}`, { crop: arch, widths: [1140, 760] });
  await write(input, `tall-${plate}`, { crop: tall, widths: [800] });
}
await write(`${plates}/noon.png`, "room-noon", { widths: [1586, 900] });
await write(`${art}/bay-print.png`, "bay", { widths: [1240, 720], avif: 56, webp: 80 });
await write(`${art}/mei-chen.png`, "mei-chen", { crop: { left: 190, top: 60, width: 930, height: 1162 }, widths: [720, 240], avif: 55, webp: 80 });
