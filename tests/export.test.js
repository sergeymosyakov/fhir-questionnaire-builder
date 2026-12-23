// Tests for export helpers.
// export.js imports reactive state — we mock ../js/state.js.

import { describe, it, expect, vi, beforeAll } from 'vitest';
import { FHIR } from '../js/fhir/urls/fhir.js';
import { APP_URL } from '../js/fhir/urls/app.js';
import { parseOptions } from '../js/utils.js';

// Minimal state mock — buildFHIRObject reads questDoc via _svc
const _tree = [];
const _questVariables = [];
const _questContained = [];
const _questMeta = { id: '', url: '', version: '', title: '', status: 'draft', publisher: '', description: '',
  name: '', date: '', subjectType: [], purpose: '', copyright: '', approvalDate: '', lastReviewDate: '',
  effectivePeriodStart: '', effectivePeriodEnd: '', replaces: [], _rawQuestExtensions: [],
  _rawText: null,
  _rawContact: null, _rawUseContext: null, _rawJurisdiction: null, _rawCode: null };
const _questDoc = { tree: _tree, meta: _questMeta, rawFhir: null, variables: _questVariables, contained: _questContained };

vi.mock('../js/state.js', () => ({
  questDoc:        _questDoc,
  answerStore:     { data: {}, get: () => undefined, getAll: () => [] },
  calcFormOk:      () => true,
  isMandatory:     () => false,
  CHECKABLE_TYPES: new Set(),
  resetSeq:        () => {},
  NONEMPTY_TYPES:  new Set(),
}));

const { buildFHIRObject } = await import('../js/fhir/export.js');
const { AppEvents, EventState } = await import('../js/events.js');
EventState._set(AppEvents.APP_CONTEXT_READY, { questDoc: _questDoc });

// `options` shorthand ("code=label,...") is converted to _rawAnswerOptions —
// the only field the production code reads.
function _withRawOpts(n) {
  const out = { ...n };
  if (out.options !== undefined) {
    if (!out._rawAnswerOptions && out.options) {
      out._rawAnswerOptions = parseOptions(out.options).map(({ code, display }) => ({ valueCoding: { code, display } }));
    }
    delete out.options;
  }
  if (out.children) out.children = out.children.map(_withRawOpts);
  return out;
}

// Helper: reset tree and run buildFHIRObject
function build(nodes, title = 'Test Q', vars = []) {
  _tree.splice(0, _tree.length, ...nodes.map(_withRawOpts));
  _questVariables.splice(0, _questVariables.length, ...vars);
  _questDoc.rawFhir = { title };
  return buildFHIRObject();
}

// ── basic structure ───────────────────────────────────────────────────────────
describe('buildFHIRObject — structure', () => {
  it('produces a FHIR R4 Questionnaire', () => {
    const q = build([]);
    expect(q.resourceType).toBe('Questionnaire');
    expect(q.status).toBe('draft');
    expect(q.subjectType).toBeUndefined();
  });

  it('exports subjectType when set', () => {
    _questMeta.subjectType = ['Patient', 'Practitioner'];
    const q = buildFHIRObject();
    expect(q.subjectType).toEqual(['Patient', 'Practitioner']);
    _questMeta.subjectType = [];
  });

  it('omits subjectType when empty', () => {
    _questMeta.subjectType = [];
    const q = buildFHIRObject();
    expect(q.subjectType).toBeUndefined();
  });

  it('uses the questionnaire title', () => {
    _questMeta.title = 'My Survey';
    const q = build([], 'Imported Title');
    expect(q.title).toBe('My Survey');
    _questMeta.title = '';
  });

  it('falls back to Untitled Questionnaire when rawFhir has no title', () => {
    _questDoc.rawFhir = null;
    _tree.splice(0);
    const q = buildFHIRObject();
    expect(q.title).toBe('Untitled Questionnaire');
  });
});

// ── item type mapping ─────────────────────────────────────────────────────────
describe('buildFHIRObject — item type mapping', () => {
  const cases = [
    ['checkbox',    'boolean'],
    ['integer',     'integer'],
    ['decimal',     'decimal'],
    ['number',       'decimal'],
    ['text',        'string'],
    ['date',        'date'],
    ['url',         'url'],
    ['select',      'choice'],
    ['radio',       'choice'],
    ['open-choice', 'open-choice'],
    ['attachment',  'attachment'],
    ['display',     'display'],
  ];

  for (const [itemType, fhirType] of cases) {
    it(`maps ${itemType} → ${fhirType}`, () => {
      const q = build([{ id: 'q1', type: 'item', title: 'Q', itemType }]);
      expect(q.item[0].type).toBe(fhirType);
    });
  }
});

// ── required field ────────────────────────────────────────────────────────────
describe('buildFHIRObject — required', () => {
  it('exports required:true when mandatory=true', () => {
    const q = build([{ id: 'q1', type: 'item', title: 'Q', itemType: 'text', mandatory: true }]);
    expect(q.item[0].required).toBe(true);
  });

  it('omits required when mandatory=false', () => {
    const q = build([{ id: 'q1', type: 'item', title: 'Q', itemType: 'text', mandatory: false }]);
    expect(q.item[0].required).toBeUndefined();
  });
});

