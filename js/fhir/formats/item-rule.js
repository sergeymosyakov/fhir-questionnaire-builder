// A constraint a FHIR version puts on a Questionnaire item: what to tell the author, and how to repair the exported item. Rules register themselves.
export const findExtension = (item, url) => (item.extension || []).find((e) => e.url === url);
export const dropExtension = (item, url) => {
  if (!item.extension) return;
  item.extension = item.extension.filter((e) => e.url !== url);
  if (!item.extension.length) delete item.extension;
};

export class ItemRule {
  /** Format ids ('R4', 'R4B', 'R5') this rule belongs to. */
  versions = [];
  /** @returns {string|null} what the builder node will lose or change in the export under the version, null when nothing */
  warning() { return null; }
  /** Repairs an exported item in place so the version accepts it. */
  enforce() {}
}

class ItemRuleRegistry {
  #rules = [];
  register(rule) { this.#rules.push(rule); return this; }
  #of(version) { return this.#rules.filter((r) => r.versions.includes(version)); }

  /** @returns {string[]} warnings for one builder node under the version */
  warnings(node, version) { return this.#of(version).map((r) => r.warning(node, version)).filter(Boolean); }

  /** Repairs every item of an exported Questionnaire (in place) under the version. */
  enforce(questionnaire, version) {
    const rules = this.#of(version);
    const walk = (items) => (items || []).forEach((item) => { rules.forEach((r) => r.enforce(item)); walk(item.item); });
    walk(questionnaire?.item);
    return questionnaire;
  }
}

export const itemRules = new ItemRuleRegistry();
