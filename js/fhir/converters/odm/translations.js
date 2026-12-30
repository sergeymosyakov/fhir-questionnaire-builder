// ── Translations of a FHIR text (its `_text`, `_valueString` or `_display`) as [{ lang, text }] ──
import { FHIR } from '../../urls/fhir.js';

export function translationsIn(element) {
  const out = [];
  for (const e of element?.extension || []) {
    if (e.url !== FHIR.translation) continue;
    const lang = e.extension?.find((x) => x.url === 'lang')?.valueCode;
    const content = e.extension?.find((x) => x.url === 'content')?.valueString;
    if (typeof lang === 'string' && lang && content != null) out.push({ lang, text: String(content) });
  }
  return out;
}
