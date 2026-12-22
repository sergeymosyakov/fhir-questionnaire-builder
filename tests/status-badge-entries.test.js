// @vitest-environment jsdom
// The form's PASS/FAIL badge counts the constraints of items inside repeat entries, each on its own entry.
import { describe, it, expect } from 'vitest';
import { StatusBadge } from '../js/ui/status-badge.js';
import { entryQR } from '../js/fhir/calc.js';
import { buildQR } from '../js/fhir/qr-builder.js';
import { loadFhirpath } from './helpers/fhirpath-node.js';

const fp = loadFhirpath();
const base = { resourceType: 'Questionnaire', item: [{ linkId: 'meds', type: 'group', repeats: true, item: [{ linkId: 'dose', type: 'integer' }] }] };
const dose = { id: 'dose', type: 'item', itemType: 'integer', title: 'Dose', children: [], constraint: [{ key: 'c', severity: 'error', expression: "%resource.repeat(item).where(linkId='dose').answer.empty() or %resource.repeat(item).where(linkId='dose').answer.first().value > 0" }] };
const plain = { id: 'p', type: 'item', itemType: 'text', title: 'Plain', children: [] };
const P = (idx) => [{ id: 'meds', idx }];

function badge(answers = {}) { // answers: 'id@entryIndex' -> value
  const els = { btn: document.createElement('button'), dropdown: document.createElement('div'), wrap: document.createElement('span') };
  const get = (id, path) => answers[`${id}@${path?.length ? path.at(-1).idx : ''}`];
  return { els, b: new StatusBadge({ els, getStore: () => ({ get }) }) };
}
const ctxFor = (values) => ({ fp, qr: buildQR(base, values), envVars: {}, qrFor: (p) => entryQR(base, values, undefined, p) });
const entries = [0, 1].map((i) => ({ node: dose, visible: true, ok: true, path: P(i) }));
const visible = [{ node: plain, visible: true, ok: true }];

const mandatory = { id: 'm', type: 'item', itemType: 'integer', title: 'Must', mandatory: true, children: [] };
const ranged = { id: 'r', type: 'item', itemType: 'integer', title: 'Ranged', _minValue: 1, _maxValue: 10, children: [] };
const entryOf = (node, i) => ({ node, visible: true, ok: true, path: P(i) });

const flag = { id: 'f', type: 'item', itemType: 'checkbox', title: 'Flag', _calculatedExpr: '1', _readOnly: true, children: [] };
const qty = { id: 'q', type: 'item', itemType: 'quantity', title: 'Qty', children: [] };
const link = { id: 'u', type: 'item', itemType: 'url', title: 'Link', children: [] };

describe('status badge and repeat entries: other rules read the entry', () => {
  const ctx = ctxFor({ meds: [{}, {}] });
  const run = (answers, node) => { const { els, b } = badge(answers); b.update({ visible, ctx, entryResults: [entryOf(node, 0), entryOf(node, 1)] }); return els; };
  it('a calculated flag must be true in every entry', () => {
    expect(run({ 'f@0': true, 'f@1': true }, flag).btn.textContent).toContain('PASS');
    const els = run({ 'f@0': true, 'f@1': false }, flag);
    expect(els.btn.textContent).toContain('FAIL');
    expect(els.dropdown.textContent).toContain('Flag (entry 2)');
  });
  it('an incomplete quantity fails only in the entry that has it', () => {
    const els = run({ 'q@0': { value: 1, unit: 'kg' }, 'q@1': { value: 2, incomplete: true } }, qty);
    expect(els.btn.textContent).toContain('FAIL');
    expect(els.dropdown.textContent).toContain('Qty (entry 2)');
    expect(els.dropdown.textContent).not.toContain('Qty (entry 1)');
  });
  it('an answered url is checked in the entry it is in, an unanswered one adds no criterion', () => {
    expect(run({ 'u@0': 'https://a.example', 'u@1': 'not a url' }, link).btn.textContent).toContain('FAIL');
    expect(run({ 'u@0': 'https://a.example' }, link).btn.textContent).toContain('PASS');
  });
});

describe('status badge and repeat entries: required and range rules', () => {
  const ctx = ctxFor({ meds: [{}, {}] });
  it('fails while a required item of an entry is empty, passes once every entry has it', () => {
    const { els, b } = badge({ 'm@0': 4 });
    b.update({ visible, ctx, entryResults: [entryOf(mandatory, 0), entryOf(mandatory, 1)] });
    expect(els.btn.textContent).toContain('FAIL');
    expect(els.dropdown.textContent).toContain('Must (entry 2)');
    const filled = badge({ 'm@0': 4, 'm@1': 7 });
    filled.b.update({ visible, ctx, entryResults: [entryOf(mandatory, 0), entryOf(mandatory, 1)] });
    expect(filled.els.btn.textContent).toContain('PASS');
  });
  it('judges a value range on the entry it belongs to', () => {
    const { els, b } = badge({ 'r@0': 5, 'r@1': 50 });
    b.update({ visible, ctx, entryResults: [entryOf(ranged, 0), entryOf(ranged, 1)] });
    expect(els.btn.textContent).toContain('FAIL');
    expect(els.dropdown.textContent).toContain('Ranged (entry 2)');
    expect(els.dropdown.textContent).not.toContain('Ranged (entry 1)');
  });
});

describe('status badge and repeat entries', () => {
  it('names the entry of a repeat inside a repeat', () => {
    const { els, b } = badge();
    const inner = { node: dose, visible: true, ok: true, path: [{ id: 'meds', idx: 0 }, { id: 'meds', idx: 1 }] };
    b.update({ visible, ctx: { ...ctxFor({ meds: [{ dose: [-3] }, {}] }), qrFor: () => buildQR(base, { meds: [{ dose: [-3] }] }) }, entryResults: [inner] });
    expect(els.dropdown.textContent).toContain('Dose (entry 1.2)');
  });
  it('fails when one entry breaks its constraint', () => {
    const { els, b } = badge();
    b.update({ visible, ctx: ctxFor({ meds: [{ dose: [5] }, { dose: [-3] }] }), entryResults: entries });
    expect(els.btn.textContent).toContain('FAIL');
    expect(els.btn.textContent).toContain('1 issue');
    expect(els.dropdown.textContent).toContain('Dose (entry 2)');
  });
  it('passes when every entry is fine', () => {
    const { els, b } = badge();
    b.update({ visible, ctx: ctxFor({ meds: [{ dose: [5] }, { dose: [3] }] }), entryResults: entries });
    expect(els.btn.textContent).toContain('PASS');
  });
  it.each([
    ['disabled', { disabled: true }],
    ['hidden', { hidden: true }],
    ['not visible', { visible: false }],
    ['a group, not an item', { node: { ...dose, type: 'group' } }],
  ])('skips an entry result that is %s', (_name, change) => {
    const { els, b } = badge();
    const off = [{ ...entries[0] }, { ...entries[1], ...change }];
    b.update({ visible, ctx: ctxFor({ meds: [{ dose: [5] }, { dose: [-3] }] }), entryResults: off });
    expect(els.btn.textContent).toContain('PASS');
  });
  it('does not need entry results', () => {
    const { els, b } = badge();
    b.update({ visible, ctx: ctxFor({ meds: [{ dose: [-3] }] }) });
    expect(els.wrap.style.display).toBe('none'); // no criterion at all
  });
});
