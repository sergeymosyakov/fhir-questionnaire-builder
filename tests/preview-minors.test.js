// @vitest-environment jsdom
// The embedded form: answers kept as given, rules that judge them, and settings that belong to one widget.
import { readFileSync } from 'node:fs';
import { describe, it, expect, beforeAll, afterEach, vi } from 'vitest';

let Renderer, evalInitialExprNodes, subKey, buildFHIRObject, nodeToFHIRItem, applyOptionTranslations, changeNodeType;
beforeAll(async () => {
  for (const lib of ['fhirpath.min.js', 'fhirpath.r4.min.js']) (0, eval)(readFileSync('lib/' + lib, 'utf8'));
  globalThis.CSS ||= { escape: (s) => String(s) };
  ({ QuestionnaireRenderer: Renderer } = await import('../js/renderer/index.js'));
  ({ buildFHIRObject, nodeToFHIRItem, applyOptionTranslations } = await import('../js/fhir/export.js'));
  ({ changeNodeType } = await import('../js/nodes/change-type.js'));
  ({ evalInitialExprNodes } = await import('../js/fhir/calc.js'));
  ({ subKey } = await import('../js/fhir/entries.js'));
});

const widgets = [];
afterEach(() => { widgets.splice(0).forEach((w) => w.destroy()); document.body.innerHTML = ''; vi.unstubAllGlobals(); });
const sleep = (ms = 150) => new Promise((r) => setTimeout(r, ms));
const SDC = 'http://hl7.org/fhir/uv/sdc/StructureDefinition/sdc-questionnaire-';
const HL7 = 'http://hl7.org/fhir/StructureDefinition/';
const expr = (name, expression) => ({ url: SDC + name, valueExpression: { language: 'text/fhirpath', expression } });
const control = (code) => ({ url: HL7 + 'questionnaire-itemControl', valueCodeableConcept: { coding: [{ code }] } });
const Q = (item, extra = {}) => ({ resourceType: 'Questionnaire', status: 'draft', url: 'urn:q', item, ...extra });
const QR = (item) => ({ resourceType: 'QuestionnaireResponse', status: 'completed', item });
const str = (linkId, ...values) => ({ linkId, answer: values.map((v) => ({ valueString: v })) });

async function mount(questionnaire, extra = {}) {
  const el = document.body.appendChild(document.createElement('div'));
  const widget = new Renderer(el, { questionnaire, ...extra });
  widgets.push(widget);
  await vi.waitFor(() => expect(widget._renderer._initialised).toBe(true), { timeout: 30_000, interval: 20 });
  await sleep();
  return { widget, el };
}
const load = async (widget, items) => { widget.setResponse(QR(items)); await sleep(); };
const item = (widget, linkId) => widget.getResponse().item.find((i) => i.linkId === linkId);
const type = async (el, linkId, value) => {
  const field = el.querySelector(`[data-preview-id="${linkId}"] textarea, [data-preview-id="${linkId}"] input`);
  field.value = value;
  field.dispatchEvent(new Event('input', { bubbles: true }));
  field.dispatchEvent(new Event('change', { bubbles: true }));
  await sleep(300);
};
const icons = (el) => [...el.querySelectorAll('.icon-ok, .icon-fail')].map((i) => i.className);

describe('rules that judge an answer', () => {
  it.each([['a'], ['b']])('takes each ticked box as an answer of its own (%s)', async (wanted) => {
    const { widget, el } = await mount(Q([{ linkId: 'k', type: 'choice', repeats: true, answerOption: [{ valueString: 'a' }, { valueString: 'b' }], extension: [control('check-box')] },
      { linkId: 'd', type: 'string', enableWhen: [{ question: 'k', operator: '=', answerString: wanted }] }]));
    await load(widget, [str('k', 'a', 'b')]);
    expect(el.querySelectorAll('[data-preview-id="d"] textarea:not([disabled])')).toHaveLength(1);
  });

  it('fails a repeating question with fewer answers than it asks for', async () => {
    const { widget, el } = await mount(Q([{ linkId: 'n', type: 'string', repeats: true, required: true, extension: [{ url: HL7 + 'questionnaire-minOccurs', valueInteger: 3 }] }]), { config: { validation: true } });
    await load(widget, [str('n', 'x')]);
    expect(icons(el)).toEqual(['icon-fail']);
    await load(widget, [str('n', 'x', 'y', 'z')]);
    expect(icons(el)).toEqual(['icon-ok']);
  });

  it('fails a loaded text longer than maxLength', async () => {
    const { widget, el } = await mount(Q([{ linkId: 'n', type: 'string', maxLength: 3 }]), { config: { validation: true } });
    await load(widget, [str('n', 'toolong')]);
    expect(icons(el)).toEqual(['icon-fail']);
    await load(widget, [str('n', 'ok')]);
    expect(icons(el)).toEqual(['icon-ok']);
  });
});

