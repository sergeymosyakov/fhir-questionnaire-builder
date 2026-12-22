// Tests for buildQR / buildQRItem in js/fhir/qr-builder.js.
// Both functions are pure (no state imports) — no mocking needed.

import { describe, it, expect } from 'vitest';
import { buildQR as _buildQR, dropItemText } from '../js/fhir/qr-builder.js';
import { FHIR } from '../js/fhir/urls/fhir.js';

// The store now represents answers as a tree { linkId: [rows] }. These tests were
// written with scalar value maps { linkId: value }; wrap scalars into single-row
// arrays so the assertions on the produced QR stay unchanged.
const bq = (fhir, vals = {}) =>
  _buildQR(fhir, Object.fromEntries(
    Object.entries(vals).map(([k, v]) => [k, Array.isArray(v) ? v : [v]])
  ));

// ── buildQR — top-level structure ─────────────────────────────────────────────
describe('buildQR — structure', () => {
  it('returns a QuestionnaireResponse resource', () => {
    const qr = bq({ item: [] }, {});
    expect(qr.resourceType).toBe('QuestionnaireResponse');
    expect(qr.status).toBe('in-progress');
  });

  it('uses questionnaire url when present', () => {
    const qr = bq({ url: 'https://example.org/q1', item: [] }, {});
    expect(qr.questionnaire).toBe('https://example.org/q1');
  });

  it('falls back to id when no url', () => {
    const qr = bq({ id: 'q-001', item: [] }, {});
    expect(qr.questionnaire).toBe('q-001');
  });

  it('returns empty item array for empty questionnaire', () => {
    const qr = bq({ item: [] }, {});
    expect(qr.item).toEqual([]);
  });
});

// ── group items ───────────────────────────────────────────────────────────────
describe('buildQR — group items', () => {
  it('group children go directly under item[], no answer', () => {
    const fhir = {
      item: [{
        linkId: 'g1', type: 'group',
        item: [{ linkId: 'q1', type: 'string' }],
      }],
    };
    const qr = bq(fhir, { q1: 'hello' });
    const g = qr.item[0];
    expect(g.linkId).toBe('g1');
    expect(g.answer).toBeUndefined();
    expect(g.item[0].linkId).toBe('q1');
    expect(g.item[0].answer[0].valueString).toBe('hello');
  });

  it('group with no children produces no item array', () => {
    const fhir = { item: [{ linkId: 'g1', type: 'group', item: [] }] };
    const qr = bq(fhir, {});
    expect(qr.item[0].item).toBeUndefined();
  });
});

// ── leaf questions — answer types ─────────────────────────────────────────────
describe('buildQR — leaf answer types', () => {
  const mkFhir = (linkId, type) => ({ item: [{ linkId, type }] });

  it('boolean true', () => {
    const qr = bq(mkFhir('q', 'boolean'), { q: true });
    expect(qr.item[0].answer[0].valueBoolean).toBe(true);
  });

  it('boolean false', () => {
    const qr = bq(mkFhir('q', 'boolean'), { q: false });
    expect(qr.item[0].answer[0].valueBoolean).toBe(false);
  });

  it('string value', () => {
    const qr = bq(mkFhir('q', 'string'), { q: 'hello' });
    expect(qr.item[0].answer[0].valueString).toBe('hello');
  });

  it('text value', () => {
    const qr = bq(mkFhir('q', 'text'), { q: 'my text' });
    expect(qr.item[0].answer[0].valueString).toBe('my text');
  });

  it('decimal value', () => {
    const qr = bq(mkFhir('q', 'decimal'), { q: 3.14 });
    expect(qr.item[0].answer[0].valueDecimal).toBe(3.14);
  });

  it('integer value', () => {
    const qr = bq(mkFhir('q', 'integer'), { q: 42 });
    expect(qr.item[0].answer[0].valueInteger).toBe(42);
  });

  it('choice → valueCoding', () => {
    const qr = bq(mkFhir('q', 'choice'), { q: 'opt1' });
    expect(qr.item[0].answer[0].valueCoding).toEqual({ code: 'opt1' });
  });

  it('open-choice: a picked option is a valueCoding, typed text is a valueString', () => {
    const fhir = mkFhir('q', 'open-choice');
    expect(bq(fhir, { q: { code: 'a', display: 'A', system: 'http://s' } }).item[0].answer[0].valueCoding)
      .toEqual({ code: 'a', display: 'A', system: 'http://s' });
    expect(bq(fhir, { q: 'custom' }).item[0].answer[0]).toEqual({ valueString: 'custom' });
  });

  it('quantity keeps the unit system and code when the store has them', () => {
    const qr = bq(mkFhir('q', 'quantity'), { q: { value: 150, unit: '[lb_av]', system: 'http://unitsofmeasure.org', code: '[lb_av]' } });
    expect(qr.item[0].answer[0].valueQuantity).toEqual({ value: 150, unit: '[lb_av]', system: 'http://unitsofmeasure.org', code: '[lb_av]' });
  });

  it('quantity → valueQuantity with value and unit', () => {
    const qr = bq(mkFhir('q', 'quantity'), { q: { value: 70, unit: 'kg' } });
    expect(qr.item[0].answer[0].valueQuantity).toEqual({ value: 70, unit: 'kg' });
    expect(qr.item[0].answer[0].valueDecimal).toBeUndefined();
  });

  it('url → valueUri', () => {
    const qr = bq(mkFhir('q', 'url'), { q: 'https://example.org' });
    expect(qr.item[0].answer[0].valueUri).toBe('https://example.org');
    expect(qr.item[0].answer[0].valueString).toBeUndefined();
  });

  it('unknown type falls back to valueString', () => {
    const qr = bq(mkFhir('q', 'string'), { q: 'text' });
    expect(qr.item[0].answer[0].valueString).toBe('text');
  });
});

