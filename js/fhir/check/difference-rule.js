// Base of the rules that explain a structural difference, and the registry they add themselves to.
export const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
export const urlTail = (url) => String(url).split('/').pop();

/** A reason a difference is harmless: 'normalised' (same meaning, written another way) or 'rule' (the target version does not allow it). */
export class DifferenceRule {
  kinds = [];
  category = 'normalised';
  reason = '';
  /** @param {{ kind: string, path: string, last: string, ext: string, entry: object, owner: object|null }} d */
  matches() { throw new Error('a rule says when it applies'); }
}

class RuleRegistry {
  #rules = [];
  register(rule) { this.#rules.push(rule); return this; }
  /** @returns {{ category: string, reason: string }|null} the first rule that explains the difference */
  explain(d) {
    const rule = this.#rules.find((r) => r.kinds.includes(d.kind) && r.matches(d));
    return rule ? { category: rule.category, reason: rule.reason } : null;
  }
}

export const differenceRules = new RuleRegistry();
