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

const codeOf = (opt) => opt.valueCoding.code || opt.valueCoding.display || '';

class OptionExtensionRegistry {
  #list = [];

  register(extension) { this.#list.push(extension); return this; }

  /** Gives the node what the item's answer options carry. */
  read(fhirItem, node) {
    for (const ext of this.#list) {
      const map = Object.create(null); // a code like "__proto__" must be an own key
      for (const opt of fhirItem.answerOption || []) {
        if (!opt.valueCoding) continue;
        const code = codeOf(opt);
        const found = (opt.extension || []).find((e) => ext.urls.includes(e.url))
          || (ext.alsoOnCoding ? (opt.valueCoding.extension || []).find((e) => ext.urls.includes(e.url)) : undefined);
        const value = found && ext.take(found);
        if (value !== undefined && code) map[code] = value;
      }
      if (Object.keys(map).length) node[ext.prop] = map;
    }
  }

  /** @returns {boolean} whether the registry manages this URL on an option (the rest stays as it was) */
  manages(url) { return this.#list.some((ext) => ext.urls.includes(url)); }

  /** @returns {object[]} the extension entries the node writes on the option with this key */
  write(node, key) {
    return this.#list.flatMap((ext) => {
      const map = node[ext.prop];
      const value = map && Object.hasOwn(map, key) ? map[key] : undefined; // a code named "constructor" is not an inherited property
      return ext.has(value) ? [ext.entry(value)] : [];
    });
  }
}

export const optionExtensions = new OptionExtensionRegistry();