// ── unanswered items ──────────────────────────────────────────────────────────
describe('buildQR — unanswered items', () => {
  it('no answer node when question not in values', () => {
    const fhir = { item: [{ linkId: 'q1', type: 'string' }] };
    const qr = bq(fhir, {});
    expect(qr.item[0].answer).toBeUndefined();
  });

  it('boolean with undefined value → no answer', () => {
    const fhir = { item: [{ linkId: 'q1', type: 'boolean' }] };
    const qr = bq(fhir, {});
    expect(qr.item[0].answer).toBeUndefined();
  });

  it('preserves linkId on unanswered item', () => {
    const fhir = { item: [{ linkId: 'q1', type: 'string' }] };
    const qr = bq(fhir, {});
    expect(qr.item[0].linkId).toBe('q1');
  });
});

// ── non-group question with sub-items ─────────────────────────────────────────
describe('buildQR — question whose children hold nothing', () => {
  const help = { linkId: 'h', type: 'display', text: 'a hint' };
  it('an unanswered question with only a hint has no answer (it is unanswered, not an answer without a value)', () => {
    const qr = bq({ item: [{ linkId: 'p', type: 'string', item: [help] }] });
    expect(qr.item[0].answer).toBeUndefined();
  });
  it('the same question answered keeps its value and the hint', () => {
    const ans = bq({ item: [{ linkId: 'p', type: 'string', item: [help] }] }, { p: 'x' }).item[0].answer[0];
    expect(ans.valueString).toBe('x');
    expect(ans.item).toEqual([{ linkId: 'h' }]);
  });
  it('an unanswered question keeps the answer of a child that was answered', () => {
    const qr = bq({ item: [{ linkId: 'p', type: 'string', item: [help, { linkId: 'c', type: 'string' }] }] }, { c: 'detail' });
    expect(qr.item[0].answer[0].item.find((i) => i.linkId === 'c').answer[0].valueString).toBe('detail');
  });
  it('a deeper answered child counts too', () => {
    const fhir = { item: [{ linkId: 'p', type: 'string', item: [{ linkId: 'q', type: 'string', item: [{ linkId: 'c', type: 'string' }] }] }] };
    expect(bq(fhir, { c: 'deep' }).item[0].answer).toHaveLength(1);
  });
});

