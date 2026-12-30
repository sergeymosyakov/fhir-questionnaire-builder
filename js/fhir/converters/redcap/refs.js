// ── Questions named in FHIR content: renaming them wherever they are named ──
import { quotedId } from '../formula/text.js';

const ID_IN_PATH = /(linkId\s*=\s*)'((?:[^'\\]|\\.)*)'/g;
/** A FHIRPath with its questions named by `rename(linkId)`; undefined keeps a name. */
export const renamePath = (text, rename) => text.replace(ID_IN_PATH, (all, before, id) => { const next = rename(id.replace(/\\(.)/g, '$1')); return next === undefined ? all : `${before}'${quotedId(next)}'`; });

/** A copy of FHIR content with its questions renamed: linkId, enableWhen and expressions. */
export function renameIds(value, rename) {
  const walk = (v, key) => {
    if (Array.isArray(v)) return v.map((x) => walk(x, key));
    if (v && typeof v === 'object') {
      if (v.url === 'expression' && typeof v.valueString === 'string') return { ...v, valueString: renamePath(v.valueString, rename) }; // of a rule
      return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, walk(x, k)]));
    }
    if (typeof v !== 'string') return v;
    return key === 'expression' ? renamePath(v, rename) : key === 'question' || key === 'linkId' ? rename(v) ?? v : v;
  };
  return walk(value);
}

/** Every item of a tree, parents first. */
export const allItems = (items) => (items ?? []).flatMap((i) => [i, ...allItems(i.item)]);
