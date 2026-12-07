// Structural comparison of two FHIR resources: what is gone, what appeared, what changed — key order is not a difference.
import { differenceRules } from './difference-rule.js';
import './rules/index.js';
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const EXT_KEYS = new Set(['extension', 'modifierExtension']);
const byKey = (list, field) => list.length > 0 && list.every((x) => isObj(x) && typeof x[field] === 'string');

// Items are matched by linkId and extensions by url (repeats by their turn), so a moved item is a move, not a rewrite.
function keyed(list, field) {
  const seen = new Map();
  return list.map((x) => {
    const n = (seen.get(x[field]) || 0) + 1;
    seen.set(x[field], n);
    return { id: n > 1 ? `${x[field]}#${n}` : x[field], value: x };
  });
}

/**
 * @param {{ version?: string|null }} options the FHIR version the second resource was written in ('R4' | 'R4B' | 'R5'): rules that depend on it need it
 * @returns {{ removed: object[], added: object[], changed: object[], reordered: string[] }}
 * entries: { path, before?, after?, category?: 'normalised'|'rule', reason? } — no category = to review; reordered: item lists whose order changed (extension order is not a difference)
 */
export function compareStructure(before, after, { version = null } = {}) {
  const out = { removed: [], added: [], changed: [], reordered: [] };
  Object.defineProperty(out, 'version', { value: version }); // context for the rules, not part of the result
  walk(before, after, '', '', out, null);
  return out;
}

function record(out, kind, entry, ownerA) {
  const last = entry.path.replace(/\[[^\]]*\]/g, '[]').split('.').pop(); // urls hold dots, so cut the brackets first
  const ext = /extension\[url=([^\]#]*)(?:#\d+)?\]$/.exec(entry.path)?.[1] ?? '';
  const why = differenceRules.explain({ kind, path: entry.path, last, ext, entry, owner: ownerA, version: out.version });
  if (why) Object.assign(entry, why);
  out[kind].push(entry);
}

// A whole missing extension list is reported one extension at a time, like a list that lost some members.
function recordKey(out, kind, path, k, value, ownerA) {
  const p = path ? `${path}.${k}` : k;
  const side = kind === 'removed' ? 'before' : 'after';
  if (EXT_KEYS.has(k) && Array.isArray(value) && byKey(value, 'url'))
    for (const { id, value: ext } of keyed(value, 'url')) record(out, kind, { path: `${p}[url=${id}]`, [side]: ext }, ownerA);
  else record(out, kind, { path: p, [side]: value }, ownerA);
}

function walk(a, b, path, key, out, ownerA) {
  if (isObj(a) && isObj(b)) {
    for (const k of Object.keys(a)) {
      if (!(k in b)) recordKey(out, 'removed', path, k, a[k], a);
      else walk(a[k], b[k], path ? `${path}.${k}` : k, k, out, a);
    }
    for (const k of Object.keys(b)) if (!(k in a)) recordKey(out, 'added', path, k, b[k], a);
    return;
  }
  if (Array.isArray(a) && Array.isArray(b)) {
    const field = EXT_KEYS.has(key) ? 'url' : key === 'item' ? 'linkId' : null;
    if (field && byKey(a, field) && byKey(b, field)) return walkKeyed(a, b, path, field, out, ownerA);
    for (let i = 0; i < Math.max(a.length, b.length); i++) {
      const p = `${path}[${i}]`;
      if (i >= b.length) record(out, 'removed', { path: p, before: a[i] }, ownerA);
      else if (i >= a.length) record(out, 'added', { path: p, after: b[i] }, ownerA);
      else walk(a[i], b[i], p, key, out, ownerA);
    }
    return;
  }
  if (JSON.stringify(a) !== JSON.stringify(b)) record(out, 'changed', { path, before: a, after: b }, ownerA);
}

function walkKeyed(a, b, path, field, out, ownerA) {
  const left = keyed(a, field);
  const right = new Map(keyed(b, field).map((x) => [x.id, x]));
  const label = (id) => `${path}[${field}=${id}]`;
  for (const { id, value } of left) {
    if (!right.has(id)) record(out, 'removed', { path: label(id), before: value }, ownerA);
    else walk(value, right.get(id).value, label(id), '', out, value);
  }
  const known = new Set(left.map((x) => x.id));
  for (const [id, { value }] of right) if (!known.has(id)) record(out, 'added', { path: label(id), after: value }, ownerA);
  if (field !== 'linkId') return; // extension order carries no meaning
  const kept = left.map((x) => x.id).filter((id) => right.has(id));
  const now = [...right.keys()].filter((id) => known.has(id));
  if (kept.join('\n') !== now.join('\n')) out.reordered.push(path);
}
