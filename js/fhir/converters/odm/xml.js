// ── A small XML reader: parseXml(text) → the root element, with the parts of the DOM the ODM parser uses ──
// No DOM and no DTD: a DOCTYPE is refused and only the five predefined and the numeric character references are read,
// so a file cannot define entities (no external or recursive expansion). Throws an Error for text that is not well-formed XML.

const ENTITY = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" };
const NAME = /^[A-Za-z_:][\w:.-]*$/;

function decode(s) {
  return s.replace(/&(#x[0-9A-Fa-f]+|#\d+|\w+);/g, (m, ref) => {
    if (ref[0] === '#') {
      const code = ref[1] === 'x' ? parseInt(ref.slice(2), 16) : Number(ref.slice(1));
      if (!Number.isInteger(code) || code < 0 || code > 0x10FFFF) throw new Error('The file is not valid XML.');
      return String.fromCodePoint(code);
    }
    if (!Object.hasOwn(ENTITY, ref)) throw new Error('The file is not valid XML (an entity that is not predefined).');
    return ENTITY[ref];
  });
}

class XmlElement {
  constructor(name) {
    this.name = name;
    this.localName = name.includes(':') ? name.slice(name.indexOf(':') + 1) : name;
    this.attributes = []; // { name, value } in file order
    this.parts = []; // strings and child elements in file order
  }
  get children() { return this.parts.filter((p) => p instanceof XmlElement); }
  get textContent() { return this.parts.map((p) => (p instanceof XmlElement ? p.textContent : p)).join(''); }
  hasAttribute(name) { return this.attributes.some((a) => a.name === name); }
  getAttribute(name) { return this.attributes.find((a) => a.name === name)?.value ?? null; }
}

export function parseXml(input) {
  const text = String(input ?? '').replace(/^\uFEFF/, '');
  const bad = () => new Error('The file is not valid XML.');
  const stack = [];
  let root = null;
  let i = 0;
  const addText = (s) => {
    if (!s) return;
    if (stack.length) stack.at(-1).parts.push(s);
    else if (s.trim()) throw bad(); // text outside the root element
  };
  while (i < text.length) {
    const lt = text.indexOf('<', i);
    if (lt < 0) { addText(decode(text.slice(i))); break; }
    addText(decode(text.slice(i, lt)));
    if (text.startsWith('<!--', lt)) { const e = text.indexOf('-->', lt + 4); if (e < 0) throw bad(); i = e + 3; }
    else if (text.startsWith('<![CDATA[', lt)) { const e = text.indexOf(']]>', lt + 9); if (e < 0 || !stack.length) throw bad(); stack.at(-1).parts.push(text.slice(lt + 9, e)); i = e + 3; }
    else if (text.startsWith('<?', lt)) { const e = text.indexOf('?>', lt + 2); if (e < 0) throw bad(); i = e + 2; }
    else if (text.startsWith('<!', lt)) throw new Error('The file has a DOCTYPE, which is not accepted.');
    else if (text.startsWith('</', lt)) {
      const e = text.indexOf('>', lt);
      if (e < 0) throw bad();
      const name = text.slice(lt + 2, e).trim();
      if (!stack.length || stack.at(-1).name !== name) throw bad();
      stack.pop();
      i = e + 1;
    } else {
      const m = /^<([^\s/>]+)((?:\s+[^\s=/>]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>/.exec(text.slice(lt, lt + 65536));
      if (!m || !NAME.test(m[1])) throw bad();
      const el = new XmlElement(m[1]);
      for (const a of m[2].matchAll(/([^\s=/>]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) {
        if (el.hasAttribute(a[1])) throw bad();
        el.attributes.push({ name: a[1], value: decode(a[2] ?? a[3]) });
      }
      if (stack.length) stack.at(-1).parts.push(el);
      else if (root) throw bad(); // a second root element
      else root = el;
      if (!m[3]) stack.push(el);
      i = lt + m[0].length;
    }
  }
  if (!root || stack.length) throw bad();
  return root;
}
