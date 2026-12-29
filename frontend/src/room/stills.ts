// Photographs of the clinic, taken in the same model the live room is made from.
const files = import.meta.glob<string>("../art/still/*.{avif,webp}", {
  eager: true,
  import: "default",
  query: "?url",
});
export const still = (name: string, type: "avif" | "webp" = "webp") =>
  files[`../art/still/${name}.${type}`];
