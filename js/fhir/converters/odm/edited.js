// ── An edited ODM file that carries its original: converted, then filled from the original where nothing was edited ──
import { FHIR } from '../../urls/fhir.js';
import { APP_URL } from '../../urls/app.js';
import { questionnaireOf } from '../stored-original.js';
import { mergeOriginal, same } from '../merge-original.js';
import { allItems } from '../redcap/refs.js';
import { isHelp } from '../help-item.js';
import { toOdm } from './from-fhir.js';
import { parseOdm } from './parse.js';
import { toFHIR } from './to-fhir.js';
import { definitionIn, exportedIds, originalIds, withOriginalIds } from './names.js';
import { nested, treeOf } from './nesting.js';
import { mergerOf, namedIn } from './merge-question.js';
import { HIDDEN_URLS, isHidden } from './hidden.js';
import { optionCode } from './answers.js';

const NS = APP_URL.odmNs;
const warning = (nodeId, message) => ({ severity: 'warning', nodeId, message });
const noteIn = (node, name) => { const e = node?.extension?.find((x) => x.url === NS + name); return e && JSON.parse(e.valueString); };
const setNote = (node, name, value) => {
  const rest = (node.extension ?? []).filter((e) => e.url !== NS + name);
  if (value) rest.push({ url: NS + name, valueString: JSON.stringify(value) });
  if (rest.length) node.extension = rest; else delete node.extension;
};

/** The questionnaire of a file that is not as it was exported; `issues` hears of what was not converted or did not come back. */
export function withOriginal(odm, { title, fhirpath, issues = [] } = {}) {
  const converted = () => toFHIR(odm, { title, issues });
  const original = odm.original && questionnaireOf(odm.original.json);
  if (!original) return converted();
  try {
    const [names, written] = [new Map(), new Map()];
    const xml = toOdm(original, { fhirpath, now: odm.original.created, embedOriginal: true, names, written });
    const exported = parseOdm(xml);
    // the comparison holds only against the file as it was exported: an exporter of another version wrote another one
    if (exported.original.fingerprint !== odm.original.fingerprint) {
      issues.push(warning('', 'The file was exported by another version of the builder, or the original questionnaire stored in it was changed, so the two cannot be compared: the file is converted as it is, and what this format cannot hold is not there.'));
      return converted();
    }
    const ids = allItems(original.item).map((i) => i.linkId);
    if (new Set(ids).size !== ids.length) throw new Error('A linkId is there twice.');
    const rules = new Map(allItems(original.item).map((i) => [i.linkId, (written.get(i.linkId) ?? []).map((e) => i.extension.filter((x) => x.url === FHIR.constraint).indexOf(e))]));
    const told = [];
    const q = merged({ original, exported, names, written: rules, odm, issues: told });
    issues.push(...told);
    return q;
  } catch {
    issues.push(warning('', 'The original questionnaire stored in the file could not be compared with it: the file is converted as it is.'));
    return converted();
  }
}

