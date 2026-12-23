// What a plain load → save must not lose or change.
import { describe, it, expect, vi } from 'vitest';

globalThis.CustomEvent = class CustomEvent {
  constructor(type, init) { this.type = type; this.detail = init?.detail; }
};
const _listeners = {};
globalThis.document = {
  dispatchEvent(e) { (_listeners[e.type] || []).forEach(fn => fn(e)); },
  addEventListener(type, fn) { (_listeners[type] = _listeners[type] || []).push(fn); },
};

const questDoc = { tree: [], meta: {}, rawFhir: null, variables: [], contained: [], translations: {} };

vi.mock('../js/ui/toast.js', () => ({ showError: vi.fn(), showWarn: vi.fn(), showInfo: vi.fn() }));
vi.mock('../js/builder/index.js', () => ({ renderTree: vi.fn() }));

const { importFHIR } = await import('../js/fhir/import.js');
const { buildFHIRObject } = await import('../js/fhir/export.js');
const { changeNodeType } = await import('../js/nodes/change-type.js');
const { remapSubtree } = await import('../js/fhir/linkid-remap.js');
const { FHIR } = await import('../js/fhir/urls/fhir.js');
const { refTypeMismatch } = await import('../js/fhir/form-checks.js');
const { AppEvents, EventState } = await import('../js/events.js');
EventState._set(AppEvents.APP_CONTEXT_READY, { questDoc });

const load = (items, extra = {}) => importFHIR({ resourceType: 'Questionnaire', status: 'draft', title: 't', item: items, ...extra });
const roundTrip = (items, extra) => { load(items, extra); return buildFHIRObject(); };
const one = (item) => roundTrip([{ linkId: 'q', text: 'Q', ...item }]).item[0];
const other = { url: 'http://x/o', valueString: 'kept' };
const coded = (code, more = {}) => ({ valueCoding: { code, display: code.toUpperCase() }, ...more });

describe('answerOption on items that are not choices', () => {
  it.each([
    ['integer', 'valueInteger', 1], ['decimal', 'valueInteger', 2], ['string', 'valueString', 'x'],
    ['text', 'valueString', 'y'], ['date', 'valueDate', '2020-01-01'], ['time', 'valueTime', '10:00:00'],
    ['quantity', 'valueCoding', { code: 'a' }],
  ])('%s keeps its options', (type, key, value) => {
    expect(one({ type, answerOption: [{ [key]: value }] }).answerOption).toEqual([{ [key]: value }]);
  });

  it('drops them when the answer type is changed in the builder, and writes the initial value', () => {
    load([{ linkId: 'q', type: 'string', answerOption: [{ valueString: 'x' }] }]);
    const node = changeNodeType(questDoc.tree[0], 'integer', questDoc.tree);
    node._initialValue = '3';
    const out = buildFHIRObject().item[0];
    expect(out.answerOption).toBeUndefined();
    expect(out.initial).toEqual([{ valueInteger: 3 }]);
  });
});

describe('STU3 conditions', () => {
  it('several enableWhen without a behaviour mean "any"', () => {
    const out = roundTrip([
      { linkId: 'a', type: 'boolean' }, { linkId: 'b', type: 'boolean' },
      { linkId: 'c', type: 'string', enableWhen: [{ question: 'a', answerBoolean: true }, { question: 'b', answerBoolean: true }] },
    ], { fhirVersion: '3.0.1' });
    expect(out.item[2].enableBehavior).toBe('any');
  });
});

