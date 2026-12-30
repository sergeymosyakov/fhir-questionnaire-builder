// ── Patterns of the builder (JavaScript) ⇄ those of `matches()` in XPath 2.0 ──
const SYMBOLS = '\\.-^$*+?{}()|[]';
const kept = (c) => ({ text: `\\${c}`, end: 2 });

const CLASS = { d: '0-9', w: 'A-Za-z0-9_' }; // in XPath \d is any digit of Unicode and \w has no underscore
function escapeForXPath(c, inClass) {
  if (Object.hasOwn(CLASS, c)) return { text: inClass ? CLASS[c] : `[${CLASS[c]}]`, end: 2, set: true };
  if (c === 'D' || c === 'W') return inClass ? null : { text: `[^${CLASS[c.toLowerCase()]}]`, end: 2 };
  if (c === 's' || c === 'S') return { ...kept(c), set: true };
  if ('nrt'.includes(c) || SYMBOLS.includes(c)) return kept(c);
  return /[^A-Za-z0-9]/.test(c) ? { text: c, end: 2 } : null; // \/ is / there
}

const WORD = '\\p{L}\\p{M}\\p{N}\\p{S}_'; // without the underscore in the standard, with it in most programs
// for the `u` mode in which FHIRPath runs a pattern
function escapeFromXPath(c, inClass, rest) {
  if ('dDsS'.includes(c)) return { ...kept(c), set: true };
  if (c === 'w') return { text: inClass ? WORD : `[${WORD}]`, end: 2, set: true, unicode: true };
  if (c === 'W') return inClass ? null : { text: `[^${WORD}]`, end: 2, unicode: true };
  const category = /^\\[pP]\{[A-Z][a-z]?\}/.exec(rest)?.[0];
  if (category) return { text: category, end: category.length, set: true, unicode: true };
  if (c === '-') return { text: inClass ? '\\-' : '-', end: 2 };
  if ('nrt'.includes(c) || SYMBOLS.includes(c) || (!inClass && /[1-9b]/.test(c))) return kept(c);
  return /[^A-Za-z0-9]/.test(c) ? { text: c, end: 2 } : null;
}

/** The [class] that starts at `at`: { text, end, unicode }, or null. */
function classAt(pattern, at, escapeOf, strict) {
  let i = at + 1;
  let text = '[';
  let unicode = false;
  if (pattern[i] === '^') { text += '^'; i += 1; }
  const first = i;
  if (pattern[i] === ']') return null; // nothing, or anything
  const atom = (inRange) => {
    const c = pattern[i];
    if (c === undefined) return null;
    if (c === '\\') {
      const e = pattern[i + 1] === undefined ? null : escapeOf(pattern[i + 1], true, pattern.slice(i));
      if (!e) return null;
      i += e.end;
      unicode ||= !!e.unicode;
      return e;
    }
    if (c === '[' && strict) return null; // a class taken away from the class
    const bare = c === '-' && !inRange && ((i === first && pattern[i + 1] !== '-') || pattern[i + 1] === ']');
    i += 1;
    return { text: c === '[' || (c === '-' && !bare) ? `\\${c}` : c };
  };
  while (pattern[i] !== ']') {
    const from = atom(false);
    if (!from) return null;
    text += from.text;
    if (pattern[i] !== '-' || pattern[i + 1] === ']' || pattern[i + 1] === undefined) continue;
    i += 1;
    const to = atom(true);
    if (!to) return null;
    text += (from.set || to.set ? '\\-' : '-') + to.text; // beside \d a hyphen is a hyphen
  }
  return { text: `${text}]`, end: i + 1, unicode };
}

function rewrite(pattern, escapeOf, strict) {
  let out = '';
  let unicode = false;
  for (let i = 0; i < pattern.length;) {
    const c = pattern[i];
    const quantifier = c === '{' && /^\{\d+(,\d*)?\}/.exec(pattern.slice(i))?.[0];
    if (c === '\\' || c === '[') {
      const part = c === '[' ? classAt(pattern, i, escapeOf, strict) : pattern[i + 1] === undefined ? null : escapeOf(pattern[i + 1], false, pattern.slice(i));
      if (!part) return null;
      out += part.text;
      unicode ||= !!part.unicode;
      i = c === '[' ? part.end : i + part.end;
    } else if (quantifier) {
      out += quantifier;
      i += quantifier.length;
    } else if (c === '(' && pattern[i + 1] === '?') {
      // read, other groups are taken as many programs mean them; XPath 2.0 itself has none
      if (!(strict ? ':=!' : ':').includes(pattern[i + 2] ?? ' ')) return null;
      out += strict ? pattern.slice(i, i + 3) : c;
      i += 3;
    } else {
      out += '{}]'.includes(c) ? `\\${c}` : c;
      i += 1;
    }
  }
  return { text: out, unicode };
}

/** The pattern for `matches()`, or null where that has no such thing (look-ahead, \b, characters by number). */
export const xpathPattern = (pattern) => rewrite(pattern, escapeForXPath, false)?.text ?? null;

/** A pattern of `matches()` for FHIRPath: { text, plain: the builder's own pattern field reads it the same }, or null. */
export function patternFromXPath(pattern) {
  const made = rewrite(pattern, escapeFromXPath, true);
  try { return made && new RegExp(made.text, 'su') && { text: made.text, plain: !made.unicode }; } catch { return null; }
}
