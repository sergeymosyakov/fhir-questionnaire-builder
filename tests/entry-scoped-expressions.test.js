// Constraints and enableWhenExpression inside a repeating group read that entry's own answers.
import { describe, it, expect } from 'vitest';
import { entryQR } from '../js/fhir/calc.js';
import { buildQR } from '../js/fhir/qr-builder.js';
import { evalConstraints, scopedQR } from '../js/fhir/form-checks.js';
import { evaluateNode } from '../js/eval.js';
import { loadFhirpath } from './helpers/fhirpath-node.js';

const fp = loadFhirpath();
const ans = (id) => `%resource.repeat(item).where(linkId='${id}').answer`;
const base = {
  resourceType: 'Questionnaire',
  item: [
    { linkId: 'meds', type: 'group', repeats: true, item: [
      { linkId: 'dose', type: 'integer' },
      { linkId: 'note', type: 'string' },
      { linkId: 'doses', type: 'group', repeats: true, item: [{ linkId: 'mg', type: 'integer' }] },
    ] },
  ],
};
const values = { meds: [{ dose: [5], doses: [{ mg: [1] }, { mg: [9] }] }, { dose: [-3], doses: [{ mg: [7] }] }] };
const qr = buildQR(base, values);
const ctx = { fp, qr, envVars: {}, answerStore: {}, qrFor: (path) => entryQR(base, values, undefined, path) };
const at = (...idx) => [{ id: 'meds', idx: idx[0] }, ...(idx.length > 1 ? [{ id: 'doses', idx: idx[1] }] : [])];
const dose = { constraint: [{ key: 'c', severity: 'error', expression: `${ans('dose')}.empty() or ${ans('dose')}.first().value > 0` }] };

describe('constraint inside a repeating group', () => {
  it('fails only the entry whose own answer breaks it', () => {
    expect(evalConstraints(dose, fp, scopedQR(ctx, at(0)), {})).toBe(true);
    expect(evalConstraints(dose, fp, scopedQR(ctx, at(1)), {})).toBe(false);
  });
  it('judges a value limit per entry: 50 fails, 2 passes', () => {
    const lim = { constraint: [{ key: 'c', severity: 'error', expression: `${ans('dose')}.first().value < 10` }] };
    const v = { meds: [{ dose: [50] }, { dose: [2] }] };
    const c = { fp, qr: buildQR(base, v), qrFor: (path) => entryQR(base, v, undefined, path) };
    expect(evalConstraints(lim, fp, scopedQR(c, at(0)), {})).toBe(false);
    expect(evalConstraints(lim, fp, scopedQR(c, at(1)), {})).toBe(true);
  });
  it('reads the first entry for every entry when the response is not scoped', () => {
    expect(evalConstraints(dose, fp, scopedQR(ctx, []), {})).toBe(true);
  });
  it('sees one entry of a nested group, inside the entry it sits in', () => {
    const mg = { constraint: [{ key: 'c', severity: 'error', expression: `${ans('mg')}.first().value < 5` }] };
    expect(evalConstraints(mg, fp, scopedQR(ctx, at(0, 0)), {})).toBe(true);
    expect(evalConstraints(mg, fp, scopedQR(ctx, at(0, 1)), {})).toBe(false);
    expect(evalConstraints(mg, fp, scopedQR(ctx, at(1, 0)), {})).toBe(false);
  });
});

describe('%whole inside a repeating group', () => {
  const sum = { constraint: [{ key: 'c', severity: 'error', expression: `%whole.repeat(item).where(linkId='dose').answer.value.sum() <= 100` }] };
  const own = { constraint: [{ key: 'c', severity: 'error', expression: `${ans('dose')}.value.sum() <= 100` }] };
  const v = { meds: [{ dose: [60] }, { dose: [70] }] };
  const c = { qr: buildQR(base, v), qrFor: (path) => entryQR(base, v, undefined, path) };
  it('lets a rule add up every entry, while %resource stays the entry', () => {
    for (const i of [0, 1]) {
      expect(evalConstraints(sum, fp, scopedQR(c, at(i)), { whole: c.qr })).toBe(false); // 60 + 70 > 100
      expect(evalConstraints(own, fp, scopedQR(c, at(i)), { whole: c.qr })).toBe(true);
    }
  });
});

describe('enableWhenExpression inside a repeating group', () => {
  const node = { id: 'note', type: 'item', itemType: 'text', children: [], enableWhenExpression: `${ans('dose')}.first().value > 0` };
  const visibleAt = (path, c = ctx) => { const r = []; evaluateNode(node, c, r, false, path); return r[0].visible; };
  it('follows its own entry', () => {
    expect(visibleAt(at(0))).toBe(true);
    expect(visibleAt(at(1))).toBe(false);
  });
  it('without a scoped response every entry follows the first one', () => {
    const { qrFor: _qrFor, ...unscoped } = ctx;
    expect(visibleAt(at(1), unscoped)).toBe(true);
  });
});

describe('scopedQR', () => {
  it('is the whole response outside a repeat and when no entry builder is given', () => {
    expect(scopedQR(ctx, [])).toBe(qr);
    expect(scopedQR(ctx, undefined)).toBe(qr);
    expect(scopedQR({ qr }, at(1))).toBe(qr);
  });
  it('holds only the entry at the path', () => {
    const json = JSON.stringify(scopedQR(ctx, at(1)));
    expect(json).toContain('"valueInteger":-3');
    expect(json).not.toContain('"valueInteger":5');
  });
  it('does not throw for an entry that has no stored answers yet', () => {
    const fresh = { meds: [{ dose: [5] }] };
    expect(() => entryQR(base, fresh, undefined, at(3))).not.toThrow();
    expect(() => entryQR(base, {}, undefined, at(0))).not.toThrow();
  });
});