describe('extensions the builder does not take stay as written', () => {
  it.each([
    ['openLabel on open-choice shown as radio buttons', { type: 'open-choice', answerOption: [coded('a')], extension: [
      { url: FHIR.itemControl, valueCodeableConcept: { coding: [{ system: FHIR.itemControlCS, code: 'radio-button' }] } },
      { url: FHIR.openLabel, valueString: 'Other…' }] }],
    ['a second referenceResource', { type: 'reference', extension: [
      { url: FHIR.referenceResource, valueCode: 'Patient' }, { url: FHIR.referenceResource, valueCode: 'Practitioner' }] }],
    ['unitOption on a decimal', { type: 'decimal', extension: [{ url: FHIR.unitOption, valueCoding: { code: 'kg' } }] }],
    ['unitValueSet on an integer', { type: 'integer', extension: [{ url: FHIR.unitValueSet, valueCanonical: 'http://x/vs' }] }],
    ['choiceOrientation on a group', { type: 'group', item: [{ linkId: 'k', type: 'string' }], extension: [{ url: FHIR.choiceOrientation, valueCode: 'horizontal' }] }],
    ['collapsible on a question', { type: 'string', extension: [{ url: FHIR.collapsible, valueCode: 'default-open' }] }],
    ['a text-only signatureRequired', { type: 'string', extension: [{ url: FHIR.signatureRequired, valueCodeableConcept: { text: 'Sign here' } }] }],
    ['a signatureRequired with two codings', { type: 'string', extension: [{ url: FHIR.signatureRequired, valueCodeableConcept: { coding: [{ system: 's', code: '1' }, { system: 't', code: '2' }], text: 'x' } }] }],
    ['an xpath-only constraint', { type: 'string', extension: [{ url: FHIR.constraint, extension: [{ url: 'key', valueId: 'k' }, { url: 'xpath', valueString: 'f:x' }] }] }],
    ['constraint requirements and location', { type: 'string', extension: [{ url: FHIR.constraint, extension: [
      { url: 'key', valueId: 'k' }, { url: 'severity', valueCode: 'error' }, { url: 'expression', valueString: 'true' },
      { url: 'requirements', valueString: 'why' }, { url: 'location', valueString: 'Questionnaire.item' }] }] }],
    ['expression name and description', { type: 'string', extension: [{ url: FHIR.calculatedExpression, valueExpression: { name: 'n', description: 'd', language: 'text/fhirpath', expression: '1' } }] }],
    ['a reference-only expression', { type: 'string', extension: [{ url: FHIR.initialExpression, valueExpression: { language: 'text/cql', reference: 'http://x/lib' } }] }],
    ['a CQL enableWhenExpression', { type: 'string', extension: [{ url: FHIR.enableWhenExpression, valueExpression: { language: 'text/cql', expression: 'IsAdult' } }] }],
    ['a second itemControl coding', { type: 'string', extension: [{ url: FHIR.itemControl, valueCodeableConcept: { coding: [{ system: 'http://x/cs', code: 'autocomplete' }, { system: FHIR.itemControlCS, code: 'drop-down' }] } }] }],
    ['a check-box control on a boolean', { type: 'boolean', extension: [{ url: FHIR.itemControl, valueCodeableConcept: { coding: [{ system: FHIR.itemControlCS, code: 'check-box' }] } }] }],
    ['an itemControl with only text', { type: 'string', extension: [{ url: FHIR.itemControl, valueCodeableConcept: { text: 'Fancy' } }] }],
    ['a default unit that a quantity\'s unit list does not repeat', { type: 'quantity', extension: [
      { url: FHIR.unit, valueCoding: { system: 's', code: 'g' } }, { url: FHIR.unitOption, valueCoding: { system: 's', code: 'kg' } }] }],
    ['the system and display of a unit', { type: 'integer', extension: [{ url: FHIR.unit, valueCoding: { system: 'http://snomed.info/sct', code: '258683005', display: 'kg' } }] }],
  ])('%s', (_name, item) => {
    const out = one(item);
    expect(out.extension).toEqual(expect.arrayContaining(item.extension));
    expect(out.extension).toHaveLength(item.extension.length);
  });

  it('an edited expression drops the description that described the old one, and its language', () => {
    load([{ linkId: 'q', type: 'string', extension: [{ url: FHIR.enableWhenExpression, valueExpression: { name: 'n', description: 'd', language: 'text/cql', expression: 'IsAdult' } }] }]);
    questDoc.tree[0].enableWhenExpression = 'true';
    expect(buildFHIRObject().item[0].extension[0].valueExpression).toEqual({ name: 'n', language: 'text/fhirpath', expression: 'true' });
  });

  it('a root variable keeps its language and description', () => {
    const ext = { url: FHIR.variable, valueExpression: { name: 'v', description: 'd', language: 'application/x-fhir-query', expression: 'Patient?_id=1' } };
    expect(roundTrip([{ linkId: 'q', type: 'string' }], { extension: [ext] }).extension).toContainEqual(ext);
  });

  it('other extensions of the text, prefix and description primitives stay', () => {
    const dyn = { url: 'http://hl7.org/fhir/StructureDefinition/cqf-expression', valueExpression: { language: 'text/fhirpath', expression: "'x'" } };
    const es = { url: FHIR.translation, extension: [{ url: 'lang', valueCode: 'es' }, { url: 'content', valueString: 'Uno' }] };
    const out = roundTrip([{ linkId: 'q', type: 'string', text: 'Q', _text: { extension: [dyn] }, prefix: '1', _prefix: { extension: [es] } }],
      { description: 'D', _description: { extension: [es] } });
    expect(out.item[0]._text.extension).toContainEqual(dyn);
    expect(out.item[0]._prefix.extension).toContainEqual(es);
    expect(out._description.extension).toContainEqual(es);
  });
});

