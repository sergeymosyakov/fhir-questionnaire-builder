// ── What an ODM file says, as a short hash: it tells whether a file was edited since it was exported ──
// Not a security check. Indentation and the order of attributes do not count; everything else does.

import { fingerprintOfValue } from '../stored-original.js';

export const ORIGINAL_ELEMENT = 'OriginalQuestionnaire';

// indentation: white space between elements, or a line break alone inside an empty one
const isLayout = (text, hasElements) => text.trim() === '' && (hasElements || text.includes('\n'));

function canonical(el) {
  const attributes = el.attributes.map((a) => [a.name, a.value]).sort(([a], [b]) => (a < b ? -1 : 1));
  const hasElements = el.children.length > 0;
  // only the element the original is read from: the first of its name in a MetaDataVersion
  const stored = el.localName === 'MetaDataVersion' ? el.children.find((c) => c.localName === ORIGINAL_ELEMENT) : undefined;
  const parts = el.parts
    .filter((p) => (typeof p === 'string' ? !isLayout(p, hasElements) : p !== stored))
    .map((p) => (typeof p === 'string' ? p.replace(/\r\n?/g, '\n') : canonical(p)));
  return [el.name, attributes, parts];
}

/** The fingerprint of a parsed XML tree (see ./xml.js), the stored original left out. */
export const fingerprintOf = (root) => fingerprintOfValue(canonical(root));
