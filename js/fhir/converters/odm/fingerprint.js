// ── What an ODM file says, as a short hash: it tells whether a file was edited since it was exported ──
// Not a security check. Indentation and the order of attributes do not count; everything else does.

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

// cyrb53: a 53-bit string hash
function hash(text) {
  let a = 0xdeadbeef; let b = 0x41c6ce57;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    a = Math.imul(a ^ c, 2654435761);
    b = Math.imul(b ^ c, 1597334677);
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return (4294967296 * (2097151 & b) + (a >>> 0)).toString(16);
}

/** The fingerprint of a parsed XML tree (see ./xml.js), the stored original left out. */
export const fingerprintOf = (root) => hash(JSON.stringify(canonical(root)));
