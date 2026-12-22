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

function badge() {
  const els = { btn: document.createElement('button'), dropdown: document.createElement('div'), wrap: document.createElement('span') };
  return { els, b: new StatusBadge({ els, getStore: () => ({ get: () => undefined }) }) };
}
const ctxFor = (values) => ({ fp, qr: buildQR(base, values), envVars: {}, qrFor: (p) => entryQR(base, values, undefined, p) });
const entries = [0, 1].map((i) => ({ node: dose, visible: true, ok: true, path: P(i) }));
const visible = [{ node: plain, visible: true, ok: true }];

describe('status badge and repeat entries', () => {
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
