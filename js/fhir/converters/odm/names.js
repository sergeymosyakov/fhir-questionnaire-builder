// ── The questions of an ODM file under the names they have in the original ──
import { APP_URL } from '../../urls/app.js';
import { allItems } from '../redcap/refs.js';
import { isHelp } from '../help-item.js';
import { renameLinkIds } from './xpath.js';

const DEFINED = ['item', 'itemgroup', 'formdef'].map((name) => APP_URL.odmNs + name);
const WITH_FORMULAS = ['method', 'condition', 'rangechecks'].map((name) => APP_URL.odmNs + name);
const parsed = (e) => { try { return JSON.parse(e.valueString); } catch { return null; } };
/** What the file says of an item: { kind, oid, name, … }, or null for what is no definition of its own. */
export const definitionIn = (item) => { const e = item.extension?.find((x) => DEFINED.includes(x.url)); return e ? { kind: e.url, ...parsed(e) } : null; };

const definitionsIn = (q) => new Map(allItems(q.item).flatMap((item) => { const d = definitionIn(item); return d ? [[d.oid, d]] : []; }));

/** OID → linkId of the original, or for what the export added the OID it had. A definition that got another OID is known by its name. */
export function originalIds(q, names, baseline) {
  const ids = new Map([...names].map(([linkId, oid]) => [oid, linkId]));
  if (!baseline) return ids;
  const [now, then] = [q, baseline].map(definitionsIn);
  const only = (map, other) => { const out = new Map(); for (const [oid, d] of map) if (!other.has(oid)) { const key = JSON.stringify([d.kind, d.name]); out.set(key, [...(out.get(key) ?? []), oid]); } return out; };
  const [fresh, gone] = [only(now, then), only(then, now)];
  for (const [key, [oid, ...more]] of fresh) {
    const was = gone.get(key);
    if (!more.length && was?.length === 1) ids.set(oid, ids.get(was[0]) ?? was[0]);
  }
  return ids;
}

/** A copy of a questionnaire read from the file, its items named as in the original wherever they are named. */
export function withOriginalIds(q, ids, original) {
  const known = new Map(allItems(original.item).map((i) => [i.linkId, i]));
  const taken = new Set(known.keys());
  const free = (wanted) => { let id = wanted; for (let n = 2; taken.has(id); n++) id = `${wanted}_${n}`; taken.add(id); return id; };
  const renamed = new Map();
  const used = new Set();
  for (const item of allItems(q.item)) {
    const oid = definitionIn(item)?.oid;
    if (oid === undefined) continue;
    const id = ids.get(oid);
    const mine = id !== undefined && !used.has(id) && (known.has(id) || !taken.has(id)); // a second copy in the file is a question of its own
    if (mine) { used.add(id); taken.add(id); }
    renamed.set(item.linkId, mine ? id : free(item.linkId));
    const help = item.type === 'group' ? undefined : item.item?.find(isHelp);
    if (help) renamed.set(help.linkId, (mine && known.get(id)?.item?.find(isHelp)?.linkId) || free(`${renamed.get(item.linkId)}-help`));
  }
  const rename = (id) => renamed.get(id);
  const inPath = (text) => renameLinkIds(text, (id) => rename(id) ?? null);
  // the FHIRPath of a stored formula is compared with the expression; its texts in the file's languages keep the OIDs
  const inNote = (v, key) => (Array.isArray(v) ? v.map((x) => inNote(x)) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, k === 'variables' && x ? Object.fromEntries(Object.entries(x).map(([name, text]) => [name, inPath(text)])) : inNote(x, k)])) : key === 'fp' && typeof v === 'string' ? inPath(v) : v);
  const walk = (v, key) => {
    if (Array.isArray(v)) return v.map((x) => walk(x, key));
    if (v && typeof v === 'object') {
      if (WITH_FORMULAS.includes(v.url)) return { ...v, valueString: JSON.stringify(inNote(parsed(v))) };
      if (v.url === 'expression' && typeof v.valueString === 'string') return { ...v, valueString: inPath(v.valueString) }; // of a rule
      return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, walk(x, k)]));
    }
    if (typeof v !== 'string') return v;
    return key === 'expression' ? inPath(v) : key === 'question' || key === 'linkId' ? rename(v) ?? v : v;
  };
  return { questionnaire: walk(q), rename };
}
