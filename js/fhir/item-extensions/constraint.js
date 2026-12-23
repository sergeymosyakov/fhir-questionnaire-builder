// questionnaire-constraint: FHIRPath rules on an item; a group shown by "any child answered" is written as a generated one.
import { ItemExtension, itemExtensions } from './item-extension.js';
import { FHIR } from '../urls/fhir.js';
import { ITLH_KEY_GROUP_OR } from '../../utils.js';

const rule = (c) => ({
  url: FHIR.constraint,
  extension: [
    ...(c.key      ? [{ url: 'key',      valueId:   c.key }]      : []),
    ...(c.severity ? [{ url: 'severity', valueCode: c.severity }] : []),
    { url: 'expression', valueString: c.expression },
    ...(c.human    ? [{ url: 'human',    valueString: c.human }]  : []),
    ...(c._extra || []), // requirements, location, xpath
  ],
});
const RULE_PARTS = new Set(['key', 'severity', 'expression', 'human']);
const quoted = (id) => id.replace(/\\/g, '\\\\').replace(/'/g, "\\'");

class Constraint extends ItemExtension {
  repeats = true;
  urls = [FHIR.constraint];

  // a rule without a FHIRPath (xpath only) cannot be edited here: it stays in pass-through
  consumed(entry) { return !!entry.extension?.some((e) => (e.url === 'expression' && e.valueString) || (e.url === 'key' && e.valueId === ITLH_KEY_GROUP_OR)); }

  read(matches, node) {
    let orGroup = false;
    node.constraint = matches.map((ext) => {
      const extra = (ext.extension || []).filter((e) => !RULE_PARTS.has(e.url));
      return {
        key:        ext.extension?.find((e) => e.url === 'key')?.valueId || '',
        expression: ext.extension?.find((e) => e.url === 'expression')?.valueString || '',
        human:      ext.extension?.find((e) => e.url === 'human')?.valueString || '',
        severity:   ext.extension?.find((e) => e.url === 'severity')?.valueCode || 'error',
        ...(extra.length ? { _extra: JSON.parse(JSON.stringify(extra)) } : {}),
      };
    }).filter((c) => {
      if (c.key === ITLH_KEY_GROUP_OR) { orGroup = true; return false; }
      return c.expression;
    });
    if (orGroup && node.type === 'group') node.logicWithParent = 'OR';
  }

  write(node) {
    const out = (node.constraint || []).filter((c) => c.key !== ITLH_KEY_GROUP_OR && c.expression).map(rule);
    if (node.type === 'group' && node.logicWithParent === 'OR' && node.children.length > 0) {
      const expression = node.children.map((c) => `%resource.repeat(item).where(linkId='${quoted(c.id)}').answer.exists()`).join(' or ');
      out.push({
        url: FHIR.constraint,
        extension: [
          { url: 'key',        valueId:     ITLH_KEY_GROUP_OR },
          { url: 'severity',   valueCode:   'error' },
          { url: 'human',      valueString: 'At least one item in this group must be completed' },
          { url: 'expression', valueString: expression },
        ],
      });
    }
    return out;
  }
}

itemExtensions.register(new Constraint());