describe('buildQR — question with nested sub-items', () => {
  it('answer contains value + nested item', () => {
    const fhir = {
      item: [{
        linkId: 'parent', type: 'boolean',
        item: [{ linkId: 'child', type: 'string' }],
      }],
    };
    const qr = bq(fhir, { parent: true, child: 'detail' });
    const ans = qr.item[0].answer[0];
    expect(ans.valueBoolean).toBe(true);
    expect(ans.item[0].answer[0].valueString).toBe('detail');
  });

  it.each([
    ['integer', 7, { valueInteger: 7 }],
    ['date', '2024-01-02', { valueDate: '2024-01-02' }],
    ['choice', 'a', { valueCoding: { code: 'a' } }],
  ])('%s parent with sub-items keeps its own answer', (type, value, expected) => {
    const fhir = { item: [{ linkId: 'p', type, item: [{ linkId: 'c', type: 'string' }] }] };
    const ans = bq(fhir, { p: value, c: 'note' }).item[0].answer[0];
    expect(ans).toMatchObject(expected);
    expect(ans.item[0].answer[0].valueString).toBe('note');
  });

  it('string parent with sub-items includes valueString', () => {
    const fhir = {
      item: [{
        linkId: 'p', type: 'string',
        item: [{ linkId: 'c', type: 'string' }],
      }],
    };
    const qr = bq(fhir, { p: 'yes', c: 'note' });
    expect(qr.item[0].answer[0].valueString).toBe('yes');
  });
});

// ── deep nesting ──────────────────────────────────────────────────────────────
describe('buildQR — deep nesting', () => {
  it('3-level group nesting', () => {
    const fhir = {
      item: [{
        linkId: 'g1', type: 'group',
        item: [{
          linkId: 'g2', type: 'group',
          item: [{ linkId: 'leaf', type: 'string' }],
        }],
      }],
    };
    const qr = bq(fhir, { leaf: 'deep value' });
    const leaf = qr.item[0].item[0].item[0];
    expect(leaf.linkId).toBe('leaf');
    expect(leaf.answer[0].valueString).toBe('deep value');
  });
});

// ── multiple root items ───────────────────────────────────────────────────────
describe('buildQR — multiple items', () => {
  it('all root items included', () => {
    const fhir = {
      item: [
        { linkId: 'a', type: 'string' },
        { linkId: 'b', type: 'boolean' },
        { linkId: 'c', type: 'decimal' },
      ],
    };
    const qr = bq(fhir, { a: 'hello', b: true, c: 1.5 });
    expect(qr.item).toHaveLength(3);
    expect(qr.item[1].answer[0].valueBoolean).toBe(true);
  });
});

// ── type → value[x] mapping (regression: correct key for FHIRPath expressions) ──
describe('buildQR — type to value[x] mapping', () => {
  it('decimal type → valueDecimal (use .answer.valueDecimal in FHIRPath)', () => {
    const qr = bq({ item: [{ linkId: 'q', type: 'decimal' }] }, { q: 3.5 });
    expect(qr.item[0].answer[0].valueDecimal).toBe(3.5);
    expect(qr.item[0].answer[0].valueInteger).toBeUndefined();
  });

  it('integer type → valueInteger (use .answer.valueInteger in FHIRPath)', () => {
    const qr = bq({ item: [{ linkId: 'q', type: 'integer' }] }, { q: 5 });
    expect(qr.item[0].answer[0].valueInteger).toBe(5);
    expect(qr.item[0].answer[0].valueDecimal).toBeUndefined();
  });

  it('integer parses string input', () => {
    const qr = bq({ item: [{ linkId: 'q', type: 'integer' }] }, { q: '7' });
    expect(qr.item[0].answer[0].valueInteger).toBe(7);
  });

  it('decimal parses string input', () => {
    const qr = bq({ item: [{ linkId: 'q', type: 'decimal' }] }, { q: '2.5' });
    expect(qr.item[0].answer[0].valueDecimal).toBe(2.5);
  });

  it('string type → valueString', () => {
    const qr = bq({ item: [{ linkId: 'q', type: 'string' }] }, { q: 'hello' });
    expect(qr.item[0].answer[0].valueString).toBe('hello');
  });

  it('boolean type → valueBoolean', () => {
    const qr = bq({ item: [{ linkId: 'q', type: 'boolean' }] }, { q: true });
    expect(qr.item[0].answer[0].valueBoolean).toBe(true);
  });

  it('quantity type \u2192 valueQuantity (value + unit preserved)', () => {
    const qr = bq({ item: [{ linkId: 'q', type: 'quantity' }] }, { q: { value: 75, unit: 'kg' } });
    expect(qr.item[0].answer[0].valueQuantity).toEqual({ value: 75, unit: 'kg' });
    expect(qr.item[0].answer[0].valueDecimal).toBeUndefined();
  });

  it('choice type → valueCoding (use .answer.valueCoding.code in FHIRPath)', () => {
    const qr = bq({ item: [{ linkId: 'q', type: 'choice' }] }, { q: 'opt1' });
    expect(qr.item[0].answer[0].valueCoding.code).toBe('opt1');
  });

  it('reference type → valueReference', () => {
    const qr = bq({ item: [{ linkId: 'q', type: 'reference' }] }, { q: { reference: 'Practitioner/123' } });
    expect(qr.item[0].answer[0].valueReference).toEqual({ reference: 'Practitioner/123' });
    expect(qr.item[0].answer[0].valueString).toBeUndefined();
  });
});

