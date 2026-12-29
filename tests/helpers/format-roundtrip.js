// Runs a form in the embedded renderer and compares it with the same form after a trip through another format.
// The formats register themselves; every id that can be both written and read is compared.
import { formatRegistry } from '../../js/fhir/format-registry.js';
import { validatorRegistry } from '../../js/fhir/validators/registry.js';
import { loadFormats } from '../../js/ui/load-formats/index.js';

import.meta.glob('../../js/fhir/formats/*.js', { eager: true });

export const roundTrips = () => formatRegistry.getAll().filter((out) => loadFormats.get(out.id)).map((out) => ({ id: out.id, out, in: loadFormats.get(out.id) }));

/** What the export dialog's report says, composed as the dialog composes it. */
async function exportReport(out, q) {
  out.onBeforeReport?.();
  const run = validatorRegistry.getAll().filter((v) => v.enabled && !v.advisory && (!out.validatorFilter || out.validatorFilter(v)));
  try { return (await Promise.all(run.map((v) => v.run(q, [], {})))).flat(); } finally { out.onAfterExport?.(); }
}

function fileOf(content, ext) {
  const bytes = typeof content === 'string' ? new TextEncoder().encode(content) : content;
  return { name: `case.${ext}`, text: async () => new TextDecoder().decode(bytes), arrayBuffer: async () => bytes.slice().buffer };
}

/** Save and load as a person does, with every export option off: what the format itself carries is measured. */
async function trip({ out, in: handler }, q, notes) {
  const options = Object.fromEntries((out.options ?? []).map((o) => [o.id, false]));
  const quiet = Object.create(handler); // the import report is read instead of opened
  quiet.warn = (_, issues) => notes.push(...issues);
  quiet.stoppedBy = (_, issues) => { const errors = issues.filter((i) => i.severity === 'error'); notes.push(...errors); return errors.length > 0; };
  return (await quiet.load(fileOf(out.build(q, options), out.ext)))?.questionnaire ?? null;
}

const all = (items = [], out = []) => { for (const i of items) { out.push(i); all(i.item, out); } return out; };
export const byId = (q) => new Map(all(q.item).map((i) => [i.linkId, i]));

/** original linkId → the item that carries its text after the trip. */
function itemsByOriginal(original, back) {
  const found = all(back.item);
  return new Map(all(original.item).map((i) => [i.linkId, found.find((b) => b.text === i.text)]));
}

const YES = ['yes', '1', 'true'], NO = ['no', '0', 'false'];
/** The same answer for a question whose type changed on the way. */
function translated(item, answer) {
  const [key, value] = Object.entries(answer)[0];
  const coded = (match) => item.answerOption?.map((o) => o.valueCoding).find((c) => match(String(c?.code)));
  if (item.type === 'choice' || item.type === 'open-choice') {
    if (key === 'valueBoolean') return { valueCoding: coded((c) => (value ? YES : NO).includes(c.toLowerCase())) ?? { code: String(value) } };
    if (key === 'valueCoding') return { valueCoding: coded((c) => c === value.code) ?? value };
    return answer;
  }
  const scalar = key === 'valueQuantity' ? value.value : key === 'valueCoding' ? value.code : key === 'valueReference' ? value.reference : value;
  if (item.type === 'quantity') return key === 'valueQuantity' ? answer : { valueQuantity: { value: scalar } };
  if (item.type === 'reference') return key === 'valueReference' ? answer : { valueReference: { reference: String(scalar) } };
  const to = { boolean: 'valueBoolean', integer: 'valueInteger', decimal: 'valueDecimal', string: 'valueString', text: 'valueString', url: 'valueUri', date: 'valueDate', dateTime: 'valueDateTime', time: 'valueTime' }[item.type];
  return to ? { [to]: scalar } : answer;
}

// { linkId: answer | [answers] | { entries: [probe, …] } for a repeating group }
function responseFor(probe, items, list) {
  const byBack = (p) => new Map(Object.entries(p).map(([id, a]) => [items.get(id)?.linkId, { item: items.get(id), answers: [a].flat(), entries: a.entries }]));
  const build = (level, wanted) => (level ?? []).flatMap((i) => {
    if (i.type === 'group') {
      return (wanted.get(i.linkId)?.entries ?? [null]).flatMap((entry) => {
        const inside = build(i.item, entry ? byBack(entry) : wanted);
        return inside.length ? [{ linkId: i.linkId, item: inside }] : [];
      });
    }
    const w = wanted.get(i.linkId);
    return w ? [{ linkId: i.linkId, answer: w.answers.map((a) => translated(w.item, a)) }] : [];
  });
  return build(list, byBack(probe));
}

