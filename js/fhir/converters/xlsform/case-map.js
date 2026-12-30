// ── upper() and lower() for XPath translate(), which changes a character for a character ──
// The tables hold every letter with a single other case; one that turns into two (ß → SS) has no place in them.
function table(change) {
  let from = '', to = '';
  for (let code = 0; code <= 0xffff; code++) {
    const letter = String.fromCharCode(code);
    const other = change(letter);
    if (other !== letter && other.length === 1) { from += letter; to += other; }
  }
  return [from, to];
}

export const TO_UPPER = table((c) => c.toUpperCase());
export const TO_LOWER = table((c) => c.toLowerCase());

const FULL = 500; // a shorter table is someone's own translate(), not upper() or lower()
const changes = (from, to, change) => [...from].every((c, i) => change(c) === to[i]);

/** 'upper' / 'lower' when translate(x, from, to) is such a table, of this or another Unicode version; else null. */
export function caseChange(from, to) {
  if (typeof from !== 'string' || typeof to !== 'string' || from.length < FULL || from.length !== to.length) return null;
  if (changes(from, to, (c) => c.toUpperCase())) return 'upper';
  return changes(from, to, (c) => c.toLowerCase()) ? 'lower' : null;
}