// ── ordinalValue in QR answers ────────────────────────────────────────────────
const ORDINAL_URL = FHIR.ordinalValue;

describe('buildQR — ordinalValue in valueCoding answers', () => {
  const mkChoiceFhir = answerOption => ({
    item: [{ linkId: 'q', type: 'choice', answerOption }],
  });

  it('no answerOption → plain valueCoding with code only', () => {
    const qr = bq(mkChoiceFhir([]), { q: 'opt1' });
    const vc = qr.item[0].answer[0].valueCoding;
    expect(vc.code).toBe('opt1');
    expect(vc.extension).toBeUndefined();
    expect(vc.system).toBeUndefined();
    expect(vc.display).toBeUndefined();
  });

  it('matching answerOption with ordinalValue on answerOption.extension', () => {
    const answerOption = [{
      extension: [{ url: ORDINAL_URL, valueDecimal: 3 }],
      valueCoding: { code: 'opt1', display: 'Option 1', system: 'https://example.org' },
    }];
    const qr = bq(mkChoiceFhir(answerOption), { q: 'opt1' });
    const vc = qr.item[0].answer[0].valueCoding;
    expect(vc.code).toBe('opt1');
    expect(vc.extension).toEqual([{ url: ORDINAL_URL, valueDecimal: 3 }]);
    expect(vc.display).toBe('Option 1');
    expect(vc.system).toBe('https://example.org');
  });

  it('matching answerOption with ordinalValue on valueCoding.extension (fallback)', () => {
    const answerOption = [{
      valueCoding: {
        code: 'opt2', display: 'Option 2',
        extension: [{ url: ORDINAL_URL, valueDecimal: 7 }],
      },
    }];
    const qr = bq(mkChoiceFhir(answerOption), { q: 'opt2' });
    const vc = qr.item[0].answer[0].valueCoding;
    expect(vc.code).toBe('opt2');
    expect(vc.extension).toEqual([{ url: ORDINAL_URL, valueDecimal: 7 }]);
  });

  it('answerOption with no ordinalValue → no extension on valueCoding', () => {
    const answerOption = [{ valueCoding: { code: 'opt1', display: 'Option 1' } }];
    const qr = bq(mkChoiceFhir(answerOption), { q: 'opt1' });
    const vc = qr.item[0].answer[0].valueCoding;
    expect(vc.code).toBe('opt1');
    expect(vc.display).toBe('Option 1');
    expect(vc.extension).toBeUndefined();
  });

  it('non-matching code → no enrichment (no system/display/extension)', () => {
    const answerOption = [{
      extension: [{ url: ORDINAL_URL, valueDecimal: 5 }],
      valueCoding: { code: 'other', display: 'Other', system: 'https://example.org' },
    }];
    const qr = bq(mkChoiceFhir(answerOption), { q: 'unknown' });
    const vc = qr.item[0].answer[0].valueCoding;
    expect(vc.code).toBe('unknown');
    expect(vc.extension).toBeUndefined();
    expect(vc.system).toBeUndefined();
  });

  it('open-choice also enriched with ordinalValue', () => {
    const answerOption = [{
      extension: [{ url: ORDINAL_URL, valueDecimal: 1 }],
      valueCoding: { code: 'la1', display: 'Not at all' },
    }];
    const fhir = { item: [{ linkId: 'q', type: 'open-choice', answerOption }] };
    const qr = bq(fhir, { q: { code: 'la1', display: 'Not at all' } });
    const vc = qr.item[0].answer[0].valueCoding;
    expect(vc.extension).toEqual([{ url: ORDINAL_URL, valueDecimal: 1 }]);
  });

  it('multiple answers — each gets correct ordinalValue', () => {
    const answerOption = [
      { extension: [{ url: ORDINAL_URL, valueDecimal: 0 }], valueCoding: { code: 'a0', display: 'None' } },
      { extension: [{ url: ORDINAL_URL, valueDecimal: 1 }], valueCoding: { code: 'a1', display: 'Once' } },
    ];
    const fhir = { item: [{ linkId: 'q', type: 'choice', answerOption }] };
    const values = { q: ['a0', 'a1'] };
    const qr = bq(fhir, values);
    expect(qr.item[0].answer[0].valueCoding.extension[0].valueDecimal).toBe(0);
    expect(qr.item[0].answer[1].valueCoding.extension[0].valueDecimal).toBe(1);
  });
});

