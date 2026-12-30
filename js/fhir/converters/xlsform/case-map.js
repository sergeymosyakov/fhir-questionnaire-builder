// ── upper() / lower() as XPath translate(): the letters with a one-to-one other case ──
const RANGES = [[0x61, 0x7a], [0xe0, 0xfe], [0x100, 0x17f], [0x3ac, 0x3ce], [0x430, 0x45f]]; // Latin, Greek, Cyrillic
const pairs = RANGES.flatMap(([from, to]) => Array.from({ length: to - from + 1 }, (_, i) => String.fromCharCode(from + i)))
  .map((low) => [low, low.toUpperCase()])
  .filter(([low, up]) => up !== low && up.length === 1 && up.toLowerCase() === low);
export const LOWER = pairs.map((p) => p[0]).join('');
export const UPPER = pairs.map((p) => p[1]).join('');
