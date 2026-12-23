// Base of the classes that each read and write one Questionnaire.item extension, and the registry they add themselves to.
const entriesOf = (fhirItem, target) => (target === '_text' ? fhirItem._text?.extension : fhirItem.extension) || [];

export class ItemExtension {
  /** The URLs it reads (older ones too); the first is the one it writes. */
  urls = [];
  /** Where on the item it lives: 'extension', or '_text' for the extensions of item.text. */
  target = 'extension';
  /** Whether an item may carry it more than once (0..*). */
  repeats = false;
  /** URLs of kept entries that are obsolete once this one writes. */
  supersedes = [];
  /** Whether an imported item gives this extension to the node (node: the builder node, built from the item). */
  canRead() { return true; }
  /** Whether the node writes this extension. */
  canWrite() { return true; }
  /** @param {object[]} matches the item's entries with these URLs, in file order */
  read() {}
  /** @returns {object[]} the extension entries the node writes */
  write() { return []; }
  /** @returns {boolean} false when the importer does not take this entry, so it stays in pass-through */
  consumed() { return true; }
  /** @returns {string|null} what the builder node will lose or change in the export under the FHIR version */
  warning() { return null; }
  /** Repairs the exported item in place so the FHIR version accepts it. */
  enforce() {}
}

class ItemExtensionRegistry {
  #list = [];
  #known = new Set();

  /** Registration order is the order the extensions are written in. */
  register(extension) {
    this.#list.push(extension);
    if (extension.target === 'extension') extension.urls.forEach((u) => this.#known.add(u));
    return this;
  }

  /** Gives the node every extension the item carries. */
  read(fhirItem, node) {
    for (const ext of this.#list) {
      if (!ext.canRead(node, fhirItem)) continue;
      const matches = entriesOf(fhirItem, ext.target).filter((e) => ext.urls.includes(e.url));
      if (matches.length) ext.read(matches, node, fhirItem);
    }
  }

  /** @returns {{ extension: object[], _text: object[] }} what the node writes, by place on the item */
  write(node) {
    const out = { extension: [], _text: [] };
    for (const ext of this.#list) if (ext.canWrite(node)) out[ext.target].push(...ext.write(node));
    return out;
  }

  /** An extension the builder neither reads nor keeps in a field is passed through untouched. */
  isPassThrough(entry, fhirItem, node) {
    if (!this.#known.has(entry.url)) return true;
    const takers = this.#list.filter((ext) => ext.target === 'extension' && ext.urls.includes(entry.url) && (!node || ext.canRead(node, fhirItem)));
    return !takers.length || takers.some((ext) => !ext.consumed(entry, fhirItem));
  }

  /** Kept entries that still go out: a one-per-item extension the node now writes itself replaces the kept one. */
  keptBeside(kept, written, node) {
    const taken = new Set(written.flatMap((w) => this.#list.filter((ext) => !ext.repeats && ext.target === 'extension' && ext.urls.includes(w.url)).flatMap((ext) => ext.urls)));
    this.#list.forEach((ext) => { if (ext.canWrite(node)) ext.supersedes.forEach((u) => taken.add(u)); });
    return kept.filter((e) => !taken.has(e.url));
  }

  warnings(node, version) { return this.#list.map((ext) => ext.warning(node, version)).filter(Boolean); }

  /** Repairs every item of an exported Questionnaire (in place) for the version. */
  enforce(questionnaire, version) {
    const walk = (items) => (items || []).forEach((item) => { this.#list.forEach((ext) => ext.enforce(item, version)); walk(item.item); });
    walk(questionnaire?.item);
    return questionnaire;
  }
}

export const itemExtensions = new ItemExtensionRegistry();
export const findExtension = (item, url) => (item.extension || []).find((e) => e.url === url);
export const dropExtension = (item, url) => {
  if (!item.extension) return;
  item.extension = item.extension.filter((e) => e.url !== url);
  if (!item.extension.length) delete item.extension;
};