// ── buildQR — checklist (check-box itemControl) ──────────────────────────────
describe('buildQR — checklist multi-value', () => {
  it('splits comma-separated value into multiple answers for a repeating check-box choice', () => {
    const ctl = { url: FHIR.itemControl, valueCodeableConcept: { coding: [{ code: 'check-box' }] } };
    const fhir = { item: [{ linkId: 'q', type: 'choice', repeats: true, extension: [ctl] }] };
    const qr = bq(fhir, { q: 'a,b,c' });
    expect(qr.item[0].answer).toHaveLength(3);
    expect(qr.item[0].answer[0].valueCoding.code).toBe('a');
    expect(qr.item[0].answer[1].valueCoding.code).toBe('b');
    expect(qr.item[0].answer[2].valueCoding.code).toBe('c');
  });

  it('single value for repeating choice produces one answer', () => {
    const fhir = { item: [{ linkId: 'q', type: 'choice', repeats: true }] };
    const qr = bq(fhir, { q: 'a' });
    expect(qr.item[0].answer).toHaveLength(1);
    expect(qr.item[0].answer[0].valueCoding.code).toBe('a');
  });

  it('non-repeating choice with comma is NOT split', () => {
    const fhir = { item: [{ linkId: 'q', type: 'choice' }] };
    const qr = bq(fhir, { q: 'a,b' });
    expect(qr.item[0].answer).toHaveLength(1);
    expect(qr.item[0].answer[0].valueCoding.code).toBe('a,b');
  });
});

