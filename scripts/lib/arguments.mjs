// Minimal --key value / --flag parser. Unknown options are an error rather than
// being ignored, so a mistyped flag cannot silently change what a destructive
// command does.
export function parseArguments(argv, { strings = [], flags = [] } = {}) {
  const options = {};
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];
    if (!token.startsWith("--"))
      throw new Error(`Unexpected argument: ${token}`);
    const name = token.slice(2);
    if (flags.includes(name)) {
      options[name] = true;
    } else if (strings.includes(name)) {
      const value = argv[index + 1];
      if (value === undefined || value.startsWith("--"))
        throw new Error(`--${name} requires a value`);
      options[name] = value;
      index += 1;
    } else {
      throw new Error(
        `Unknown option: --${name}. Supported: ${[...strings.map((key) => `--${key} <value>`), ...flags.map((key) => `--${key}`)].join(", ")}`,
      );
    }
  }
  return options;
}
