// Base of the classes that each hold one R4 rule about an item (que-3, que-5, …) and the registry they add themselves to.
// The export leaves out what a rule forbids and the validator reports the same thing, so the rule is written once.
export class ItemInvariant {
  /** The item field the rule governs, as the export knows it. */
  field = '';
  severity = 'warning';
  /** @returns {boolean} whether the node holds the field where the rule forbids it */
  forbids() { return false; }
  /** @returns {boolean} whether the validator reports it (default: whenever the rule forbids it) */
  reported(node) { return this.forbids(node); }
  /** @returns {string} what the author is told */
  message() { return ''; }
}

class ItemInvariantRegistry {
  #list = [];

  register(invariant) { this.#list.push(invariant); return this; }

  /** @returns {boolean} whether a rule forbids the node's field, so the export leaves it out */
  forbids(node, field) { return this.#list.some((r) => r.field === field && r.forbids(node)); }

  /** @returns {{ severity: string, message: string }[]} the rules the node breaks */
  issues(node) { return this.#list.filter((r) => r.reported(node)).map((r) => ({ severity: r.severity, message: r.message(node) })); }
}

export const itemInvariants = new ItemInvariantRegistry();
