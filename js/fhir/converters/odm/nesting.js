// ── The flat groups of an ODM file as the tree of the original ──
// ODM groups do not nest, questions stand in groups only, and notes are not written: the file is put back into the shape of the original,
// with what it moved, added and deleted. What the file cannot hold (notes, questions under a question) stands where it stood.
import { FHIR } from '../../urls/fhir.js';
import { isHelp } from '../help-item.js';
import { allItems } from '../redcap/refs.js';
import { stayed } from '../order.js';
import { same } from '../merge-original.js';
import { APP_URL } from '../../urls/app.js';
import { HIDDEN_URLS, isHidden } from './hidden.js';

const [NOTE, CONDITION] = ['itemgroup', 'condition'].map((name) => APP_URL.odmNs + name);
const ROOT = { linkId: null, type: 'group' };
const isConditional = (n) => !!n.enableWhen?.length || !!n.extension?.some((e) => e.url === FHIR.enableWhenExpression);

/** What is where in the original. */
export function treeOf(original) {
  const parentOf = new Map();
  const nodes = new Map();
  const walk = (items, parent) => { for (const i of items ?? []) { nodes.set(i.linkId, i); parentOf.set(i.linkId, parent); walk(i.item, i); } };
  walk(original.item, ROOT);
  return { root: { ...ROOT, item: original.item ?? [] }, nodes, parentOf };
}

const indexOf = (q) => new Map(allItems(q.item).map((i) => [i.linkId, i]));

/**
 * `file` and `baseline`: the questionnaires read from the file as it is and as it was exported, a group per form, named as in the original.
 * → { items, parentOf (linkId → the group it lies in) }
 */
