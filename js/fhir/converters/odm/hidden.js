// ── A hidden question in ODM: a collection exception that always holds, `true()`, or `true() or (…)` when it has a condition as well ──
import { FHIR } from '../../urls/fhir.js';
import { tiedTo, untied } from './xpath.js';
import { isFhirPath, isXPath, xpathOf } from './expression.js';

export const HIDDEN_URLS = [FHIR.hidden, FHIR.hiddenSdc];
export const isHidden = (node) => (node.extension || []).some((e) => HIDDEN_URLS.includes(e?.url) && e.valueBoolean === true);

const ALWAYS = 'true()';
const lineEnd = (text) => (text.includes('//') ? '\n' : ''); // a comment must not swallow the bracket

/** Does every bracket opened in it close in it? Texts in quotes do not count. */
function closes(text, quotes) {
  let depth = 0;
  for (const c of text.replace(quotes, '')) if (c === '(') depth += 1; else if (c === ')' && (depth -= 1) < 0) return false;
  return depth === 0;
}
const inside = (text, wrapped, quotes) => { const rest = wrapped.exec(text)?.[1]?.trim(); return rest && closes(rest, quotes) ? rest : null; };
const xpathInside = (text) => inside(text, /^\s*true\s*\(\s*\)\s*or\s*\(([^]*)\)\s*$/, /'[^']*'|"[^"]*"/g);
const fhirPathInside = (text) => inside(text, /^\s*true or \(([^]*)\)\s*$/, /'(?:[^'\\]|\\[^])*'|`[^`]*`|\/\*[^]*?\*\/|\/\/[^\n]*/g);

/** The formal expressions of a condition, as they are for a hidden question. Other languages cannot say it. */
export function hiding(formal) {
  const xpath = xpathOf({ formal });
  const own = formal.find(isFhirPath);
  const out = xpath ? formal.filter(isXPath).map((f) => ({ ...f, text: `true() or (${f.text})` })) : [{ context: 'XPath', text: ALWAYS }];
  const [{ text }] = out;
  if (!own) return out;
  const twin = untied(own.text, xpath?.text);
  const said = `true or (${twin.text}${lineEnd(twin.text)})`;
  if (!twin.marked) out.push({ ...own, text: xpath ? said : tiedTo(text, said) });
  else if (twin.holds) out.push({ ...own, text: tiedTo(text, said) });
  return out;
}

/** { rest } when the condition hides its question (`rest`: the condition it has as well, or null), else null. */
export function unhidden(def) {
  const xpath = xpathOf(def);
  const own = def.formal.find(isFhirPath);
  if (!xpath) return own?.text.trim() === 'true' ? { rest: null } : null;
  const twin = own && untied(own.text, xpath.text);
  const shown = twin && (twin.holds || !twin.marked) ? fhirPathInside(twin.text) : null;
  const withFormal = (formal) => ({ rest: { ...def, formal } });
  if (/^\s*true\s*\(\s*\)\s*$/.test(xpath.text)) return shown && twin.holds ? withFormal([{ ...own, text: shown }]) : { rest: null };
  const rest = xpathInside(xpath.text);
  if (!rest) return null;
  return withFormal([{ ...xpath, text: rest }, ...(shown ? [{ ...own, text: twin.marked ? tiedTo(rest, shown) : shown }] : [])]);
}