// ── repeats ───────────────────────────────────────────────────────────────────
describe('buildFHIRObject — repeats', () => {
  it('exports repeats:true when node.repeats is true', () => {
    const q = build([{ id: 'q1', type: 'item', title: 'Q', itemType: 'text', repeats: true }]);
    expect(q.item[0].repeats).toBe(true);
  });

  it('omits repeats when node.repeats is false', () => {
    const q = build([{ id: 'q1', type: 'item', title: 'Q', itemType: 'text', repeats: false }]);
    expect(q.item[0].repeats).toBeUndefined();
  });

  it('omits repeats when node.repeats is absent', () => {
    const q = build([{ id: 'q1', type: 'item', title: 'Q', itemType: 'text' }]);
    expect(q.item[0].repeats).toBeUndefined();
  });
});

// ── enableWhen ────────────────────────────────────────────────────────────────
describe('buildFHIRObject — enableWhen', () => {
  it('exports enableWhen array directly', () => {
    const q = build([{
      id: 'q1', type: 'item', title: 'Q', itemType: 'text',
      enableWhen: [{ question: 'age-item', operator: '=', answerBoolean: true }],
      enableBehavior: 'all',
    }]);
    expect(q.item[0].enableWhen).toHaveLength(1);
    expect(q.item[0].enableWhen[0].question).toBe('age-item');
    expect(q.item[0].enableWhen[0].operator).toBe('=');
    expect(q.item[0].enableWhen[0].answerBoolean).toBe(true);
  });

  it('drops a condition row with no question', () => {
    const q = build([{
      id: 'q1', type: 'item', title: 'Q', itemType: 'text',
      enableWhen: [{ question: '', operator: '=', answerBoolean: true }, { question: 'a', operator: '=', answerBoolean: true }],
    }]);
    expect(q.item[0].enableWhen).toEqual([{ question: 'a', operator: '=', answerBoolean: true }]);
    expect(q.item[0].enableBehavior).toBeUndefined();
  });

  it('omits enableWhen when every row is empty', () => {
    const q = build([{ id: 'q1', type: 'item', title: 'Q', itemType: 'text', enableWhen: [{ question: '', operator: '=' }] }]);
    expect(q.item[0].enableWhen).toBeUndefined();
  });

  it('sets enableBehavior:any when node.enableBehavior is any', () => {
    const q = build([{
      id: 'q1', type: 'item', title: 'Q', itemType: 'text',
      enableWhen: [
        { question: 'q1', operator: '=', answerBoolean: true },
        { question: 'q2', operator: '=', answerString: 'yes' },
      ],
      enableBehavior: 'any',
    }]);
    expect(q.item[0].enableBehavior).toBe('any');
  });

  it('writes enableBehavior:all when enableWhen has >1 condition (que-12)', () => {
    const q = build([{
      id: 'q1', type: 'item', title: 'Q', itemType: 'text',
      enableWhen: [
        { question: 'q1', operator: '=', answerBoolean: true },
        { question: 'q2', operator: '=', answerString: 'yes' },
      ],
      enableBehavior: 'all',
    }]);
    expect(q.item[0].enableBehavior).toBe('all');
  });

  it('omits enableBehavior when enableWhen has only 1 condition and behavior is all', () => {
    const q = build([{
      id: 'q1', type: 'item', title: 'Q', itemType: 'text',
      enableWhen: [{ question: 'q1', operator: '=', answerBoolean: true }],
      enableBehavior: 'all',
    }]);
    expect(q.item[0].enableBehavior).toBeUndefined();
  });

  it('omits enableWhen when array is empty', () => {
    const q = build([{ id: 'q1', type: 'item', title: 'Q', itemType: 'text', enableWhen: [] }]);
    expect(q.item[0].enableWhen).toBeUndefined();
  });

  it('exports enableWhenExpression as SDC extension', () => {
    const q = build([{
      id: 'q1', type: 'item', title: 'Q', itemType: 'text',
      enableWhen: [], enableBehavior: 'all',
      enableWhenExpression: '%age > 18',
    }]);
    const ext = q.item[0].extension || [];
    const ewe = ext.find(e => e.url.includes('enableWhenExpression'));
    expect(ewe).toEqual({ url: FHIR.enableWhenExpression, valueExpression: { language: 'text/fhirpath', expression: '%age > 18' } });
  });

  it('copies enableWhen entries as independent objects', () => {
    const ew = { question: 'q1', operator: '=', answerBoolean: true };
    const q = build([{ id: 'q1', type: 'item', title: 'Q', itemType: 'text', enableWhen: [ew], enableBehavior: 'all' }]);
    expect(q.item[0].enableWhen[0]).not.toBe(ew);
    expect(q.item[0].enableWhen[0].question).toBe('q1');
  });
});