function merged({ original, exported, names, written, odm, issues }) {
  const tell = (nodeId, message) => { if (!issues.some((i) => i.message === message)) issues.push(warning(nodeId, message)); };
  const read = (model) => { const said = []; return { said, q: toFHIR(model, { asForms: true, issues: said }) }; };
  const file = withAliases(odm, exported, tell);
  const [then, now] = [read(exported), read(file)];
  const tree = treeOf(original);
  for (const linkId of [...names.keys()]) if (!tree.nodes.has(linkId)) names.delete(linkId); // parts of answers, groups the export made
  const baseline = withOriginalIds(then.q, exportedIds(names), original);
  const { ids, oids } = originalIds(now.q, then.q, baseline.ids);
  const current = withOriginalIds(now.q, ids, original, baseline.rename);
  const known = new Set(then.said.map((i) => i.nodeId + i.message));
  const shown = (text) => text.replace(/"([^"]+)"/g, (all, id) => { const to = current.rename(id); return to === undefined ? all : `"${to}"`; });
  for (const i of now.said) if (!known.has(i.nodeId + i.message)) issues.push({ ...i, nodeId: current.rename(i.nodeId) ?? i.nodeId, message: shown(i.message) });

  const before = nested(baseline.questionnaire, baseline.questionnaire, tree);
  const after = nested(current.questionnaire, baseline.questionnaire, tree, tell);
  const [was, here] = [{ ...baseline.questionnaire, item: before.items }, { ...current.questionnaire, item: after.items }];
  formOnRoot(was, baseline.questionnaire, tree); formOnRoot(here, current.questionnaire, tree);
  for (const form of current.questionnaire.item) { // the export made it for the questions outside the forms of the original
    const made = baseline.questionnaire.item.length > 1 && !tree.nodes.has(form.linkId) && baseline.questionnaire.item.find((f) => f.linkId === form.linkId);
    if (made && !same(noteIn(made, 'formdef'), noteIn(form, 'formdef'))) tell('', `The form "${form.linkId}" only holds what stands outside the forms of the original, so what was changed of the form itself is not kept.`);
  }
  const source = withOwnFlags(original, was, here, after.parentOf, tree, [baseline, current].map((x) => x.questionnaire));

  const merge = (changed) => { const said = []; const q = mergeOriginal(source, was, here, said, { isBookkeeping: () => false, merge: mergerOf({ changed, oids, written, tell: (nodeId, message) => { if (!said.some((i) => i.message === message)) said.push(warning(nodeId, message)); } }) }); return { q, said }; };
  let result = merge(new Set());
  const changed = answersChanged(source, result.q);
  if (changed.size) result = merge(changed);
  if ([...namedIn({ ...source, item: [] })].some((id) => changed.has(id))) tell('', 'A formula of the form itself reads a question whose answers are of another type now, and the file does not say it: check it.');
  issues.push(...result.said);
  const { q } = result;
  settleStudy(q, was, here);
  keepNames(q, current.questionnaire);
  tellMissing(q, original, new Set(allItems(baseline.questionnaire.item).map((i) => i.linkId)), tell);
  return q;
}

/** Aliases that are all gone were lost by a program, not edited: they are as exported. */
function withAliases(odm, exported, tell) {
  const NAMES = ['items', 'itemGroups', 'codeLists'];
  const isMark = (a) => a.context.startsWith('fhir.');
  const all = (model) => [...NAMES.slice(0, 2).flatMap((name) => [...model[name].values()]), ...[...model.codeLists.values()].flatMap((l) => l.items), ...model.units].flatMap((d) => d.aliases);
  const [left, were] = [odm, exported].map(all);
  const noProtocol = exported.properties.length > 0 && !odm.properties.length;
  const lost = exported.properties.length && !noProtocol ? [] : !left.length && were.length > 1 ? were : noProtocol && !left.some(isMark) ? were.filter(isMark) : [];
  if (!noProtocol && !lost.length) return odm;
  tell('', `The file has none of these details any more, which the export wrote as aliases, so they come from the original: ${[...new Set([...(noProtocol ? exported.properties.map(([context]) => context) : []), ...lost.map((a) => a.context)])].join(', ')}.`);
  const file = noProtocol ? { ...odm, properties: exported.properties } : odm;
  if (!lost.length) return file;
  // a program may number the OIDs anew as well: the name tells
  const twin = (d, now, then) => {
    const named = (list) => list.filter((x) => x.name === d.name);
    const was = then.find((x) => x.oid === d.oid);
    if (was?.name === d.name) return was;
    const [one, ...more] = named(then);
    if (one && was && same(d.question, was.question) && !same(d.question, one.question)) return was;
    return one ? (more.length || named(now).length > 1 ? undefined : one) : was && !now.some((x) => x.name === was.name) ? was : undefined;
  };
  const filled = (d, was) => (was ? { ...d, aliases: [...d.aliases, ...was.aliases.filter((a) => lost.includes(a))] } : d);
  const each = (name, fill = filled) => { const [now, then] = [odm, exported].map((m) => [...m[name].values()]); return new Map([...odm[name]].map(([oid, d]) => [oid, fill(d, twin(d, now, then))])); };
  return { ...file, items: each('items'), itemGroups: each('itemGroups'), units: odm.units.map((u) => filled(u, twin(u, odm.units, exported.units))),
    codeLists: each('codeLists', (list, was) => ({ ...list, items: list.items.map((x) => filled(x, was?.items.find((y) => y.coded === x.coded))) })) };
}