describe('the pass/fail badge agrees with the item icons', () => {
  const badge = (el) => el.querySelector('[class*="status-badge--"]').textContent;
  const other = { linkId: 'o', type: 'string', required: true };
  const min = { url: HL7 + 'questionnaire-minOccurs', valueInteger: 3 };
  const minExpr = { url: HL7 + 'questionnaire-minOccurs', _valueInteger: { extension: [{ url: HL7 + 'cqf-expression', valueExpression: { language: 'text/fhirpath', expression: '3' } }] } };

  it.each([['an optional question', { extension: [min] }], ['a calculated minimum', { required: true, extension: [minExpr] }]])('counts too few answers of %s', async (_name, extra) => {
    const { widget, el } = await mount(Q([other, { linkId: 'n', type: 'string', repeats: true, ...extra }]), { config: { validation: true } });
    await load(widget, [str('o', 'x'), str('n', 'x')]);
    expect(badge(el)).toContain('1 issue');
  });

  it('counts false as an answer', async () => {
    const { widget, el } = await mount(Q([{ linkId: 'b', type: 'boolean', repeats: true, required: true, extension: [{ ...min, valueInteger: 2 }] }]), { config: { validation: true } });
    await load(widget, [{ linkId: 'b', answer: [{ valueBoolean: true }, { valueBoolean: false }] }]);
    expect(badge(el)).toContain('PASS');
  });
});

