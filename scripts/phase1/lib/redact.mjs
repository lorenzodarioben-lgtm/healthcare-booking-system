// Removes secrets before anything is printed or written. Known values are registered
// when they are generated; the patterns catch the shapes that could appear anyway.
const known = new Set();

const PATTERNS = [
  [/\beyJ[\w-]+\.[\w-]+\.[\w-]+/g, "[token]"],
  [/(Bearer\s+)[\w.~+/-]+=*/gi, "$1[token]"],
  [/\b((?:postgres(?:ql)?|amqps?|rediss?):\/\/)[^\s@/"']+@/gi, "$1[redacted]@"],
];

export function registerSecret(...values) {
  for (const value of values)
    if (typeof value === "string" && value.length >= 8) known.add(value);
}

export function redact(text) {
  let clean = String(text);
  for (const value of known) clean = clean.replaceAll(value, "[redacted]");
  for (const [pattern, replacement] of PATTERNS)
    clean = clean.replace(pattern, replacement);
  return clean;
}

export function containsSecret(text) {
  return redact(text) !== String(text);
}