/** The only form of a file is the questionnaire itself, unless the original has a group for it. */
function formOnRoot(q, { item: forms }, tree) {
  if (forms.length === 1 && !tree.nodes.has(forms[0].linkId)) setNote(q, 'form', noteIn(forms[0], 'formdef'));
}

/** The questions whose answers another formula would have to name in another way: another type, coded options in place of plain ones. */
function answersChanged(original, q) {
  const then = new Map(allItems(original.item).map((i) => [i.linkId, i]));
  const plain = (i) => (i.answerOption ?? []).filter((o) => !o.valueCoding).map(optionCode);
  return new Set(allItems(q.item).filter((i) => {
    const o = then.get(i.linkId);
    if (!o || i.type === 'group' || i.type === 'display') return false;
    const coded = new Set((i.answerOption ?? []).filter((x) => x.valueCoding).map(optionCode));
    return o.type !== i.type || (plain(o).length > 0 && coded.size > 0 && !(o.answerOption ?? []).some((x) => x.valueCoding));
  }).map((i) => i.linkId));
}

/** The original with what a group said for the ones in it said by themselves, where it does not say it any more. */
function withOwnFlags(original, was, here, parentOf, tree, flat) {
  const [then, now] = [was, here].map((q) => new Map(allItems(q.item).map((i) => [i.linkId, i])));
  const isGroup = (id) => tree.nodes.get(id)?.type === 'group' && then.has(id) && now.has(id);
  const chain = (id) => { const out = []; for (let up = tree.parentOf.get(id); up?.linkId; up = tree.parentOf.get(up.linkId)) out.push(up); return out; };
  const FLAGS = {
    hidden: { has: isHidden, off: (n) => { n.extension = n.extension.filter((e) => !HIDDEN_URLS.includes(e.url)); }, on: (n) => { n.extension = [...(n.extension ?? []), { url: FHIR.hidden, valueBoolean: true }]; } },
    readOnly: { has: (n) => !!n.readOnly, off: (n) => { delete n.readOnly; }, on: (n) => { n.readOnly = true; } },
    readOnlyIf: { has: (n) => !!n._readOnly, off: (n) => { delete n._readOnly; }, on: (n, file) => { n._readOnly = file._readOnly; } },
  };
  const out = structuredClone(original);
  const nodes = new Map(allItems(out.item).map((i) => [i.linkId, i]));
  const groups = [...tree.nodes.keys()].filter(isGroup);
  const [flatThen, flatNow] = flat.map((q) => new Map(allItems(q.item).map((i) => [i.linkId, i])));
  const isForm = (id) => !!noteIn(tree.nodes.get(id), 'formdef') && !!noteIn(then.get(id), 'formdef');
  for (const { has, off, on } of Object.values(FLAGS)) {
    // the file says it of the groups of a form, never of the form
    for (const form of groups.filter((id) => isForm(id) && has(tree.nodes.get(id)))) {
      const made = (flatThen.get(form)?.item ?? []).filter((g) => !tree.nodes.has(g.linkId) && has(g) && flatNow.has(g.linkId)); // for the questions outside a group
      const says = (g) => has(flatNow.get(g.linkId));
      if (made.every(says) && !groups.some((id) => chain(id).some((p) => p.linkId === form) && has(then.get(id)) && !has(now.get(id)))) continue;
      off(nodes.get(form));
      for (const g of made.filter(says)) for (const q of flatNow.get(g.linkId).item) { // what lies in it now
        const node = nodes.get(q.linkId) ?? now.get(q.linkId);
        if (node && !isHelp(q) && !has(node)) on(node, flatNow.get(g.linkId));
      }
    }
    for (const id of groups) {
      if (isForm(id) || !has(then.get(id)) || has(tree.nodes.get(id)) || !chain(id).some(has)) continue;
      let above = false;
      for (let up = parentOf.get(id); up; up = parentOf.get(up)) above ||= isForm(up) ? has(nodes.get(up)) : now.has(up) && has(now.get(up));
      if (!above) on(nodes.get(id), then.get(id));
    }
  }
  return out;
}