describe('answer option extensions', () => {
  const score = (n) => ({ url: FHIR.ordinalValue, valueDecimal: n });
  const exclusive = { url: FHIR.optionExclusive, valueBoolean: true };

  it('a removed score and exclusive flag stay removed', () => {
    load([{ linkId: 'q', type: 'choice', answerOption: [coded('a', { extension: [score(3), exclusive] }), { valueCoding: { code: 'b', extension: [score(4)] } }] }]);
    delete questDoc.tree[0]._optionOrdinals;
    delete questDoc.tree[0]._optionExclusives;
    const out = buildFHIRObject().item[0].answerOption;
    expect(out[0].extension).toBeUndefined();
    expect(out[1].valueCoding.extension).toBeUndefined();
    expect(out[1].extension).toBeUndefined();
  });

  it('options that share a code keep their own data', () => {
    const answerOption = [
      { valueCoding: { system: 's1', code: '1' }, extension: [score(5)] },
      { valueCoding: { system: 's2', code: '1' }, extension: [score(9)] },
    ];
    expect(one({ type: 'choice', answerOption }).answerOption).toEqual(answerOption);
  });

  it('a string option keeps managed extensions next to unknown ones', () => {
    const answerOption = [{ valueString: 'Yes', extension: [exclusive, other] }];
    expect(one({ type: 'choice', answerOption }).answerOption).toEqual(answerOption);
  });

  it('an integer ordinalValue next to an unknown extension stays', () => {
    const answerOption = [coded('a', { extension: [{ url: FHIR.ordinalValue, valueInteger: 2 }, other] })];
    expect(one({ type: 'choice', answerOption }).answerOption).toEqual(answerOption);
  });

  it('a score on the coding is not copied onto the option', () => {
    const answerOption = [{ valueCoding: { code: 'a', extension: [score(1)] } }];
    expect(one({ type: 'choice', answerOption }).answerOption).toEqual(answerOption);
  });

  it('translations of string and integer option labels round-trip', () => {
    const t = (content) => ({ extension: [{ url: FHIR.translation, extension: [{ url: 'lang', valueCode: 'de' }, { url: 'content', valueString: content }] }] });
    const answerOption = [{ valueString: 'Yes', _valueString: t('Ja') }, { valueInteger: 2, _valueInteger: t('Zwei') }];
    load([{ linkId: 'q', type: 'choice', answerOption }]);
    expect(questDoc.translations.de.opts).toEqual({ 'q__Yes': 'Ja', 'q__2': 'Zwei' });
    expect(buildFHIRObject().item[0].answerOption).toEqual(answerOption);
  });
});