describe('found by review', () => {
  it('keeps a loaded coding that is not among the options of a list', async () => {
    const { widget } = await mount(Q([{ linkId: 'o', type: 'open-choice', repeats: true, answerOption: [{ valueCoding: { code: 'a' } }], extension: [control('check-box')] }]));
    for (const coding of [{ system: 'urn:s', code: 'z', display: 'Zed' }, { code: 'bare' }]) {
      await load(widget, [{ linkId: 'o', answer: [{ valueCoding: coding }] }]);
      expect(item(widget, 'o').answer).toEqual([{ valueCoding: coding }]);
    }
  });

  it('drops the comparator when another number is typed', async () => {
    const { widget, el } = await mount(Q([{ linkId: 'q', type: 'quantity' }]));
    await load(widget, [{ linkId: 'q', answer: [{ valueQuantity: { value: 5, comparator: '<', unit: 'mg', code: 'mg', system: 'http://unitsofmeasure.org' } }] }]);
    await type(el, 'q', '100');
    expect(item(widget, 'q').answer[0].valueQuantity).toEqual({ value: 100, unit: 'mg', code: 'mg', system: 'http://unitsofmeasure.org' });
    await type(el, 'q', '');
    await type(el, 'q', '5');
    expect(item(widget, 'q').answer[0].valueQuantity.comparator).toBeUndefined();
  });

  it('reads a ticked code that holds a comma as one code', async () => {
    const { widget, el } = await mount(Q([{ linkId: 'k', type: 'choice', repeats: true, answerOption: [{ valueCoding: { code: 'a,b' } }, { valueCoding: { code: 'c' } }], extension: [control('check-box')] },
      { linkId: 'd', type: 'string', enableWhen: [{ question: 'k', operator: '=', answerCoding: { code: 'a' } }] }]));
    await load(widget, [{ linkId: 'k', answer: [{ valueCoding: { code: 'a,b' } }] }]);
    expect(el.querySelectorAll('[data-preview-id="d"] textarea:not([disabled])')).toHaveLength(0);
  });

  it('accepts a reference type written as a full address', async () => {
    const type_ = 'http://hl7.org/fhir/StructureDefinition/Patient';
    const { widget, el } = await mount(Q([{ linkId: 'r', type: 'reference', extension: [{ url: HL7 + 'questionnaire-referenceResource', valueCode: 'Patient' }] }]), { config: { validation: true } });
    await load(widget, [{ linkId: 'r', answer: [{ valueReference: { type: type_, identifier: { value: '1' } } }] }]);
    expect(icons(el)).toEqual(['icon-ok']);
    await type(el, 'r', '123');
    expect(item(widget, 'r').answer[0].valueReference.reference).toBe('Patient/123');
  });

  it('drops the sub-answers of the rows a calculation takes away', async () => {
    const calc = expr('calculatedExpression', "iif(%resource.item.where(linkId='few').answer.value = true, 'a', 'a' | 'b')");
    const { widget } = await mount(Q([{ linkId: 'few', type: 'boolean' }, { linkId: 'n', type: 'string', repeats: true, readOnly: true, extension: [calc], item: [{ linkId: 's', type: 'string' }] }]));
    const store = widget._session.answerStore;
    store.set('s', 'sub1', [{ id: 'n\u0001entries', idx: 1 }]);
    store.set('few', true);
    widget._renderer._reCalc();
    expect(item(widget, 'n').answer).toHaveLength(1);
    expect(JSON.stringify(item(widget, 'n'))).not.toContain('sub1');
  });

  it('keeps the loaded coding over a default with the same code', async () => {
    const loaded = { system: 'urn:loaded', code: 'z', display: 'Loaded' };
    const { widget } = await mount(Q([{ linkId: 'o', type: 'open-choice', repeats: true, answerOption: [{ valueCoding: { code: 'a' } }],
      initial: [{ valueCoding: { system: 'urn:default', code: 'z', display: 'Default' } }], extension: [control('check-box')] }]));
    await load(widget, [{ linkId: 'o', answer: [{ valueCoding: loaded }] }]);
    expect(item(widget, 'o').answer).toEqual([{ valueCoding: loaded }]);
  });

  it('moves sub-answers with their value when other rows are pre-filled', () => {
    const node = { id: 'n', type: 'item', itemType: 'text', repeats: true, supportsRepeat: () => true, children: [{ id: 's', children: [] }], _initialExpr: 'names' };
    const values = { n: ['Ann', 'Bea'], [subKey('n')]: [{ s: ['ann note'] }, { s: ['bea note'] }] };
    const run = (names) => evalInitialExprNodes([node], {}, { evaluate: () => names }, values);
    run(['Cid', 'Ann']);
    const notes = () => values[subKey('n')].map((map) => map.s);
    expect(notes()).toEqual([undefined, ['ann note']]);
    run(['Dee']);
    expect(notes()).toEqual([undefined]);
    run(['Bea', 'Ann']);
    expect(notes()).toEqual([['bea note'], ['ann note']]);
  });

  it('leaves hand-added rows and their sub-answers when the pre-fill gives nothing', () => {
    const node = { id: 'n', type: 'item', itemType: 'text', repeats: true, supportsRepeat: () => true, children: [{ id: 's', children: [] }], _initialExpr: 'nothing' };
    const values = { n: [undefined, undefined], [subKey('n')]: [{ s: ['note0'] }, { s: ['note1'] }] };
    evalInitialExprNodes([node], {}, { evaluate: () => [] }, values);
    expect(values[subKey('n')]).toEqual([{ s: ['note0'] }, { s: ['note1'] }]);
    expect(values.n).toHaveLength(2);
  });

  it('keeps the coding of a default that is none of the options', async () => {
    const coding = { system: 'urn:s', code: 'z', display: 'Zed' };
    const { widget } = await mount(Q([{ linkId: 'o', type: 'open-choice', repeats: true, answerOption: [{ valueCoding: { code: 'a' } }], initial: [{ valueCoding: coding }], extension: [control('check-box')] }]));
    expect(item(widget, 'o').answer).toEqual([{ valueCoding: coding }]);
  });

  it('gives a calculated repeating question one row per result', async () => {
    const { widget } = await mount(Q([{ linkId: 'n', type: 'string', repeats: true, readOnly: true, extension: [expr('calculatedExpression', "'Peter' | 'James'")] },
      { linkId: 'g', type: 'group', repeats: true, item: [{ linkId: 'm', type: 'string', repeats: true, readOnly: true, extension: [expr('calculatedExpression', "'a' | 'b'")] }] }]));
    expect(item(widget, 'n').answer).toEqual([{ valueString: 'Peter' }, { valueString: 'James' }]);
    expect(item(widget, 'g').item[0].answer).toEqual([{ valueString: 'a' }, { valueString: 'b' }]);
  });

  it('judges the type of a reference given by identifier and shows the identifier', async () => {
    const { widget, el } = await mount(Q([{ linkId: 'r', type: 'reference', required: true, extension: [{ url: HL7 + 'questionnaire-referenceResource', valueCode: 'Patient' }] }]), { config: { validation: true } });
    await load(widget, [{ linkId: 'r', answer: [{ valueReference: { type: 'Organization', identifier: { value: '1' } } }] }]);
    expect(icons(el)).toEqual(['icon-fail']);
    expect(el.querySelector('.ref-id-input').placeholder).toBe('identifier 1');
  });
});