// ── questionnaire-constraint ──────────────────────────────────────────────────
describe('buildFHIRObject — constraint', () => {
  it('exports constraint[] as questionnaire-constraint extensions', () => {
    const q = build([{
      id: 'q1', type: 'item', title: 'Q', itemType: 'text',
      enableWhen: [],
      constraint: [{
        key: 'bmi-ok',
        expression: '%bmi < 50',
        human: 'BMI must be less than 50',
        severity: 'error',
      }],
    }]);
    const ext = q.item[0].extension || [];
    const c = ext.find(e => e.url === FHIR.constraint);
    expect(c).toMatchObject({ url: FHIR.constraint });
    expect(c.extension.find(e => e.url === 'key')?.valueId).toBe('bmi-ok');
    expect(c.extension.find(e => e.url === 'expression')?.valueString).toBe('%bmi < 50');
    expect(c.extension.find(e => e.url === 'human')?.valueString).toBe('BMI must be less than 50');
    expect(c.extension.find(e => e.url === 'severity')?.valueCode).toBe('error');
  });

  it('skips constraints without expression', () => {
    const q = build([{
      id: 'q1', type: 'item', title: 'Q', itemType: 'text',
      enableWhen: [],
      constraint: [{ key: 'k', expression: '', human: 'h', severity: 'error' }],
    }]);
    const ext = q.item[0].extension || [];
    expect(ext).not.toContainEqual(expect.objectContaining({ url: expect.stringContaining('questionnaire-constraint') }));
  });

  it('omits extension for empty constraint array', () => {
    const q = build([{ id: 'q1', type: 'item', title: 'Q', itemType: 'text', enableWhen: [], constraint: [] }]);
    const ext = q.item[0].extension || [];
    expect(ext).not.toContainEqual(expect.objectContaining({ url: expect.stringContaining('questionnaire-constraint') }));
  });
});

