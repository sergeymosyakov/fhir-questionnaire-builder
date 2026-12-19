export { applyTip, makeCollapsible } from '../section.js';

export function parseStyle(s) {
  return {
    bold:   /font-weight\s*:\s*bold/i.test(s),
    italic: /font-style\s*:\s*italic/i.test(s),
    color:  (s.match(/(?:^|;)\s*color\s*:\s*([^;]+)/i) || [])[1]?.trim() || '',
  };
}

/** Sets or clears bold/italic/color in a CSS string and keeps every other declaration. color: undefined = leave as is, '' = remove. */
export function updateStyle(css, { bold, italic, color }) {
  const decls = (css || '').split(';').map(d => d.trim()).filter(Boolean)
    .filter(d => !/^font-weight\s*:\s*bold$/i.test(d) && !/^font-style\s*:\s*italic$/i.test(d) && (color === undefined || !/^color\s*:/i.test(d)));
  if (bold)   decls.push('font-weight: bold');
  if (italic) decls.push('font-style: italic');
  if (color)  decls.push('color: ' + color);
  return decls.join('; ');
}

export function makeSectionHdr(title, tipTitle, tipBody, tipFhir, tipSpec) {
  const hdr = document.createElement('div');
  hdr.className = 'expr-section-hdr';
  const label = document.createElement('span');
  label.textContent = title;
  hdr.appendChild(label);
  hdr.dataset.tipTitle = tipTitle;
  hdr.dataset.tipBody  = tipBody;
  hdr.dataset.tipFhir  = tipFhir;
  hdr.dataset.tipSpec  = tipSpec;
  return hdr;
}