describe('answers the response keeps', () => {
  it('keeps free text in an open-choice shown as check boxes', async () => {
    const { widget } = await mount(Q([{ linkId: 'o', type: 'open-choice', repeats: true, answerOption: [{ valueCoding: { code: 'a' } }], extension: [control('check-box')] }]));
    await load(widget, [str('o', 'my own text')]);
    expect(item(widget, 'o').answer).toEqual([{ valueString: 'my own text' }]);
  });

  it('keeps a reference that has an identifier only, and the comparator of a quantity', async () => {
    const reference = { type: 'Patient', identifier: { system: 's', value: '1' } };
    const quantity = { value: 5, comparator: '<', unit: 'mg' };
    const { widget } = await mount(Q([{ linkId: 'r', type: 'reference' }, { linkId: 'q', type: 'quantity' }]));
    await load(widget, [{ linkId: 'r', answer: [{ valueReference: reference }] }, { linkId: 'q', answer: [{ valueQuantity: quantity }] }]);
    expect(item(widget, 'r').answer).toEqual([{ valueReference: reference }]);
    expect(item(widget, 'q').answer).toEqual([{ valueQuantity: quantity }]);
  });
});

describe('what an expression gives', () => {
  it('fills one row per result, and only the first into a single answer', async () => {
    const two = expr('initialExpression', "'Peter' | 'James'");
    const { widget } = await mount(Q([{ linkId: 'n', type: 'string', repeats: true, extension: [two] }, { linkId: 'm', type: 'string', extension: [two] }]));
    expect(item(widget, 'n').answer).toEqual([{ valueString: 'Peter' }, { valueString: 'James' }]);
    expect(item(widget, 'm').answer).toEqual([{ valueString: 'Peter' }]);
  });

  it('answers a calculated quantity with a number', async () => {
    const { widget } = await mount(Q([{ linkId: 'q', type: 'quantity', readOnly: true, extension: [expr('calculatedExpression', '2*3')] }]));
    expect(item(widget, 'q').answer).toEqual([{ valueQuantity: { value: 6 } }]);
  });

  it('shows the initial value in the field', async () => {
    const { el } = await mount(Q([{ linkId: 'z', type: 'string', extension: [expr('initialExpression', "'10'")] }]));
    expect(el.querySelector('textarea').value).toBe('10');
  });
});