// ── buildQR — || fallback branches ────────────────────────────────────────────
describe('buildQR — fallback branches', () => {
  it('questionnaire field is omitted when url and id are absent', () => {
    expect(bq({ item: [] }, {})).not.toHaveProperty('questionnaire');
  });

  it.each([['integer', 'not-a-number'], ['integer', ''], ['decimal', 'abc'], ['decimal', '']])('a %s answer of %j is omitted, not exported as 0', (type, v) => {
    expect(bq({ item: [{ linkId: 'q', type }] }, { q: v }).item[0].answer).toBeUndefined();
  });

  it('a real zero is still exported', () => {
    expect(bq({ item: [{ linkId: 'q', type: 'integer' }] }, { q: '0' }).item[0].answer[0].valueInteger).toBe(0);
    expect(bq({ item: [{ linkId: 'q', type: 'decimal' }] }, { q: 0 }).item[0].answer[0].valueDecimal).toBe(0);
  });

  it('a quantity without a unit text has no empty unit', () => {
    expect(bq({ item: [{ linkId: 'q', type: 'quantity' }] }, { q: { value: '5', unit: '' } }).item[0].answer[0].valueQuantity).toEqual({ value: 5 });
  });

  it.each([{}, { value: '', unit: 'kg' }, { value: null }])('cleared quantity %j emits no answer', (q) => {
    const qr = bq({ item: [{ linkId: 'q', type: 'quantity' }] }, { q });
    expect(qr.item[0].answer).toBeUndefined();
  });

  it('quantity zero is a real value', () => {
    const qr = bq({ item: [{ linkId: 'q', type: 'quantity' }] }, { q: { value: 0, unit: 'kg' } });
    expect(qr.item[0].answer[0].valueQuantity).toEqual({ value: 0, unit: 'kg' });
  });

  it.each([{}, { reference: '' }, { display: 'Dr. Who' }])('reference %j without a reference string emits no answer', (r) => {
    const qr = bq({ item: [{ linkId: 'q', type: 'reference' }] }, { q: r });
    expect(qr.item[0].answer).toBeUndefined();
  });

  it('choice with valueReference options or display-only match falls back to valueCoding code (known limit)', () => {
    const fhir = { item: [{ linkId: 'q', type: 'choice', answerOption: [
      { valueReference: { reference: 'Patient/1', display: 'P1' } },
      { valueCoding: { code: 'a', display: 'Alpha' } },
    ] }] };
    expect(bq(fhir, { q: 'Patient/1' }).item[0].answer[0]).toEqual({ valueCoding: { code: 'Patient/1' } });
    expect(bq(fhir, { q: 'Alpha' }).item[0].answer[0]).toEqual({ valueCoding: { code: 'Alpha' } });
  });

  it('linkIds named like Object.prototype members build without throwing', () => {
    const fhir = { item: [{ linkId: 'toString', type: 'string' }, { linkId: 'constructor', type: 'group', repeats: true, item: [{ linkId: 'hasOwnProperty', type: 'string' }] }] };
    const qr = _buildQR(fhir, {});
    expect(qr.item).toHaveLength(2);
  });

  it('non-group boolean item with children embeds sub-items in answer', () => {
    const fhir = { item: [{
      linkId: 'q', type: 'boolean',
      item: [{ linkId: 'q.1', type: 'string' }],
    }]};
    const qr = bq(fhir, { q: true, 'q.1': 'follow-up' });
    expect(qr.item[0].answer[0].valueBoolean).toBe(true);
    expect(qr.item[0].answer[0].item).toHaveLength(1);
  });

  it('non-group string item with children embeds sub-items in answer', () => {
    const fhir = { item: [{
      linkId: 'q', type: 'string',
      item: [{ linkId: 'q.1', type: 'string' }],
    }]};
    const qr = bq(fhir, { q: 'yes', 'q.1': 'detail' });
    expect(qr.item[0].answer[0].valueString).toBe('yes');
    expect(qr.item[0].answer[0].item).toHaveLength(1);
  });
});

describe('buildQR — a quantity entered in part', () => {
  it('exports no answer for it', () => {
    const base = { resourceType: 'Questionnaire', item: [{ linkId: 'dose', type: 'quantity' }] };
    const qr = _buildQR(base, { dose: [{ incomplete: true, pending: { value: '5', unit: '' } }] });
    expect(JSON.stringify(qr)).not.toContain('valueQuantity');
  });
});

// ── buildQR — the question text, for expressions that look at it ─────────────
describe('buildQR — itemText option', () => {
  const fhir = { item: [{ linkId: 'g', type: 'group', text: 'Group', item: [{ linkId: 'a', type: 'string', text: 'Question A' }, { linkId: 'n', type: 'integer' }] }] };
  const values = { a: [['x']].flat() };

  it('writes no text by default: the response to export has none', () => {
    const qr = _buildQR(fhir, values);
    expect(JSON.stringify(qr)).not.toContain('"text"');
  });

  it('writes the text of every item that has one when asked, groups and questions alike', () => {
    const qr = _buildQR(fhir, values, undefined, { itemText: true });
    expect(qr.item[0].text).toBe('Group');
    expect(qr.item[0].item[0]).toMatchObject({ linkId: 'a', text: 'Question A' });
    expect(qr.item[0].item[1]).not.toHaveProperty('text'); // no text, none written
  });

  it('lets an expression ask for the text', () => {
    const qr = _buildQR(fhir, values, undefined, { itemText: true });
    expect(JSON.stringify(qr)).toContain('Question A');
  });

  it('is taken out again with dropItemText, in groups and in answers that hold items', () => {
    const nested = { item: [{ linkId: 'p', type: 'string', text: 'Parent', item: [{ linkId: 'c', type: 'string', text: 'Child' }] }] };
    const qr = _buildQR(nested, { p: ['x'] }, undefined, { itemText: true });
    expect(JSON.stringify(qr)).toContain('Child');
    expect(JSON.stringify(dropItemText(qr))).not.toContain('"text"');
  });
});
