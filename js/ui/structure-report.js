// The Structure tab: what the builder would lose or change when it writes a questionnaire back, and what an edit changed in the file itself.
// data-testid registry: structure-summary, structure-review, structure-rule, structure-normalised, structure-changes, structure-reordered, structure-item
import { el } from './el.js';

const LINES = 200; // a list longer than this says how many more there are
const KIND = { removed: 'Lost', added: 'Added', changed: 'Changed' };
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const brief = (v) => {
  const text = JSON.stringify(v) ?? 'nothing';
  return text.length > 80 ? `${text.slice(0, 77)}…` : text;
};
const entries = (diff) => ['removed', 'added', 'changed'].flatMap((kind) => diff[kind].map((e) => ({ ...e, kind })));

function line(e) {
  const li = el('li', null, null, 'structure-item');
  const what = e.kind === 'changed' ? `was ${brief(e.before)} → now ${brief(e.after)}` : e.kind === 'removed' ? `was ${brief(e.before)}` : `now ${brief(e.after)}`;
  li.append(el('strong', null, `${KIND[e.kind]} `), el('code', null, e.path), document.createTextNode(` — ${what}`));
  return li;
}

function list(items) {
  const ul = el('ul', 'check-report-answers');
  items.slice(0, LINES).forEach((e) => ul.append(line(e)));
  if (items.length > LINES) ul.append(el('li', null, `…and ${items.length - LINES} more.`));
  return ul;
}

function section(tone, title, note, items, testid) {
  const box = el('section', `check-report-calc check-report-calc--${tone}`, null, testid);
  box.append(el('h2', 'check-report-calc-title', `${title} (${items.length})`));
  if (note) box.append(el('p', 'check-report-note', note));
  box.append(list(items));
  return box;
}

const byReason = (items) => items.reduce((groups, e) => (groups.has(e.reason) ? groups.get(e.reason).push(e) : groups.set(e.reason, [e]), groups), new Map());
const reordered = (diff) => (diff.reordered.length ? [el('p', 'check-report-note', `The order of the questions changed in: ${diff.reordered.map((p) => p || 'the form').join(', ')}.`, 'structure-reordered')] : []);

/**
 * @param {{ diff: object, version: string }} trip a questionnaire read and written back (see roundTrip)
 * @returns {HTMLElement[]}
 */
export function renderRoundTrip({ diff, version }) {
  const all = entries(diff);
  const review = all.filter((e) => !e.category);
  const rule = all.filter((e) => e.category === 'rule');
  const plain = all.filter((e) => e.category === 'normalised');
  const lead = review.length
    ? `${plural(review.length, 'difference needs', 'differences need')} attention: the builder may lose or change this when it saves the questionnaire.`
    : 'Nothing is lost: the builder writes back everything this questionnaire says.';
  const out = [el('p', 'check-report-summary', `${lead} Read as FHIR ${version}.`, 'structure-summary')];
  if (review.length) out.push(section('unreachable', 'Needs attention', 'Not explained by a version rule or a different way of writing the same thing.', review, 'structure-review'));
  for (const [reason, items] of byReason(rule)) out.push(section('note', `Not allowed in this version: ${reason}`, 'The builder leaves it out when it saves.', items, 'structure-rule'));
  if (plain.length) {
    const box = el('details', 'check-report-reads', null, 'structure-normalised');
    box.append(el('summary', null, `${plural(plain.length, 'difference', 'differences')} that change nothing in meaning — click to list`));
    for (const [reason, items] of byReason(plain)) box.append(el('p', 'check-report-formula-label', `${reason} (${items.length})`), list(items));
    out.push(box);
  }
  return [...out, ...reordered(diff)];
}

/**
 * @param {object} diff the difference between the reference file's questionnaire and the current one, both written back by the builder
 * @returns {HTMLElement[]}
 */
export function renderStructureChanges(diff) {
  const all = entries(diff);
  const lead = all.length || diff.reordered.length
    ? `${plural(all.length, 'difference', 'differences')} between the reference file's questionnaire and the current one.`
    : 'The two questionnaires say the same.';
  const out = [el('p', 'check-report-summary', lead, 'structure-summary')];
  if (all.length) out.push(section('note', 'What changed', 'Both files were read and written back by the builder first, so only differences in content are shown.', all, 'structure-changes'));
  return [...out, ...reordered(diff)];
}