describe('an edit replaces what was only kept', () => {
  const edited = (item, change) => { load([{ linkId: 'q', text: 'Q', ...item }]); change(questDoc.tree[0]); return buildFHIRObject().item[0]; };
  const urls = (out, url) => (out.extension || []).filter(e => e.url === url);

  it('a new expression replaces a reference-only one', () => {
    const out = edited({ type: 'string', extension: [{ url: FHIR.calculatedExpression, valueExpression: { language: 'text/cql', reference: 'http://x/l' } }] },
      n => { n._calculatedExpr = '1'; });
    expect(urls(out, FHIR.calculatedExpression)).toEqual([{ url: FHIR.calculatedExpression, valueExpression: { language: 'text/fhirpath', expression: '1' } }]);
  });

  it('a boolean check-box control turned into radio buttons leaves one control', () => {
    load([{ linkId: 'q', type: 'boolean', extension: [{ url: FHIR.itemControl, valueCodeableConcept: { coding: [{ system: FHIR.itemControlCS, code: 'check-box' }] } }] }]);
    changeNodeType(questDoc.tree[0], 'radio', questDoc.tree);
    expect(urls(buildFHIRObject().item[0], FHIR.itemControl)).toHaveLength(1);
  });

  it('a kept default unit is not editable, and a new one replaces it', () => {
    const unit = { url: FHIR.unit, valueCoding: { system: 's', code: 'mg' } };
    load([{ linkId: 'q', type: 'quantity', extension: [unit, { url: FHIR.unitOption, valueCoding: { system: 's', code: 'kg' } }] }]);
    expect(questDoc.tree[0].quantityUnit).toBeFalsy();
    const node = changeNodeType(questDoc.tree[0], 'decimal', questDoc.tree);
    node.quantityUnit = 'g';
    expect(urls(buildFHIRObject().item[0], FHIR.unit).map(e => e.valueCoding.code)).toEqual(['g']);
  });

  it('a kept repeating extension stays beside the written ones', () => {
    const textOnly = { url: FHIR.signatureRequired, valueCodeableConcept: { text: 'Sign' } };
    const out = edited({ type: 'string', extension: [textOnly] }, n => { n._signatureRequired = [{ system: 's', code: '1', display: '' }]; });
    expect(urls(out, FHIR.signatureRequired)).toHaveLength(2);
  });

  it('an initial value left from another type is not written as a reference', () => {
    load([{ linkId: 'q', type: 'quantity', initial: [{ valueQuantity: { value: 5, unit: 'kg' } }] }]);
    changeNodeType(questDoc.tree[0], 'reference', questDoc.tree);
    expect(buildFHIRObject().item[0].initial).toBeUndefined();
  });

  it('a blank translation writes nothing', () => {
    load([{ linkId: 'q', type: 'choice', text: 'Q', answerOption: [{ valueString: 'Yes' }] }]);
    questDoc.translations.de = { title: '', items: { q: '' }, opts: { q__Yes: '' }, ui: {}, xhtml: {}, markdown: {}, msgs: {} };
    const out = buildFHIRObject().item[0];
    expect(out.answerOption).toEqual([{ valueString: 'Yes' }]);
    expect(out._text).toBeUndefined();
  });

  it('a blanked option translation stays removed', () => {
    const es = { extension: [{ url: FHIR.translation, extension: [{ url: 'lang', valueCode: 'fr' }, { url: 'content', valueString: 'ix' }] }] };
    load([{ linkId: 'q', type: 'choice', answerOption: [{ valueCoding: { code: 'a' }, _valueCoding: { _display: es } }, { valueString: 'b', _valueString: es }] }]);
    questDoc.translations.fr.opts = { q__a: '', q__b: '' };
    expect(buildFHIRObject().item[0].answerOption).toEqual([{ valueCoding: { code: 'a' } }, { valueString: 'b' }]);
  });

  it('an added mime type stays beside the imported one', () => {
    const mime = (valueCode) => ({ url: FHIR.mimeType, valueCode });
    const out = edited({ type: 'attachment', extension: [mime('image/png')] }, n => { n._unknownExtensions = [mime('application/pdf')]; });
    expect(urls(out, FHIR.mimeType)).toHaveLength(2);
  });

  it('a new default unit replaces the kept one once the unit list is gone', () => {
    const out = edited({ type: 'quantity', extension: [{ url: FHIR.unit, valueCoding: { code: 'mg' } }, { url: FHIR.unitOption, valueCoding: { code: 'kg' } }] },
      n => { delete n._unitOptions; n.quantityUnit = 'g'; });
    expect(urls(out, FHIR.unit)).toEqual([]);
    expect(urls(out, FHIR.unitOption).map(e => e.valueCoding.code)).toEqual(['g']);
  });

  it.each([['2', [false, true]], [undefined, [false, false]]])('a default set to %s on a number with options marks that option', (value, marks) => {
    const out = edited({ type: 'integer', answerOption: [{ valueInteger: 1, initialSelected: true }, { valueInteger: 2 }] },
      n => { n._initialValue = value; });
    expect(out.answerOption.map(o => !!o.initialSelected)).toEqual(marks);
  });

  it('a preselected date option stays preselected', () => {
    const answerOption = [{ valueDate: '2020-01-01', initialSelected: true }];
    expect(one({ type: 'date', answerOption }).answerOption).toEqual(answerOption);
  });

  it('the score of a string option is read, so clearing it removes it', () => {
    load([{ linkId: 'q', type: 'choice', answerOption: [{ valueString: 'Yes', extension: [{ url: FHIR.ordinalValue, valueDecimal: 1 }] }] }]);
    expect(questDoc.tree[0]._optionOrdinals.Yes).toBe(1);
    delete questDoc.tree[0]._optionOrdinals;
    expect(buildFHIRObject().item[0].answerOption).toEqual([{ valueString: 'Yes' }]);
  });
});

