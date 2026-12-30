// ── A pattern of the builder (JavaScript) in the regular expressions of XPath 2.0 ──
const CLASS = { d: '0-9', w: 'A-Za-z0-9_' }; // in XPath \d is any digit of Unicode and \w has no underscore
/** The pattern for `matches()`, or null where that has no such thing (look-ahead, \b, characters by number). */
export function xpathPattern(pattern) {
  let out = '';
  let inClass = false;
  for (let i = 0; i < pattern.length; i++) {
    const c = pattern[i];
    const next = pattern[i + 1];
    if (c === '\\') {
      i += 1;
      if (Object.hasOwn(CLASS, next)) out += inClass ? CLASS[next] : `[${CLASS[next]}]`;
      else if ('DW'.includes(next)) { if (inClass) return null; out += `[^${CLASS[next.toLowerCase()]}]`; }
      else if ('sSnrt\\.-^$*+?{}()|[]'.includes(next)) out += c + next;
      else if (/[^A-Za-z0-9]/.test(next)) out += next; // \/ is / there
      else return null;
    } else if (inClass) {
      if (c === ']') inClass = false;
      out += c === '[' ? '\\[' : c;
    } else if (c === '[') {
      if (/^\[\^?\]/.test(pattern.slice(i))) return null; // nothing, or anything
      inClass = true;
      out += c;
      if (next === '^') { out += next; i += 1; }
    } else if (c === '(' && next === '?') {
      if (pattern[i + 2] !== ':') return null;
      out += c;
      i += 2;
    } else out += c;
  }
  return out;
}
