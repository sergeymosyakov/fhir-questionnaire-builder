// ── Patterns of the builder (JavaScript) ⇄ those of `matches()` in XPath 2.0 and of `regex()` in ODK ──
import { compileRegex } from '../../safe-regex.js';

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

// `regex()` of ODK knows what JavaScript does, but for a few escapes
function escapeInOdk(c, inClass, rest) {
  if ('dDwWsS'.includes(c)) return { ...kept(c), set: true };
  if (!inClass && /[bB1-9]/.test(c)) return kept(c);
  const byNumber = /^\\(?:u[0-9a-fA-F]{4}|x[0-9a-fA-F]{2}|[pP]\{[A-Z][a-z]?\}|k<\w+>)/.exec(rest)?.[0];
  if (byNumber) return { text: byNumber, end: byNumber.length, set: /[pP]/.test(byNumber[1]) };
  if (c === '-') return { text: inClass ? '\\-' : '-', end: 2 };
  if ('nrtf'.includes(c) || SYMBOLS.includes(c)) return kept(c);
  return /[^A-Za-z0-9]/.test(c) ? { text: c, end: 2 } : null;
}

// `groups`: what may follow `(?`, kept as it is (none: groups are plain ones); `nested`: a `[` inside a class is a character
const FOR_XPATH = { groups: '', nested: true };
const FROM_XPATH = { groups: ':=!', nested: false };
const IN_ODK = { groups: ':=!<', nested: true, joined: true }; // `joined`: && inside a class is an operator there

/** The [class] that starts at `at`: { text, end, unicode }, or null. */
function classAt(pattern, at, escapeOf, { nested, joined }) {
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
    if (c === '[' && !nested) return null; // a class taken away from the class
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
  if (joined && text.includes('&&')) return null; // `\&\&` too: an escape is not kept
  return { text: `${text}]`, end: i + 1, unicode };
}

function rewrite(pattern, escapeOf, dialect) {
  let out = '';
  let unicode = false;
  for (let i = 0; i < pattern.length;) {
    const c = pattern[i];
    const quantifier = c === '{' && /^\{\d+(,\d*)?\}/.exec(pattern.slice(i))?.[0];
    if (c === '\\' || c === '[') {
      const part = c === '[' ? classAt(pattern, i, escapeOf, dialect) : pattern[i + 1] === undefined ? null : escapeOf(pattern[i + 1], false, pattern.slice(i));
      if (!part) return null;
      out += part.text;
      unicode ||= !!part.unicode;
      i = c === '[' ? part.end : i + part.end;
    } else if (quantifier) {
      out += quantifier;
      i += quantifier.length;
    } else if (c === '(' && pattern[i + 1] === '?') {
      // read, other groups are taken as many programs mean them; XPath 2.0 itself has none
      if (!(dialect.groups || ':').includes(pattern[i + 2] ?? ' ')) return null;
      out += dialect.groups ? pattern.slice(i, i + 3) : c;
      i += 3;
    } else {
      out += '{}]'.includes(c) ? `\\${c}` : c;
      i += 1;
    }
  }
  return { text: out, unicode };
}

/** The pattern for `matches()`, or null where that has no such thing (look-ahead, \b, characters by number). */
export const xpathPattern = (pattern) => rewrite(pattern, escapeForXPath, FOR_XPATH)?.text ?? null;

/** A pattern of `matches()` for FHIRPath: { text, plain: the builder's own pattern field reads it the same }, or null. */
export function patternFromXPath(pattern) {
  const made = rewrite(pattern, escapeFromXPath, FROM_XPATH);
  try { return made && new RegExp(made.text, 'su') && { text: made.text, plain: !made.unicode }; } catch { return null; }
}

const ANY = '[\\s\\S]*';
/** What of a pattern lies outside its groups, classes and escapes: every other character is a blank. */
function outside(pattern) {
  let depth = 0;
  return pattern.replace(/\\[^]|\[(?:\\[^]|[^\]\\])*\]|[^]/g, (part) => {
    if (part === ')') depth -= 1;
    const text = depth === 0 && part.length === 1 ? part : ' '.repeat(part.length);
    if (part === '(') depth += 1;
    return text;
  });
}

/** A pattern the builder looks for anywhere in the text, for `regex()` of ODK, which reads the whole text; null where that has no such thing.
 *  `lines`: the text may have several and `.` stands for a line break too; `flags`: a leading (?i) is kept. */
export function wholePattern(pattern, { lines = false, flags = false } = {}) {
  if (typeof pattern !== 'string') return null;
  const flag = flags && pattern.startsWith('(?i)') ? '(?i)' : ''; // of an imported pattern: only ODK knows it
  const body = pattern.slice(flag.length);
  let text = compileRegex(body) && rewrite(body, escapeInOdk, IN_ODK)?.text;
  if (!text) return null;
  if (lines) text = text.replace(/\\[^]|\[(?:\\[^]|[^\]\\])*\]|\./g, (part) => (part === '.' ? '[\\s\\S]' : part));
  const bare = outside(text);
  if (bare.includes('|')) return `${flag}${ANY}(?:${text})${ANY}`;
  const [start, end] = [bare.startsWith('^'), bare.endsWith('$')];
  return `${flag}${start ? '' : ANY}${text.slice(start ? 1 : 0, end ? -1 : undefined)}${end ? '' : ANY}`;
}

/** `wholePattern()` read back: a pattern of `regex()` for `matches()` of FHIRPath, or null. */
export function patternOfWhole(pattern) {
  let text = rewrite(pattern, escapeInOdk, IN_ODK)?.text;
  if (text === undefined) return null;
  const open = !outside(text).includes('|'); // of `x*a|b` the first part belongs to one side only
  const [start, end] = [open && text.startsWith(ANY), open && text.length > ANY.length && text.endsWith(ANY)];
  if (start || end) text = text.slice(start ? ANY.length : 0, end ? -ANY.length : undefined);
  const bare = outside(text);
  if (bare.includes('|')) text = `(?:${text})`;
  const made = `${start || bare.startsWith('^') ? '' : '^'}${text}${end || bare.endsWith('$') ? '' : '$'}`;
  try { new RegExp(made, 'su'); return made; } catch { return null; }
}
