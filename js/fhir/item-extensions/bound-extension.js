// A min/max value bound: a number, or a date/dateTime/time written with the key its item type uses.
import { ItemExtension } from './item-extension.js';

// Item type → the only value[x] key a bound may use for it.
export const TEMPORAL_BOUND_KEY = { date: 'valueDate', dateTime: 'valueDateTime', time: 'valueTime' };
const isNumericBound = (e) => e.valueDecimal !== undefined || e.valueInteger !== undefined;
const isTemporalBound = (e, item) => {
  const k = TEMPORAL_BOUND_KEY[item?.type];
  return !!k && e[k] !== undefined;
};

export class BoundExtension extends ItemExtension {
  /** Node properties: the number, whether it was a decimal, and the raw temporal value. */
  prop = '';
  typeProp = '';
  rawProp = '';

  canRead(node) { return node.type !== 'group'; }
  consumed(e, fhirItem) { return isNumericBound(e) || isTemporalBound(e, fhirItem); }

  read([ext], node, fhirItem) {
    const v = ext.valueDecimal ?? ext.valueInteger;
    if (v !== undefined) {
      node[this.prop] = v;
      node[this.typeProp] = ext.valueDecimal !== undefined ? 'valueDecimal' : 'valueInteger';
    } else if (isTemporalBound(ext, fhirItem)) node[this.rawProp] = { [TEMPORAL_BOUND_KEY[fhirItem.type]]: ext[TEMPORAL_BOUND_KEY[fhirItem.type]] };
  }

  write(node) {
    const val = node[this.prop];
    const url = this.urls[0];
    if (val !== undefined) return [{ url, [Number.isInteger(val) && node[this.typeProp] !== 'valueDecimal' ? 'valueInteger' : 'valueDecimal']: val }];
    const key = TEMPORAL_BOUND_KEY[node.itemType];
    const raw = node[this.rawProp];
    return raw && raw[key] !== undefined ? [{ url, [key]: raw[key] }] : [];
  }
}