/** An answer as the person sees it, whatever type holds it. */
const seen = (a) => {
  const [key, v] = Object.entries(a).find(([k]) => k.startsWith('value')) ?? ['', ''];
  if (key === 'valueBoolean') return v ? 'yes' : 'no';
  if (key === 'valueCoding') return String(v.code);
  if (key === 'valueQuantity') return [v.value, v.unit].filter((part) => part !== undefined).join(' ');
  if (key === 'valueReference') return String(v.reference);
  return String(v);
};

/** What a question offers, beyond how it behaves on the probes: the number of answers and the options. */
const offered = (original, item) => JSON.stringify([!!item.repeats, /choice/.test(original.type) && [
  item.type === 'open-choice',
  (item.answerOption ?? []).map((o) => (o.valueCoding ? [o.valueCoding.system, o.valueCoding.code, o.valueCoding.display] : seen(o))),
]]);

// the form as a person who fills it in sees it: hidden questions are not there
const CONFIG = { viewPrefs: { showHiddenItems: false, showBadges: true } };

const CONTROL = 'input:not([disabled]):not([readonly]), textarea:not([disabled]):not([readonly]), .sc-trigger:not([disabled]), .bool-seg__btn';

/** Renders `questionnaire` and tells, for each probe, what is shown, open to typing, answered and failing. */
export async function observe(Renderer, questionnaire, probes, items, switchedOff) {
  const el = document.body.appendChild(document.createElement('div'));
  const widget = new Renderer(el, { questionnaire, config: CONFIG });
  const out = [];
  let ticks = 0, changed = 0;
  const watcher = new MutationObserver(() => { changed = ticks; });
  watcher.observe(el, { subtree: true, childList: true, attributes: true, characterData: true });
  try {
    let renders = 0;
    const errors = [];
    widget.on('render', () => { if (widget._renderer._initialised) renders += 1; }); // earlier ones miss the starting values
    widget.on('error', (message) => errors.push(message));
    const until = async (done, what) => { // counted in ticks, so a slow machine only takes longer
      for (const start = ticks; !done(); ticks += 1) {
        if (ticks - start > 3000) throw new Error(`the form did not ${what}${errors.length ? ': ' + errors.join(' | ') : ''}`);
        await new Promise((r) => setTimeout(r, 10));
      }
    };
    const still = () => ticks - changed >= 8;
    await until(() => renders && still(), 'start');
    for (const [n, probe] of probes.entries()) {
      if (n || Object.keys(probe).length) { // an empty first probe is the form as it opens, with its starting values
        renders = 0;
        changed = ticks;
        widget.setResponse({ resourceType: 'QuestionnaireResponse', status: 'in-progress', item: responseFor(probe, items, questionnaire.item) });
        await until(() => renders && still(), 'take the answers');
      }
      const off = switchedOff(widget);
      const answers = new Map();
      // one list per entry of a repeating group, in the order of the entries
      for (const i of all(widget.getResponse().item)) if (i.answer) answers.set(i.linkId, [...(answers.get(i.linkId) ?? []), i.answer.map(seen).sort()]);
      const marked = [...el.querySelectorAll('[data-preview-id]')];
      const failing = new Set([...el.querySelectorAll('.icon-fail, .preview-constraint-badge--fail')].map((n) => n.closest('[data-preview-id]')));
      out.push(Object.fromEntries([...items].map(([id, item]) => {
        if (!item) return [id, 'missing'];
        // a key is "group#index/…:linkId"; the indexes alone, since a format may rename the groups
        const offIn = off.filter((key) => key.slice(key.lastIndexOf(':') + 1) === item.linkId).map((key) => [...key.matchAll(/#(\d+)/g)].map((m) => m[1]).join('.')).sort();
        const rows = marked.filter((n) => n.dataset.previewId === item.linkId);
        if (!rows.length || offIn.length >= rows.length) return [id, { shown: false, answer: answers.get(item.linkId) }]; // a hidden question still has its value
        // one value when all entries agree, else one per entry
        const each = (read) => { const per = rows.map(read); return new Set(per).size > 1 ? per : per[0]; };
        return [id, { shown: true, offIn: offIn.length ? offIn : undefined, editable: item.type === 'group' ? undefined : each((n) => !!n.querySelector(CONTROL)), answer: answers.get(item.linkId), failed: each((n) => failing.has(n)) || undefined }];
      })));
    }
  } finally {
    watcher.disconnect();
    widget.destroy();
    el.remove();
  }
  return out;
}

/** Whether the original form does what the case is about; without that, "same" would say nothing. */
export function reacts({ id }, seenOriginal) {
  const area = id.split('/')[0];
  const differ = (read) => new Set(seenOriginal.map((probe) => JSON.stringify(Object.values(probe).map(read)))).size > 1;
  if (area.startsWith('show')) return differ((v) => v.shown);
  if (area === 'check') return differ((v) => v.failed);
  if (area === 'calculation') return new Set(seenOriginal.map((probe) => JSON.stringify(probe.c?.answer))).size > 1;
  if (area === 'starting value') return !!seenOriginal[0].s?.answer;
  if (area === 'answers') return !!seenOriginal.at(-1).s?.answer;
  if (area === 'access') return seenOriginal[0].s.shown === false || seenOriginal[0].s.editable === false;
  return true;
}

const NOISE = new Map();
/** What a format reports for any form at all: not a word about the case. */
async function noise(format) {
  if (!NOISE.has(format.id)) {
    const plain = { resourceType: 'Questionnaire', status: 'draft', url: 'urn:case', title: 'Case', item: [{ linkId: 'plain', type: 'string', text: 'Plain' }] };
    const issues = await exportReport(format.out, structuredClone(plain));
    await trip(format, plain, issues);
    NOISE.set(format.id, new Set(issues.map((i) => i.message)));
  }
  return NOISE.get(format.id);
}

/** → { verdict: 'same'|'type'|'differs'|'lost'|'refused'|'error', told: boolean, detail: string } */
export async function compare(Renderer, format, testCase, original, switchedOff) {
  const q = testCase.questionnaire;
  const issues = [];
  let back;
  try {
    issues.push(...await exportReport(format.out, structuredClone(q)));
    back = await trip(format, structuredClone(q), issues);
  } catch (e) {
    return { verdict: 'error', told: true, detail: e.message };
  }
  const usual = await noise(format);
  const told = issues.some((i) => i.severity !== 'info' && !usual.has(i.message));
  const why = issues.map((i) => i.message).join(' | ');
  if (!back) return { verdict: 'refused', told, detail: why };
  const items = itemsByOriginal(q, back);
  const gone = [...items].filter(([, b]) => !b).map(([id]) => id);
  if (gone.length) return { verdict: 'lost', told, detail: `no question for ${gone.join(', ')} | ${why}` };
  const extra = all(back.item).filter((i) => i.type !== 'group' && ![...items.values()].includes(i));
  if (extra.length) return { verdict: 'differs', told, detail: `adds ${extra.map((i) => i.linkId).join(', ')} | ${why}` };
  const after = await observe(Renderer, back, testCase.probes, items, switchedOff);
  for (let p = 0; p < testCase.probes.length; p++) {
    for (const id of items.keys()) {
      const [a, b] = [JSON.stringify(original[p][id]), JSON.stringify(after[p][id])];
      if (a !== b) return { verdict: 'differs', told, detail: `answers ${JSON.stringify(testCase.probes[p])}: "${id}" ${a} → ${b} | ${why}` };
    }
  }
  for (const i of all(q.item)) {
    const [a, b] = [offered(i, i), offered(i, items.get(i.linkId))];
    if (a !== b) return { verdict: 'differs', told, detail: `"${i.linkId}" offers ${a} → ${b} | ${why}` };
  }
  const changed = all(q.item).filter((i) => i.type !== items.get(i.linkId).type).map((i) => `${i.type} → ${items.get(i.linkId).type}`);
  return changed.length ? { verdict: 'type', told, detail: `${changed.join(', ')} | ${why}` } : { verdict: 'same', told, detail: '' };
}
