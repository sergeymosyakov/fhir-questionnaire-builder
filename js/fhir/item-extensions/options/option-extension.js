// Base of the classes that each read and write one extension of an answer option, and the registry they add themselves to.
// What the options carry is kept on the item node as a map from the option's code to the value.
export class OptionExtension {
  /** The URLs it reads (older ones too); the first is the one it writes. */
  urls = [];
  /** The node property holding the map. */
  prop = '';
  /** Older files put it on the option's valueCoding too. */
  alsoOnCoding = false;
  /** @returns {*} the value of an extension entry, undefined when it holds none */
  take() { return undefined; }
  /** @returns {object|null} the extension entry for a value */
  entry() { return null; }
  /** @returns {*} the value the node holds for the option, undefined when none */
  has() { return undefined; }
}

const codeOf = (opt) => (opt.valueCoding
  ? opt.valueCoding.code || opt.valueCoding.display || ''
  : String(opt.valueString ?? opt.valueInteger ?? ''));

class OptionExtensionRegistry {
  #list = [];

  register(extension) { this.#list.push(extension); return this; }

  /** Gives the node what the item's answer options carry. */
  read(fhirItem, node) {
    for (const ext of this.#list) {
      const map = Object.create(null); // a code like "__proto__" must be an own key
      for (const opt of fhirItem.answerOption || []) {
        const code = codeOf(opt);
        const found = (opt.extension || []).find((e) => ext.urls.includes(e.url))
          || (ext.alsoOnCoding ? (opt.valueCoding?.extension || []).find((e) => ext.urls.includes(e.url)) : undefined);
        const value = found && ext.take(found);
        if (value !== undefined && code) map[code] = value;
      }
      if (Object.keys(map).length) node[ext.prop] = map;
    }
  }

  /**
   * Rewrites what the node's maps changed on an exported option (`optOut`, a shallow copy of the imported one).
   * A value nobody touched leaves the option as written: options may share a code, or carry shapes the maps do not hold.
   */
  apply(node, key, optOut) {
    const imported = {};
    this.read({ answerOption: node._rawAnswerOptions }, imported);
    const own = (map) => (map && Object.hasOwn(map, key) ? map[key] : undefined); // a code named "constructor" is not an inherited property
    for (const ext of this.#list) {
      const value = own(node[ext.prop]);
      if (JSON.stringify(value) === JSON.stringify(own(imported[ext.prop]))) {
        // an older URL is still brought up to date
        if (optOut.extension) optOut.extension = optOut.extension.map((e) => (ext.urls.includes(e.url) ? { ...e, url: ext.urls[0] } : e));
        continue;
      }
      const others = (list) => (list || []).filter((e) => !ext.urls.includes(e.url));
      const extensions = [...others(optOut.extension), ...(ext.has(value) ? [ext.entry(value)] : [])];
      if (extensions.length) optOut.extension = extensions; else delete optOut.extension;
      if (ext.alsoOnCoding && optOut.valueCoding?.extension) {
        const { extension, ...coding } = optOut.valueCoding;
        const left = others(extension);
        optOut.valueCoding = left.length ? { ...coding, extension: left } : coding;
      }
    }
  }
}

export const optionExtensions = new OptionExtensionRegistry();