// ── answerOption for select/radio ─────────────────────────────────────────────
describe('buildFHIRObject — answerOption', () => {
  it('exports answerOption for select', () => {
    const q = build([{
      id: 'q1', type: 'item', title: 'Q', itemType: 'select', options: 'a=Alpha,b=Beta',
    }]);
    expect(q.item[0].answerOption).toHaveLength(2);
    expect(q.item[0].answerOption[0].valueCoding.code).toBe('a');
  });

  it('exports answerOption for open-choice', () => {
    const q = build([{
      id: 'q1', type: 'item', title: 'Q', itemType: 'open-choice', options: 'x=Xray,y=Yellow',
    }]);
    expect(q.item[0].answerOption).toHaveLength(2);
    expect(q.item[0].answerOption[1].valueCoding.code).toBe('y');
  });

  it('exports radio-button itemControl extension for radio', () => {
    const q = build([{
      id: 'q1', type: 'item', title: 'Q', itemType: 'radio', options: 'a=A,b=B',
    }]);
    const ext = q.item[0].extension || [];
    expect(ext).toContainEqual(expect.objectContaining({ url: expect.stringContaining('questionnaire-itemControl') }));
  });

  it('exports check-box itemControl extension for checklist', () => {
    const q = build([{
      id: 'q1', type: 'item', title: 'Q', itemType: 'checklist', options: 'a=A,b=B',
    }]);
    const ext = q.item[0].extension || [];
    const ic = ext.find(e => e.url.includes('questionnaire-itemControl'));
    expect(ic).toEqual({ url: FHIR.itemControl, valueCodeableConcept: { coding: [{ system: FHIR.itemControlCS, code: 'check-box' }] } });
  });

  it('exports atable itemControl for a radio item, not radio-button', () => {
    const q = build([{
      id: 'q1', type: 'item', title: 'Q', itemType: 'radio', options: 'a=A,b=B', _itemControl: 'atable',
    }]);
    const ic = (q.item[0].extension || []).find(e => e.url.includes('questionnaire-itemControl'));
    expect(ic.valueCodeableConcept.coding[0].code).toBe('atable');
  });

  it('exports atable itemControl for a checklist item, not check-box', () => {
    const q = build([{
      id: 'q1', type: 'item', title: 'Q', itemType: 'checklist', options: 'a=A,b=B', _itemControl: 'atable',
    }]);
    const ic = (q.item[0].extension || []).find(e => e.url.includes('questionnaire-itemControl'));
    expect(ic.valueCodeableConcept.coding[0].code).toBe('atable');
  });

  it('checklist exports as FHIR type choice with repeats true', () => {
    const q = build([{
      id: 'q1', type: 'item', title: 'Q', itemType: 'checklist', options: 'a=A,b=B',
    }]);
    expect(q.item[0].type).toBe('choice');
    expect(q.item[0].repeats).toBe(true);
  });

  it('checklist exports answerOption', () => {
    const q = build([{
      id: 'q1', type: 'item', title: 'Q', itemType: 'checklist', options: 'a=A,b=B',
    }]);
    expect(q.item[0].answerOption).toHaveLength(2);
  });

  it('exports _itemControl as itemControl extension (autocomplete)', () => {
    const q = build([{
      id: 'q1', type: 'item', title: 'Q', itemType: 'select', options: 'a=A', _itemControl: 'autocomplete',
    }]);
    const ext = q.item[0].extension || [];
    const ic = ext.find(e => e.url.includes('questionnaire-itemControl'));
    expect(ic).toEqual({ url: FHIR.itemControl, valueCodeableConcept: { coding: [{ system: FHIR.itemControlCS, code: 'autocomplete' }] } });
  });

  it('exports _itemControl as itemControl extension (flyover on display)', () => {
    const q = build([{
      id: 'q1', type: 'item', title: 'Hover help', itemType: 'display', _itemControl: 'flyover',
    }]);
    const ext = q.item[0].extension || [];
    const ic = ext.find(e => e.url.includes('questionnaire-itemControl'));
    expect(ic).toEqual({ url: FHIR.itemControl, valueCodeableConcept: { coding: [{ system: FHIR.itemControlCS, code: 'flyover' }] } });
  });

  it('exports _itemControl as itemControl extension (header on group)', () => {
    const q = build([{
      id: 'g1', type: 'group', title: 'Section', _itemControl: 'header',
      children: [{ id: 'g1.1', type: 'item', title: 'Q', itemType: 'text' }],
    }]);
    const ext = q.item[0].extension || [];
    const ic = ext.find(e => e.url.includes('questionnaire-itemControl'));
    expect(ic).toEqual({ url: FHIR.itemControl, valueCodeableConcept: { coding: [{ system: FHIR.itemControlCS, code: 'header' }] } });
    expect(q.item[0].type).toBe('group');
  });

  it('exports _helpText as a nested display+itemControl=help item on a question', () => {
    const q = build([{
      id: 'q1', type: 'item', title: 'Q', itemType: 'string', _helpText: 'Some guidance',
    }]);
    expect(q.item[0].item).toHaveLength(1);
    const helpItem = q.item[0].item[0];
    expect(helpItem.linkId).toBe('q1-help');
    expect(helpItem.type).toBe('display');
    expect(helpItem.text).toBe('Some guidance');
    const ic = (helpItem.extension || []).find(e => e.url.includes('questionnaire-itemControl'));
    expect(ic.valueCodeableConcept.coding[0].code).toBe('help');
  });

  it('exports _helpText alongside real children on a group', () => {
    const q = build([{
      id: 'g1', type: 'group', title: 'Section', _helpText: 'Group guidance',
      children: [{ id: 'g1.1', type: 'item', title: 'Q', itemType: 'text' }],
    }]);
    expect(q.item[0].item).toHaveLength(2);
    expect(q.item[0].item[0].linkId).toBe('g1.1');
    expect(q.item[0].item[1].linkId).toBe('g1-help');
  });

  it('never exports _helpText on a display item (que-1 forbids nested items there)', () => {
    const q = build([{
      id: 'q1', type: 'item', title: 'Text', itemType: 'display', _helpText: 'Should not export',
    }]);
    expect(q.item[0].item).toBeUndefined();
  });

  it('exports _itemControl as itemControl extension (text-area)', () => {
    const q = build([{
      id: 'q1', type: 'item', title: 'Q', itemType: 'text', _itemControl: 'text-area',
    }]);
    const ext = q.item[0].extension || [];
    const ic = ext.find(e => e.url.includes('questionnaire-itemControl'));
    expect(ic).toEqual({ url: FHIR.itemControl, valueCodeableConcept: { coding: [{ system: FHIR.itemControlCS, code: 'text-area' }] } });
  });

  it('exports _itemControl as itemControl extension (spinner)', () => {
    const q = build([{
      id: 'q1', type: 'item', title: 'Q', itemType: 'integer', _itemControl: 'spinner',
    }]);
    const ext = q.item[0].extension || [];
    const ic = ext.find(e => e.url.includes('questionnaire-itemControl'));
    expect(ic).toEqual({ url: FHIR.itemControl, valueCodeableConcept: { coding: [{ system: FHIR.itemControlCS, code: 'spinner' }] } });
  });

  it('does not export itemControl when _itemControl is absent and type is select', () => {
    const q = build([{
      id: 'q1', type: 'item', title: 'Q', itemType: 'select', options: 'a=A',
    }]);
    const ext = q.item[0].extension || [];
    expect(ext).not.toContainEqual(expect.objectContaining({ url: expect.stringContaining('questionnaire-itemControl') }));
  });
});