/** What the file says of the study is compared with the title and description when it is written again. */
function settleStudy(q, was, here) {
  const [study, file] = [noteIn(q, 'study'), noteIn(here, 'study')];
  if (!study || !same(study, file)) return;
  setNote(q, 'study', { ...study, ...(same(was.title, here.title) ? { title: q.title } : {}), ...(same(was.description, here.description) ? { description: q.description ?? '' } : {}) });
}

/** A question the next export would give another OID than the file has keeps the one of the file: its formulas name it. */
function keepNames(q, flat) {
  const next = new Map();
  try { toOdm(q, { names: next }); } catch { return; }
  const said = new Map(allItems(flat.item).map((i) => [i.linkId, i]));
  for (const item of allItems(q.item)) {
    const file = said.get(item.linkId);
    const oid = file && definitionIn(file)?.oid;
    if (oid === undefined || next.get(item.linkId)?.oid === oid || definitionIn(item)) continue;
    for (const name of ['item', 'itemgroup', 'codelist']) { const n = noteIn(file, name); if (n) setNote(item, name, n); }
  }
}

/** What reads an option by a code it does not have any more. */
function tellOptions(q, original, tell) {
  const then = new Map(allItems(original.item).map((i) => [i.linkId, i]));
  const codes = (i) => (i?.answerOption ?? []).map(optionCode);
  const lost = allItems(q.item).flatMap((i) => { const now = new Set(codes(i)); return now.size ? codes(then.get(i.linkId)).filter((c) => c !== '' && !now.has(c)).map((code) => [i.linkId, code]) : []; });
  if (!lost.length) return;
  for (const { item: _, answerOption: __, ...own } of [q, ...allItems(q.item)]) {
    const parts = [...(own.enableWhen ?? []), ...(own.extension ?? []), ...(own._readOnly?.extension ?? []), ...(own._text?.extension ?? [])];
    for (const [id, code] of lost) {
      const says = (part) => namedIn({ part, ...(part.question === undefined ? {} : { question: part.question }) }).has(id) && (part.question === undefined ? JSON.stringify(part).includes(`'${code}'`) : optionCode({ valueCoding: part.answerCoding, valueString: part.answerString, valueInteger: part.answerInteger }) === code);
      if (parts.some(says)) tell(own.linkId ?? '', `${own.linkId === undefined ? 'The form itself' : `"${own.linkId}"`} reads the option "${code}" of "${id}", which the question does not have any more.`);
    }
  }
}

/** What reads a question that is not there any more, and what went with it. */
function tellMissing(q, original, exported, tell) {
  const present = new Set(allItems(q.item).map((i) => i.linkId));
  tellOptions(q, original, tell);
  const gone = new Set(allItems(original.item).map((i) => i.linkId).filter((id) => !present.has(id)));
  if (!gone.size) return;
  for (const { item: _, ...own } of [q, ...allItems(q.item)]) {
    const missing = [...namedIn(own)].filter((id) => gone.has(id));
    if (missing.length) tell(own.linkId ?? '', `${own.linkId === undefined ? 'The form itself' : `"${own.linkId}"`} reads ${missing.map((id) => `"${id}"`).join(', ')}, which ${missing.length > 1 ? 'are' : 'is'} not in the file any more.`);
  }
  for (const item of allItems(original.item)) {
    if (item.type === 'group' && gone.has(item.linkId)) for (const c of (item.item ?? []).filter((x) => x.type === 'group' && present.has(x.linkId))) tell(c.linkId, `"${c.linkId}" stood in "${item.linkId}", which is not in the file any more.`);
    const under = !gone.has(item.linkId) ? [] : (item.item ?? []).filter((c) => !isHelp(c) && gone.has(c.linkId) && (item.type !== 'group' || !exported.has(c.linkId)));
    if (under.length) tell('', `"${item.linkId}" is not in the file any more, so what stood in it and ODM cannot hold is gone too: ${under.map((c) => `"${c.linkId}"`).join(', ')}.`);
  }
}