describe('several reference types', () => {
  it('a reference to any listed type is not a mismatch', () => {
    expect(refTypeMismatch({ reference: 'Practitioner/1' }, ['Patient', 'Practitioner'])).toBe(false);
    expect(refTypeMismatch({ reference: 'Group/1' }, ['Patient', 'Practitioner'])).toBe(true);
    expect(refTypeMismatch({ reference: 'Group/1' }, [])).toBe(false);
  });
});

describe('help text', () => {
  it('keeps the control of the help item as written', () => {
    const help = { linkId: 'q-help', type: 'display', text: 'Why', extension: [{ url: FHIR.itemControl, valueCodeableConcept: { coding: [{ system: FHIR.itemControlCS, code: 'help', display: 'Help-Button' }], text: 'Help-Button' } }] };
    expect(one({ type: 'string', item: [help] }).item).toEqual([help]);
  });
});

describe('initial values', () => {
  it.each([
    ['reference', { valueReference: { reference: 'Patient/1', display: 'Ann' } }],
    ['reference', { valueReference: { identifier: { system: 's', value: '7' } } }],
    ['quantity', { valueQuantity: { value: 5, comparator: '<', unit: 'kg' } }],
  ])('%s keeps %j', (type, initial) => {
    expect(one({ type, initial: [initial] }).initial).toEqual([initial]);
  });
});

describe('copy and malformed input', () => {
  it('a copy rewrites linkIds in every expression of the item', () => {
    const expr = { extension: [{ url: 'http://hl7.org/fhir/StructureDefinition/cqf-expression', valueExpression: { expression: "linkId='n'" } }] };
    const { remapped } = remapSubtree({ linkId: 't', _readOnly: expr, _text: expr, extension: [{ url: FHIR.maxOccurs, _valueInteger: expr }], item: [{ linkId: 'n' }] }, ['n', 't'], 'copy');
    for (const p of [remapped._readOnly, remapped._text, remapped.extension[0]._valueInteger]) {
      expect(p.extension[0].valueExpression.expression).toBe("linkId='n-copy'");
    }
  });

  it('numeric text and launchContext names do not break the export', () => {
    const out = roundTrip([{ linkId: 'q', type: 'string', text: 5 }], { extension: [{ url: FHIR.launchContext, extension: [{ url: 'name', valueId: 7 }, { url: 'type', valueCode: 'Patient' }] }] });
    expect(out.item[0].text).toBe('5');
  });
});
