// ── Languages of XLSForm translation columns (`label::French (fr)`) ──

const NAMES = {
  english: 'en', french: 'fr', spanish: 'es', german: 'de', italian: 'it', portuguese: 'pt', dutch: 'nl', russian: 'ru', arabic: 'ar', chinese: 'zh',
  japanese: 'ja', korean: 'ko', hindi: 'hi', bengali: 'bn', urdu: 'ur', swahili: 'sw', turkish: 'tr', polish: 'pl', ukrainian: 'uk', vietnamese: 'vi',
  indonesian: 'id', thai: 'th', greek: 'el', hebrew: 'he', persian: 'fa', amharic: 'am', nepali: 'ne', tagalog: 'tl', swedish: 'sv', romanian: 'ro',
};
const CODE = /^[A-Za-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$/;
const norm = (c) => { const [primary, ...rest] = c.split('-'); return [primary.toLowerCase(), ...rest].join('-'); };

/** BCP 47 code of the language named after `::` in a column: `(fr)` in brackets, a code on its own (`fr`, `pt-BR`), or a common language name; null when it says none. */
export function langCode(suffix) {
  const t = String(suffix || '').trim();
  const bracket = /\(([A-Za-z]{2,3}(?:-[A-Za-z0-9]{2,8})*)\)\s*$/.exec(t);
  if (bracket) return norm(bracket[1]);
  if (CODE.test(t)) return norm(t);
  const key = t.toLowerCase();
  return Object.hasOwn(NAMES, key) ? NAMES[key] : null; // a name like "constructor" is no language
}

/** `label::French (fr)` → { base: 'label', suffix: 'French (fr)', code: 'fr' }; null for a plain column. */
export function langColumn(col) {
  const at = String(col).indexOf('::');
  if (at < 0) return null;
  const suffix = col.slice(at + 2);
  return { base: col.slice(0, at).toLowerCase(), suffix, code: langCode(suffix) };
}