// ── answerOption _rawAnswerOptions round-trip ─────────────────────────────────
describe('buildFHIRObject — _rawAnswerOptions round-trip', () => {
  it('exports valueString options as valueString (not valueCoding)', () => {
    const q = build([{
      id: 'q1', type: 'item', title: 'Q', itemType: 'select', options: 'Email, Phone',
      _rawAnswerOptions: [{ valueString: 'Email' }, { valueString: 'Phone' }],
    }]);
    expect(q.item[0].answerOption[0].valueString).toBe('Email');
    expect(q.item[0].answerOption[0].valueCoding).toBeUndefined();
  });

  it('exports valueInteger options as valueInteger', () => {
    const q = build([{
      id: 'q1', type: 'item', title: 'Q', itemType: 'select', options: '0, 1',
      _rawAnswerOptions: [{ valueInteger: 0 }, { valueInteger: 1 }],
    }]);
    expect(q.item[0].answerOption[0].valueInteger).toBe(0);
    expect(q.item[0].answerOption[0].valueCoding).toBeUndefined();
  });

  it('exports valueDate options as valueDate', () => {
    const q = build([{
      id: 'q1', type: 'item', title: 'Q', itemType: 'select', options: '2026-06-01',
      _rawAnswerOptions: [{ valueDate: '2026-06-01' }],
    }]);
    expect(q.item[0].answerOption[0].valueDate).toBe('2026-06-01');
    expect(q.item[0].answerOption[0].valueCoding).toBeUndefined();
  });

  it('exports valueTime options as valueTime', () => {
    const q = build([{
      id: 'q1', type: 'item', title: 'Q', itemType: 'select', options: '09:00:00',
      _rawAnswerOptions: [{ valueTime: '09:00:00' }],
    }]);
    expect(q.item[0].answerOption[0].valueTime).toBe('09:00:00');
    expect(q.item[0].answerOption[0].valueCoding).toBeUndefined();
  });

  it('exports valueReference options as valueReference', () => {
    const q = build([{
      id: 'q1', type: 'item', title: 'Q', itemType: 'select', options: 'Practitioner/p1',
      _rawAnswerOptions: [{ valueReference: { reference: 'Practitioner/p1', display: 'Dr. A' } }],
    }]);
    expect(q.item[0].answerOption[0].valueReference?.reference).toBe('Practitioner/p1');
    expect(q.item[0].answerOption[0].valueCoding).toBeUndefined();
  });

  it('preserves initialSelected on non-Coding round-trip', () => {
    const q = build([{
      id: 'q1', type: 'item', title: 'Q', itemType: 'select',
      options: 'Email, Phone',
      _rawAnswerOptions: [{ valueString: 'Email' }, { valueString: 'Phone' }],
      _initialSelected: 'Phone',
    }]);
    const selected = q.item[0].answerOption.find(o => o.initialSelected);
    expect(selected?.valueString).toBe('Phone');
  });

  it('exports a default picked in the builder (_initialSelected) as initialSelected', () => {
    const q = build([{
      id: 'q1', type: 'item', title: 'Q', itemType: 'select',
      options: 'a=Alpha, b=Beta', _initialValue: 'b', _initialSelected: 'b',
    }]);
    expect(q.item[0].answerOption.map(o => !!o.initialSelected)).toEqual([false, true]);
    expect(q.item[0].initial).toBeUndefined();
  });

  it('moves the mark when the default changes and drops it when cleared', () => {
    const raw = [{ valueCoding: { code: 'a' }, initialSelected: true }, { valueCoding: { code: 'b' } }];
    const moved = build([{ id: 'q1', type: 'item', title: 'Q', itemType: 'select', _rawAnswerOptions: raw, _initialSelected: 'b' }]);
    expect(moved.item[0].answerOption.map(o => !!o.initialSelected)).toEqual([false, true]);
    const cleared = build([{ id: 'q1', type: 'item', title: 'Q', itemType: 'select', _rawAnswerOptions: raw, _initialSelected: '' }]);
    expect(cleared.item[0].answerOption.some(o => o.initialSelected)).toBe(false);
  });

  it('keeps original initialSelected marks of an untouched import', () => {
    const raw = [{ valueCoding: { code: 'a' }, initialSelected: true }, { valueCoding: { code: 'b' }, initialSelected: true }];
    const q = build([{ id: 'q1', type: 'item', title: 'Q', itemType: 'checklist', repeats: true, _rawAnswerOptions: raw, _initialSelected: 'a,b' }]);
    expect(q.item[0].answerOption.every(o => o.initialSelected)).toBe(true);
  });

  it('keeps the full initial Coding (system/display) for a value-set item', () => {
    const coding = { system: 'http://loinc.org', code: 'LA1', display: 'Yes' };
    const q = build([{ id: 'q1', type: 'item', title: 'Q', itemType: 'select', _answerValueSet: 'https://example.com/vs', _initialValue: 'LA1', _initialCodings: [coding] }]);
    expect(q.item[0].initial).toEqual([{ valueCoding: coding }]);
  });

  it('checklist default lists several codes as initialSelected marks', () => {
    const raw = [{ valueCoding: { code: 'a' } }, { valueCoding: { code: 'b' } }, { valueCoding: { code: 'c' } }];
    const q = build([{ id: 'q1', type: 'item', title: 'Q', itemType: 'checklist', repeats: true, _rawAnswerOptions: raw, _initialSelected: 'a, c' }]);
    expect(q.item[0].answerOption.map(o => !!o.initialSelected)).toEqual([true, false, true]);
  });

  it('untouched import keeps marks when the first marked option is a date', () => {
    const raw = [{ valueDate: '2024-01-01', initialSelected: true }, { valueInteger: 5, initialSelected: true }];
    const q = build([{ id: 'q1', type: 'item', title: 'Q', itemType: 'select', _rawAnswerOptions: raw, _initialSelected: '2024-01-01' }]);
    expect(q.item[0].answerOption.every(o => o.initialSelected)).toBe(true);
  });

  it('uses options string path when _rawAnswerOptions absent', () => {
    const q = build([{
      id: 'q1', type: 'item', title: 'Q', itemType: 'select', options: 'a=Alpha',
    }]);
    expect(q.item[0].answerOption[0].valueCoding?.code).toBe('a');
  });
});