describe('two widgets on one page', () => {
  it('marks a failing expression in its own form only', async () => {
    const other = await mount(Q([{ linkId: 'z', type: 'string' }]));
    const failing = await mount(Q([{ linkId: 'n', type: 'string' }, { linkId: 'z', type: 'integer', readOnly: true, extension: [expr('calculatedExpression', 'nosuch(')] }]));
    await type(failing.el, 'n', '1');
    expect(failing.el.querySelectorAll('.expr-error')).toHaveLength(1);
    expect(other.el.querySelectorAll('.expr-error')).toHaveLength(0);
  });

  it('searches a lookup on the terminology server of its own widget', async () => {
    const urls = [];
    vi.stubGlobal('fetch', async (u) => { urls.push(String(u)); return { ok: true, headers: { get: () => 'application/fhir+json' }, json: async () => ({ resourceType: 'ValueSet', expansion: { contains: [] } }) }; });
    const { el } = await mount(Q([{ linkId: 'l', type: 'choice', answerValueSet: 'http://x/vs', extension: [control('lookup')] }]), { config: { terminology: { server: 'https://private.example/fhir' } } });
    el.querySelector('.sc-trigger').click();
    await sleep();
    const search = document.querySelector('[data-testid="lookup-search"]');
    search.value = 'abc';
    search.dispatchEvent(new Event('input', { bubbles: true }));
    await sleep(900);
    expect(urls.some((u) => u.includes('filter=abc'))).toBe(true);
    expect(urls.every((u) => new URL(u).hostname === 'private.example')).toBe(true);
  });
});

describe('builder round trip', () => {
  it('drops the answers of every entry when a question in a repeating group changes type', async () => {
    const { widget } = await mount(Q([{ linkId: 'g', type: 'group', repeats: true, item: [{ linkId: 'x', type: 'string' }, { linkId: 'y', type: 'string' }] }]));
    const entry = (v) => ({ linkId: 'g', item: [str('x', v), str('y', 'kept')] });
    await load(widget, [entry('abc'), entry('def')]);
    const { tree } = widget._session.questDoc;
    const bus = widget._session.bus;
    const real = document.dispatchEvent.bind(document);
    const spy = vi.spyOn(document, 'dispatchEvent').mockImplementation((e) => (e.type.startsWith('answer:') ? bus.dispatch(e.type, e.detail) : real(e)));
    changeNodeType(tree[0].children[0], 'checkbox', tree);
    spy.mockRestore();
    const rows = widget._session.answerStore.data.g;
    expect(rows.map((r) => [r.x, r.y])).toEqual([[undefined, ['kept']], [undefined, ['kept']]]);
  });

  it('keeps a help child in its place and an unnamed variable as written', async () => {
    const help = { linkId: 'h', type: 'display', text: 'help', extension: [control('help')] };
    const variable = { url: HL7 + 'variable', valueExpression: { language: 'text/fhirpath', expression: '1' } };
    const { widget } = await mount(Q([{ linkId: 'a', type: 'string', item: [help, { linkId: 'c', type: 'string' }] },
      { linkId: 'g', type: 'group', item: [{ ...help, linkId: 'h2' }, { linkId: 'c2', type: 'string' }] }], { extension: [variable] }));
    const out = buildFHIRObject(widget._session.questDoc);
    expect(out.item.map((i) => i.item.map((c) => c.linkId))).toEqual([['h', 'c'], ['h2', 'c2']]);
    expect(out.extension).toContainEqual(variable);
  });

  it('keeps a help child that was last at the end after a sibling is added', async () => {
    const help = { linkId: 'h', type: 'display', text: 'help', extension: [control('help')] };
    const { widget } = await mount(Q([{ linkId: 'g', type: 'group', item: [{ linkId: 'c1', type: 'string' }, help] }]));
    const [group] = widget._session.questDoc.tree;
    group.children.push({ ...group.children[0], id: 'c9' });
    Object.setPrototypeOf(group.children[1], Object.getPrototypeOf(group.children[0]));
    expect(buildFHIRObject(widget._session.questDoc).item[0].item.map((c) => c.linkId)).toEqual(['c1', 'c9', 'h']);
  });

  it('does not bring a blanked option translation back with a copy', async () => {
    const translated = (v) => ({ extension: [{ url: HL7 + 'translation', extension: [{ url: 'lang', valueCode: 'de' }, { url: 'content', valueString: v }] }] });
    const { widget } = await mount(Q([{ linkId: 'c', type: 'choice', answerOption: [{ valueString: 's', _valueString: translated('SS') }] }]));
    const { questDoc } = widget._session;
    questDoc.translations.de.opts.c__s = '';
    const copy = nodeToFHIRItem(questDoc.tree[0]);
    applyOptionTranslations(copy, questDoc.translations);
    expect(JSON.stringify(copy)).not.toContain('SS');
  });
});