export function nested(file, baseline, tree, tell = () => {}) {
  const [now, then] = [indexOf(file), indexOf(baseline)];
  const inFile = (id) => then.has(id);
  const isMade = (node) => !tree.nodes.has(node.linkId) && then.has(node.linkId); // a form or group the export made: the original has none
  const formsThen = baseline.item;
  const added = file.item.some((f) => !then.has(f.linkId));
  const wrapped = added && formsThen.length === 1 && isMade(formsThen[0]) && file.item.some((f) => isMade(f)) ? file.item.find((f) => isMade(f)) : null; // a second form: the first one is a group as well

  /** Can what lies in `outer` hold this group, as the file has it? */
  const refuses = (all, outer, inner) => {
    const [p, g] = [all.get(outer.linkId), all.get(inner.linkId)];
    if (!p || !g || outer.type !== 'group' || p.type !== 'group') return !p;
    const o = tree.nodes.get(outer.linkId);
    return (!!p.repeats && !o?.repeats) || (isConditional(p) && !isConditional(o)) || (isHidden(p) && !isHidden(g)) || (!!p.readOnly && !g.readOnly);
  };
  const readOnlyIfEdited = (id) => !same(now.get(id)?._readOnly, then.get(id)?._readOnly);
  const holds = (outer, inner) => (!refuses(now, outer, inner) || refuses(then, outer, inner)) && !readOnlyIfEdited(outer.linkId) && !readOnlyIfEdited(inner.linkId);
  const decides = (id) => { const p = now.get(id); return !!p && (!!p.repeats || isConditional(p) || isHidden(p) || !!p.readOnly || !!p._readOnly); };

  const parentOf = new Map(); // linkId → the group it lies in now
  const lists = new Map(); // group → { all: ids in order } or { questions, groups }
  const listOf = (id, home) => { if (!lists.has(id)) lists.set(id, home ? { all: [] } : { questions: [], groups: [] }); return lists.get(id); };
  const put = (id, parent, kind) => { parentOf.set(id, parent); const l = lists.get(parent); (l.all ?? l[kind]).push(id); };
  listOf(null, true);

  for (const form of file.item) {
    const home = isMade(form) ? null : form.linkId;
    listOf(home, true);
    if (home !== null) put(home, null, 'groups');
    let path = [home];
    const groups = form.item ?? [];
    /** The nearest group of the original around this one that can still hold it, or undefined. */
    const place = (group) => {
      if (!tree.nodes.has(group.linkId)) return undefined;
      let up = tree.parentOf.get(group.linkId);
      while (up !== ROOT && up.linkId !== home) {
        const held = holds(up, group);
        if (held && path.includes(up.linkId)) return up.linkId;
        if (held && now.has(up.linkId)) tell(group.linkId, `"${group.linkId}" does not follow "${up.linkId}" in the file any more, so it stands outside of it${decides(up.linkId) ? ', and what that group says does not apply to it' : ''}.`);
        else if (now.has(up.linkId)) tell(group.linkId, `"${up.linkId}" says other things in the file than "${group.linkId}", which was inside it, so that stands outside of it.`);
        up = tree.parentOf.get(up.linkId);
      }
      return home;
    };
    groups.forEach((group, n) => {
      if (isMade(group) && sameGroup(group, then.get(group.linkId), tell)) { // questions outside a group
        path = [home];
        for (const q of group.item) if (!isHelp(q)) put(q.linkId, home, 'questions');
        return;
      }
      let parent = place(group);
      if (parent === undefined) { // a new group: beside the one before it, or in a group that goes on after it
        const next = groups.slice(n + 1).find((g) => tree.nodes.has(g.linkId));
        const chain = [];
        for (let up = next && tree.parentOf.get(next.linkId); up && up !== ROOT; up = tree.parentOf.get(up.linkId)) chain.push(up.linkId);
        parent = [...path].reverse().find((id) => chain.includes(id)) ?? home;
        const at = path.indexOf(parent);
        const outer = path.slice(1, at + 1).findIndex(decides);
        if (outer >= 0) { tell(group.linkId, `"${group.linkId}" stands inside "${path[outer + 1]}" in the order of the file. What that group says would apply to it, so it is put after it.`); parent = path[outer]; }
      } else path = [...path.slice(0, path.indexOf(parent) + 1), group.linkId];
      put(group.linkId, parent, 'groups');
      listOf(group.linkId, false);
      for (const q of group.item ?? []) if (!isHelp(q)) put(q.linkId, group.linkId, 'questions');
    });
  }

  const nodeOf = (id) => {
    const node = now.get(id);
    if (node.type === 'group') return { ...node, item: build(id) };
    const under = (tree.nodes.get(id)?.item ?? []).filter((c) => !isHelp(c)); // the file has no questions under a question
    const item = [...(node.item ?? []), ...under];
    const { item: _, ...own } = node;
    return item.length ? { ...own, item } : own;
  };

  /** The children of a group: those of the original that are still there, and the ones the file put in it. */
  function build(id) {
    const source = id === null ? tree.root : tree.nodes.get(id);
    const was = (source?.item ?? []).filter((c) => id === null || !isHelp(c));
    const list = [];
    const { all, questions = [], groups = [] } = lists.get(id) ?? { all: [] };
    const orders = all ? [all] : [questions, groups];
    const kept = new Set(orders.flatMap((order) => { const here = new Set(order); return [...stayed(was.map((c) => c.linkId).filter((c) => here.has(c)), order)]; }));
    for (const c of was) if (!inFile(c.linkId) || kept.has(c.linkId)) list.push(c.linkId);
    for (const order of orders) {
      order.forEach((c, n) => {
        if (kept.has(c)) return;
        const next = order.slice(n + 1).find((x) => kept.has(x));
        const firstGroup = order === questions ? list.findIndex((x) => tree.nodes.get(x)?.type === 'group') : -1;
        list.splice(n ? list.indexOf(order[n - 1]) + 1 : next !== undefined ? list.indexOf(next) : firstGroup < 0 ? list.length : firstGroup, 0, c);
      });
    }
    return list.map((c) => (now.has(c) && parentOf.get(c) === id ? nodeOf(c) : tree.nodes.get(c)));
  }

  const items = build(null);
  if (!wrapped) return { items, parentOf };
  const isNew = (n) => file.item.some((f) => f.linkId === n.linkId);
  return { items: [{ ...wrapped, item: items.filter((n) => !isNew(n)) }, ...items.filter(isNew)], parentOf };
}

/** Is a group the export made as it was? Whether it has to be answered comes from its questions; what it says no more was said of the form (withOwnFlags). */
function sameGroup(group, was, tell) {
  const said = ({ item: _, required: __, extension = [], readOnly, _readOnly, ...rest }) => [rest, extension.filter((e) => e.url !== NOTE && !([...HIDDEN_URLS, CONDITION].includes(e.url) && !group.extension.some((x) => x.url === e.url))), !!group.readOnly && readOnly, group._readOnly && _readOnly];
  if (!same(said(group), said(was))) return false;
  const about = (g) => { const { oid: _, ...rest } = JSON.parse(g.extension.find((e) => e.url === NOTE).valueString); return rest; };
  if (!same(about(group), about(was))) tell('', `The group "${group.linkId}" only holds questions that stand outside a group, so what was changed of the group itself is not kept.`);
  if (!!group.required !== !!was.required) tell('', `The group "${group.linkId}" only holds questions that stand outside a group, so its Mandatory is not kept.`);
  return true;
}