// ── groups ────────────────────────────────────────────────────────────────────
describe('buildFHIRObject — groups', () => {
  it('exports group with children', () => {
    const q = build([{
      id: 'g1', type: 'group', title: 'Section',
      children: [{ id: 'q1', type: 'item', title: 'Q', itemType: 'text' }],
    }]);
    expect(q.item[0].type).toBe('group');
    expect(q.item[0].item).toHaveLength(1);
    expect(q.item[0].item[0].linkId).toBe('q1');
  });

  it('exports enableBehavior:any from node.enableBehavior for a group', () => {
    const q = build([{
      id: 'g1', type: 'group', title: 'G',
      enableWhen: [{ question: 'q1', operator: '=', answerBoolean: true }],
      enableBehavior: 'any',
      children: [],
    }]);
    expect(q.item[0].enableBehavior).toBe('any');
  });

  it('does not set enableBehavior on group with no enableWhen', () => {
    const q = build([{
      id: 'g1', type: 'group', title: 'G',
      enableWhen: [], enableBehavior: 'all',
      children: [],
    }]);
    expect(q.item[0].enableBehavior).toBeUndefined();
  });
});

// ── SDC variables ─────────────────────────────────────────────────────────────
describe('buildFHIRObject — SDC variables', () => {
  it('includes sdc-questionnaire-variable extensions when vars present', () => {
    const q = build([], 'Q', [{ name: 'bmiCalc', expression: '%weight / (%height * %height)' }]);
    expect(q.extension).toHaveLength(1);
    expect(q.extension[0].valueExpression.name).toBe('bmiCalc');
  });

  it('omits extension when no variables', () => {
    const q = build([], 'Q', []);
    expect(q.extension).toBeUndefined();
  });

  it('skips variables without name or expression', () => {
    const q = build([], 'Q', [{ name: '', expression: 'x' }, { name: 'y', expression: '' }]);
    expect(q.extension).toBeUndefined();
  });
});

// ── OR group — logicWithParent round-trip ──────────────────────────────────────
describe('buildFHIRObject — OR group constraint', () => {
  it('exports system OR-group constraint when logicWithParent is OR', () => {
    const q = build([{
      id: 'g1', type: 'group', title: 'G', logicWithParent: 'OR',
      children: [
        { id: 'c1', type: 'item', title: 'A', itemType: 'text' },
        { id: 'c2', type: 'item', title: 'B', itemType: 'text' },
      ],
    }]);
    const ext = q.item[0].extension || [];
    const orExt = ext.find(e => e.url === FHIR.constraint);
    expect(orExt).toMatchObject({ url: FHIR.constraint });
    const key = orExt.extension.find(e => e.url === 'key')?.valueId;
    expect(key).toMatch(/group-or/);
    const expr = orExt.extension.find(e => e.url === 'expression')?.valueString;
    expect(expr).toContain("linkId='c1'");
    expect(expr).toContain("linkId='c2'");
    expect(expr).toContain(' or ');
    expect(expr).toContain('%resource.repeat(item)'); // the children sit below the group, not at the top of the response
  });

  it('does not export OR-group constraint when logicWithParent is AND', () => {
    const q = build([{
      id: 'g1', type: 'group', title: 'G', logicWithParent: 'AND',
      children: [{ id: 'c1', type: 'item', title: 'A', itemType: 'text' }],
    }]);
    const ext = q.item[0].extension || [];
    const orExt = ext.find(e =>
      e.url === FHIR.constraint &&
      e.extension?.find(x => x.url === 'key' && String(x.valueId).includes('group-or'))
    );
    expect(orExt).toBeUndefined();
  });

  it('user constraints are preserved alongside OR-group constraint', () => {
    const q = build([{
      id: 'g1', type: 'group', title: 'G', logicWithParent: 'OR',
      constraint: [{ key: 'user-rule', severity: 'error', human: 'msg', expression: '%age > 0' }],
      children: [{ id: 'c1', type: 'item', title: 'A', itemType: 'text' }],
    }]);
    const allConstraints = (q.item[0].extension || []).filter(
      e => e.url === FHIR.constraint
    );
    expect(allConstraints).toHaveLength(2);
    const keys = allConstraints.map(c => c.extension.find(e => e.url === 'key')?.valueId);
    expect(keys).toContain('user-rule');
    expect(keys.some(k => String(k).includes('group-or'))).toBe(true);
  });
});

// ── _renderStyle ──────────────────────────────────────────────────────────────
describe('buildFHIRObject — _renderStyle', () => {
  it('exports _renderStyle as _text rendering-style extension', () => {
    const q = build([{ id: 'q1', type: 'item', title: 'Q', itemType: 'text', _renderStyle: 'color: red; font-weight: bold' }]);
    expect(q.item[0]._text).toEqual({ extension: [{ url: FHIR.renderingStyle, valueString: 'color: red; font-weight: bold' }] });
  });

  it('omits _text when _renderStyle is empty or absent', () => {
    const q1 = build([{ id: 'q1', type: 'item', title: 'Q', itemType: 'text', _renderStyle: '' }]);
    expect(q1.item[0]._text).toBeUndefined();

    const q2 = build([{ id: 'q1', type: 'item', title: 'Q', itemType: 'text' }]);
    expect(q2.item[0]._text).toBeUndefined();
  });
});

