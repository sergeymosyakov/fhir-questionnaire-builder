// ── The questions of an ODM file under the names they have in the original ──
import { APP_URL } from '../../urls/app.js';
import { allItems } from '../redcap/refs.js';
import { isHelp } from '../help-item.js';
import { renameLinkIds } from './xpath.js';

const DEFINED = new Map(['item', 'itemgroup', 'formdef'].map((name) => [APP_URL.odmNs + name, name]));
const WITH_FORMULAS = ['method', 'condition', 'rangechecks'].map((name) => APP_URL.odmNs + name);
const parsed = (e) => { try { return JSON.parse(e.valueString); } catch { return null; } };
/** What the file says of an item: { kind, oid, name, … }, or null for what is no definition of its own. */
export const definitionIn = (item) => { const e = item.extension?.find((x) => DEFINED.has(x.url)); return e ? { kind: DEFINED.get(e.url), ...parsed(e) } : null; };

// a form, a group and a question of one file may have the same OID
const keyOf = ({ kind, oid }) => `${kind} ${oid}`;
const definitionsIn = (q) => new Map(allItems(q.item).flatMap((item) => { const d = definitionIn(item); return d ? [[keyOf(d), { ...d, text: item.text }]] : []; }));

/** Definition → linkId of the original, for the file as it was exported. */
export const exportedIds = (names) => new Map([...names].map(([linkId, d]) => [keyOf(d), linkId]));

/** ids: definition → the linkId its counterpart in `baseline` has, whose own are `ids`; oids: a new OID of a question → the one it was exported with. A program may number the OIDs anew: then the name tells. */
export function originalIds(q, baseline, ids) {
  const [out, oids] = [new Map(), new Map()];
  const [now, then] = [q, baseline].map(definitionsIn);
  const oneForm = [now, then].every((map) => [...map.values()].filter((d) => d.kind === 'formdef').length === 1);
  const pair = (key, was) => { out.set(key, ids.get(was)); const [d, old] = [now.get(key), then.get(was)]; if (d.kind === 'item' && d.oid !== old.oid) oids.set(d.oid, old.oid); now.delete(key); then.delete(was); };
  const byOid = (alike) => { for (const [key, d] of [...now]) if (then.has(key) && alike(d, then.get(key))) pair(key, key); };
  // its own name was given to another: the text tells which of the two it is
  const isStill = (key, was) => then.has(key) && now.get(key).text === then.get(key).text && now.get(key).text !== then.get(was).text;
  const byWhat = (what, most = 1) => {
    const groups = [now, then].map((map) => { const all = new Map(); for (const [key, d] of map) { const k = what(d); if (k !== null) all.set(k, [...(all.get(k) ?? []), key]); } return all; });
    for (const [k, keys] of groups[0]) { const were = groups[1].get(k); if (keys.length <= most && were?.length === keys.length) keys.forEach((key, n) => { if (!isStill(key, were[n])) pair(key, were[n]); }); }
  };
  byOid((d, was) => d.name === was.name);
  byWhat((d) => JSON.stringify([d.kind, d.name]));
  byWhat((d) => (d.kind === 'itemgroup' ? d.name : null), Infinity); // the groups the export made have one name
  byOid(() => true);
  if (oneForm) byWhat((d) => (d.kind === 'formdef' ? 'the only form' : null));
  return { ids: out, oids };
}

/** A copy of a questionnaire read from the file, its items named as in the original wherever they are named. `missing`: the name of what is not in it. */
export function withOriginalIds(q, ids, original, missing = () => undefined) {
  const known = new Map(allItems(original.item).map((i) => [i.linkId, i]));
  const taken = new Set(known.keys());
  const free = (wanted) => { let id = wanted; for (let n = 2; taken.has(id); n++) id = `${wanted}_${n}`; taken.add(id); return id; };
  const renamed = new Map();
  const used = new Set();
  const named = new Map();
  for (const item of allItems(q.item)) {
    const definition = definitionIn(item);
    if (!definition) continue;
    const id = ids.get(keyOf(definition));
    const mine = id !== undefined && !used.has(id) && (known.has(id) || !taken.has(id)); // a second copy in the file is a question of its own
    if (mine) { used.add(id); taken.add(id); }
    renamed.set(item.linkId, mine ? id : free(item.linkId));
    if (!named.has(keyOf(definition))) named.set(keyOf(definition), renamed.get(item.linkId));
    const help = item.type === 'group' ? undefined : item.item?.find(isHelp);
    if (help) renamed.set(help.linkId, (mine && known.get(id)?.item?.find(isHelp)?.linkId) || free(`${renamed.get(item.linkId)}-help`));
  }
  const rename = (id) => renamed.get(id) ?? missing(id);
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
  return { questionnaire: walk(q), rename, ids: named };
}