// ── Questionnaire.contained[] ─────────────────────────────────────────────────
describe('buildFHIRObject — contained[]', () => {
  it('omits contained when questContained is empty', () => {
    _questContained.splice(0);
    const q = build([]);
    expect(q.contained).toBeUndefined();
  });

  it('exports questContained as Questionnaire.contained', () => {
    _questContained.splice(0);
    _questContained.push({ resourceType: 'ValueSet', id: 'vs-1', title: 'Test VS' });
    const q = build([]);
    expect(q.contained).toHaveLength(1);
    expect(q.contained[0].id).toBe('vs-1');
    _questContained.splice(0);
  });

  it('deep-copies contained resources (mutations do not affect state)', () => {
    _questContained.splice(0);
    const src = { resourceType: 'ValueSet', id: 'vs-2', title: 'Original' };
    _questContained.push(src);
    const q = build([]);
    q.contained[0].title = 'Mutated';
    expect(src.title).toBe('Original');
    _questContained.splice(0);
  });
});

// ── item.answerValueSet ───────────────────────────────────────────────────────
describe('buildFHIRObject — answerValueSet', () => {
  it('exports node._answerValueSet as item.answerValueSet', () => {
    const q = build([{
      id: 'q1', type: 'item', title: 'Diet', itemType: 'select',
      _answerValueSet: 'https://example.org/vs/diet',
      enableWhen: [], constraint: [], options: '', mandatory: false,
    }]);
    expect(q.item[0].answerValueSet).toBe('https://example.org/vs/diet');
  });

  it('does not emit answerValueSet when not set on node', () => {
    const q = build([{
      id: 'q1', type: 'item', title: 'Procedure', itemType: 'select',
      enableWhen: [], constraint: [], options: 'a=Alpha', mandatory: false,
    }]);
    expect(q.item[0].answerValueSet).toBeUndefined();
  });

  it('skips answerOption when _answerValueSet is set (even if options populated)', () => {
    const q = build([{
      id: 'q1', type: 'item', title: 'Diet', itemType: 'select',
      _answerValueSet: '#vs-diet',
      options: 'veg=Vegetarian,omn=Omnivore',
      enableWhen: [], constraint: [], mandatory: false,
    }]);
    expect(q.item[0].answerValueSet).toBe('#vs-diet');
    expect(q.item[0].answerOption).toBeUndefined();
  });

  it('que-5: suppresses answerValueSet on url item (type not in allowed list)', () => {
    const q = build([{
      id: 'q1', type: 'item', title: 'URL', itemType: 'url',
      _answerValueSet: 'https://example.org/vs',
      enableWhen: [], constraint: [], options: '', mandatory: false,
    }]);
    expect(q.item[0].answerValueSet).toBeUndefined();
  });

  it('que-5: suppresses answerValueSet on attachment item', () => {
    const q = build([{
      id: 'q1', type: 'item', title: 'File', itemType: 'attachment',
      _answerValueSet: 'https://example.org/vs',
      enableWhen: [], constraint: [], mandatory: false,
    }]);
    expect(q.item[0].answerValueSet).toBeUndefined();
  });
});

// ── generateNarrativeDiv ─────────────────────────────────────────────────────

describe('generateNarrativeDiv', () => {
  let generateNarrativeDiv;
  beforeAll(async () => {
    ({ generateNarrativeDiv } = await import('../js/fhir/export.js'));
  });

  it('returns a div string containing the questionnaire title', () => {
    const html = generateNarrativeDiv({ title: 'My Q', status: 'draft', item: [] });
    expect(html).toContain('My Q');
    expect(html).toContain('<div');
  });

  it('includes status and publisher when present', () => {
    const html = generateNarrativeDiv({ title: 'T', status: 'active', publisher: 'ACME', item: [] });
    expect(html).toContain('active');
    expect(html).toContain('ACME');
  });

  it('lists item linkIds in the narrative', () => {
    const html = generateNarrativeDiv({
      title: 'T', status: 'draft',
      item: [{ linkId: 'q1', text: 'Question 1', type: 'boolean' }],
    });
    expect(html).toContain('q1');
  });
});

// ── translation export (_exportTranslations / _translationExt / _mergeTranslationExts) ──

describe('buildFHIRObject — translations export', () => {
  it('writes _title.extension translation when questDoc.translations has title', () => {
    _tree.length = 0;
    _questDoc.translations = {
      es: { title: 'Cuestionario', items: {}, opts: {}, ui: {} },
    };
    const q = buildFHIRObject();
    const ext = q._title?.extension?.find(e => e.extension?.some(x => x.valueCode === 'es'));
    expect(ext.extension).toContainEqual({ url: 'content', valueString: 'Cuestionario' });
    _questDoc.translations = null;
  });

  it('writes item _text.extension translation for a translated item', () => {
    _tree.length = 0;
    _tree.push({
      id: 'q1', type: 'item', itemType: 'text', title: 'Question',
      enableWhen: [], constraint: [], options: '', mandatory: false, repeats: false, children: [],
    });
    _questDoc.translations = {
      es: { title: '', items: { q1: 'Pregunta' }, opts: {}, ui: {} },
    };
    const q = buildFHIRObject();
    const item = q.item[0];
    const tr = item._text?.extension?.find(e => e.extension?.some(x => x.valueCode === 'es'));
    expect(tr.extension).toContainEqual({ url: 'content', valueString: 'Pregunta' });
    _tree.length = 0;
    _questDoc.translations = null;
  });

  it('does not add _title extension when no translations set', () => {
    _tree.length = 0;
    _questDoc.translations = null;
    const q = buildFHIRObject();
    expect(q._title).toBeUndefined();
  });

  it('writes ui-translations extension for languages with ui strings', () => {
    _tree.length = 0;
    _questDoc.translations = {
      de: { title: '', items: {}, opts: {}, ui: { next: 'Weiter' }, xhtml: {} },
    };
    const q = buildFHIRObject();
    const UI_TRANS_URL = APP_URL.uiTranslations;
    const uiExt = (q.extension || []).find(e => e.url === UI_TRANS_URL);
    expect(uiExt).toMatchObject({ url: UI_TRANS_URL });
    const langSub    = uiExt.extension.find(s => s.url === 'lang');
    const stringsSub = uiExt.extension.find(s => s.url === 'strings');
    expect(langSub?.valueCode).toBe('de');
    expect(JSON.parse(stringsSub.valueString)).toEqual({ next: 'Weiter' });
    _questDoc.translations = null;
  });

  it('writes xhtml-translations extension for languages with xhtml strings', () => {
    _tree.length = 0;
    _questDoc.translations = {
      de: { title: '', items: {}, opts: {}, ui: {}, xhtml: { intro: '<p>Text</p>' } },
    };
    const q = buildFHIRObject();
    const XHTML_TRANS_URL = APP_URL.xhtmlTranslations;
    const xhtmlExt = (q.extension || []).find(e => e.url === XHTML_TRANS_URL);
    expect(xhtmlExt).toMatchObject({ url: XHTML_TRANS_URL });
    const strings = JSON.parse(xhtmlExt.extension.find(s => s.url === 'strings').valueString);
    expect(strings.intro).toBe('<p>Text</p>');
    _questDoc.translations = null;
  });

  it('writes markdown-translations extension for languages with markdown strings', () => {
    _tree.length = 0;
    _questDoc.translations = {
      de: { title: '', items: {}, opts: {}, ui: {}, xhtml: {}, markdown: { intro: '**Wichtig**' } },
    };
    const q = buildFHIRObject();
    const MD_TRANS_URL = APP_URL.markdownTranslations;
    const mdExt = (q.extension || []).find(e => e.url === MD_TRANS_URL);
    expect(mdExt).toMatchObject({ url: MD_TRANS_URL });
    const strings = JSON.parse(mdExt.extension.find(s => s.url === 'strings').valueString);
    expect(strings.intro).toBe('**Wichtig**');
    _questDoc.translations = null;
  });

  it('does not write markdown-translations extension when no markdown strings', () => {
    _tree.length = 0;
    _questDoc.translations = {
      de: { title: '', items: {}, opts: {}, ui: {}, xhtml: {}, markdown: {} },
    };
    const q = buildFHIRObject();
    const MD_TRANS_URL = APP_URL.markdownTranslations;
    expect((q.extension || []).find(e => e.url === MD_TRANS_URL)).toBeUndefined();
    _questDoc.translations = null;
  });

  it('writes answerOption label translations (_valueCoding._display.extension)', () => {
    _tree.length = 0;
    _tree.push({
      id: 'q1', type: 'item', itemType: 'radio', title: 'Choice Q',
      enableWhen: [], constraint: [], mandatory: false, repeats: false, children: [],
      _rawAnswerOptions: [{ valueCoding: { code: 'M', display: 'M' } }, { valueCoding: { code: 'F', display: 'F' } }],
    });
    _questDoc.translations = {
      de: { title: '', items: {}, opts: { 'q1__M': 'Männlich' }, ui: {}, xhtml: {} },
    };
    const q = buildFHIRObject();
    const ao = q.item?.[0]?.answerOption?.find(a => a.valueCoding?.code === 'M');
    const ext = ao?._valueCoding?._display?.extension?.find(e =>
      e.extension?.some(x => x.valueCode === 'de')
    );
    expect(ext.extension.find(x => x.url === 'content')?.valueString).toBe('Männlich');
    _tree.length = 0;
    _questDoc.translations = null;
  });

  it('_mergeTranslationExts preserves existing non-translation extensions', () => {
    _tree.length = 0;
    // First export: sets up _title extension
    _questDoc.translations = {
      es: { title: 'Primera', items: {}, opts: {}, ui: {}, xhtml: {} },
    };
    buildFHIRObject();
    // Second export: same language, different content — mergeTranslationExts should replace
    _questDoc.translations = {
      es: { title: 'Segunda', items: {}, opts: {}, ui: {}, xhtml: {} },
    };
    const q2 = buildFHIRObject();
    const TRANSLATION_URL = FHIR.translation;
    const transExts = (q2._title?.extension || []).filter(e => e.url === TRANSLATION_URL);
    // Should have exactly one translation ext for 'es', not duplicate
    const esExts = transExts.filter(e => e.extension?.some(x => x.valueCode === 'es'));
    expect(esExts).toHaveLength(1);
    expect(esExts[0].extension.find(x => x.url === 'content')?.valueString).toBe('Segunda');
    _questDoc.translations = null;
  });
});
