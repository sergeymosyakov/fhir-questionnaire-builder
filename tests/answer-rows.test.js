// Answers of repeats and checklists stay with their entry, row and value: in the response, in a pre-fill and in the checks.
import { describe, it, expect } from 'vitest';
import { fhirItemToNode } from '../js/fhir/import-item.js';
import { nodeToFHIRItem } from '../js/fhir/export.js';
import { importQRAnswers } from '../js/fhir/qr-import.js';
import { buildResponse } from '../js/fhir/enabled-response.js';
import { entryQR, evalCalcNodes, evalInitialExprNodes } from '../js/fhir/calc.js';
import { pruneDisabled, settleEnablement } from '../js/eval.js';
import { buildQR } from '../js/fhir/qr-builder.js';
import { calcFormOk, judgedRows } from '../js/fhir/form-checks.js';
import { mergeCodings } from '../js/fhir/coding-resolver.js';
import { createRunner } from '../js/fhir/check/scenario-runner.js';
import { answeredByHand, subKey } from '../js/fhir/entries.js';
import { matchAnswers } from '../js/fhir/same-answer.js';
import { AnswerStore } from '../js/answer-store.js';
import { _unchanged } from '../js/ui/undo-redo.js';
import { loadFhirpath } from './helpers/fhirpath-node.js';

const SDC = 'http://hl7.org/fhir/uv/sdc/StructureDefinition/sdc-questionnaire-';
const fp = loadFhirpath();
const control = (code) => [{ url: 'http://hl7.org/fhir/StructureDefinition/questionnaire-itemControl', valueCodeableConcept: { coding: [{ code }] } }];
const options = (...codes) => codes.map((code) => ({ valueCoding: { code } }));
const toTree = (items) => items.map((i) => fhirItemToNode(i, new Map(), []));
const storeOf = (data) => { const s = new AnswerStore({ on() {} }); s.data = data; return s; };
const QR = (...item) => ({ resourceType: 'QuestionnaireResponse', status: 'completed', item });
const strings = (linkId, ...values) => ({ linkId, answer: values.map((valueString) => ({ valueString })) });
const entry = (id, idx) => [{ id, idx }];

describe('a repeat entry nobody touched', () => {
  const items = [{ linkId: 'g', type: 'group', repeats: true, item: [
    { linkId: 'b', type: 'boolean' },
    { linkId: 'd', type: 'string', enableWhen: [{ question: 'b', operator: '=', answerBoolean: true }] },
    { linkId: 'c', type: 'string' },
  ] }];

  it('does not shift the conditions of the next entry', () => {
    const store = storeOf({});
    store.set('b', true, entry('g', 1));
    store.set('d', 'typed', entry('g', 1));
    const { item } = buildResponse({ resourceType: 'Questionnaire', item: items }, { tree: toTree(items), variables: [] }, store);
    expect(item).toHaveLength(1);
    expect(item[0].item.find((i) => i.linkId === 'd').answer).toEqual([{ valueString: 'typed' }]);
  });

  it('does not take the calculated value of the next entry', () => {
    const tree = toTree(items);
    tree[0].children[2]._calculatedExpr = "iif(%resource.repeat(item).where(linkId='b').answer.value = true, 'yes', 'no')";
    const store = storeOf({});
    store.set('b', true, entry('g', 1));
    const values = store.toValueMap();
    const base = { resourceType: 'Questionnaire', item: items };
    const qr = buildQR(base, values);
    evalCalcNodes(tree, qr, fp, values, {}, base);
    expect(qr.item[0].item.find((i) => i.linkId === 'c').answer).toEqual([{ valueString: 'yes' }]);
  });
});

describe('a pre-fill', () => {
  const tree = toTree([
    { linkId: 'q', type: 'string', repeats: true, item: [{ linkId: 's', type: 'string' }, { linkId: 't', type: 'string' }] },
    { linkId: 'c', type: 'choice', repeats: true, extension: control('check-box'), answerOption: options('a', 'b') },
    { linkId: 'o', type: 'string' },
    { linkId: 'g', type: 'group', repeats: true, item: [{ linkId: 'x', type: 'string' }] },
  ]);
  const typed = () => ({
    q: ['aspirin', 'ibuprofen'], [subKey('q')]: [{ s: ['10 mg'] }, { s: ['400 mg'] }],
    c: ['a,b'], g: [{ x: ['1'] }, { x: ['2'] }],
  });
  const fill = (...item) => { const values = typed(); return { values, result: importQRAnswers(QR(...item), values, tree) }; };

  it('keeps a sub-answer with its value when the rows come in another order', () => {
    const { values } = fill(strings('q', 'ibuprofen', 'aspirin'));
    expect(values.q).toEqual(['ibuprofen', 'aspirin']);
    expect(values[subKey('q')]).toEqual([{ s: ['400 mg'] }, { s: ['10 mg'] }]);
  });

  it('drops a sub-answer whose value is gone', () => {
    expect(fill(strings('q', 'warfarin')).values[subKey('q')]).toEqual([{}]);
  });

  it('puts the sub-answers it brings over the ones already there', () => {
    const { values } = fill({ linkId: 'q', answer: [{ valueString: 'ibuprofen', item: [strings('t', 'new')] }] });
    expect(values[subKey('q')]).toEqual([{ s: ['400 mg'], t: ['new'] }]);
  });

  describe('one level down', () => {
    const deep = toTree([{ linkId: 'q', type: 'string', repeats: true, item: [
      { linkId: 's', type: 'string', repeats: true, item: [{ linkId: 't', type: 'string' }] },
      { linkId: 'g', type: 'group', repeats: true, item: [{ linkId: 'x', type: 'string' }] },
    ] }]);
    const stored = () => ({ q: ['a'], [subKey('q')]: [{ s: ['s1', 's2'], [subKey('s')]: [{ t: ['t1'] }, { t: ['t2'] }], g: [{ x: ['x1'] }] }] });
    const fillWith = (...item) => { const values = stored(); importQRAnswers(QR({ linkId: 'q', answer: [{ valueString: 'a', item }] }), values, deep); return values[subKey('q')][0]; };

    it('sub-answers of sub-answers stay with their value', () => {
      const entry0 = fillWith(strings('s', 's2', 's1'));
      expect(entry0.s).toEqual(['s2', 's1']);
      expect(entry0[subKey('s')]).toEqual([{ t: ['t2'] }, { t: ['t1'] }]);
    });
    it.each([[{ linkId: 'g', item: [{ linkId: 'x' }] }], [{ linkId: 'g' }]])('an outline of a group changes nothing: %j', (outline) => {
      expect(fillWith(outline).g).toEqual([{ x: ['x1'] }]);
    });
  });

  it('keeps system and display of the codes it does not mention', () => {
    const merged = mergeCodings({ a: { 1: { system: 'A' } }, b: { 2: { system: 'old' } } }, { b: { 2: { system: 'new' }, 3: { system: 'B' } } });
    expect({ a: { ...merged.a }, b: { ...merged.b } }).toEqual({ a: { 1: { system: 'A' } }, b: { 2: { system: 'new' }, 3: { system: 'B' } } });
  });

  it('leaves the ticked boxes it does not mention', () => {
    expect(fill(strings('o', 'x')).values.c).toEqual(['a,b']);
  });

  it('still joins the boxes it does bring', () => {
    const { values } = fill({ linkId: 'c', answer: [{ valueCoding: { code: 'b' } }, { valueCoding: { code: 'x,y' } }] });
    expect(values.c).toEqual(['b,x\u001Fy']);
  });

  it('that only outlines a repeating group changes nothing and loads nothing', () => {
    const { values, result } = fill({ linkId: 'g', item: [{ linkId: 'x' }] });
    expect(values.g).toEqual([{ x: ['1'] }, { x: ['2'] }]);
    expect(result.loaded).toBe(0);
  });

  it('a loaded file still says how many entries there are', () => {
    const values = {};
    importQRAnswers(QR({ linkId: 'g', item: [{ linkId: 'x' }] }, { linkId: 'g', item: [{ linkId: 'x' }] }), values, tree);
    expect(values.g).toHaveLength(2);
  });
});

describe('a pre-fill of a repeating group', () => {
  const tree = toTree([{ linkId: 'g', type: 'group', text: 'Visits', repeats: true, item: [
    { linkId: 'x', type: 'string' }, { linkId: 'y', type: 'string' }, { linkId: 'z', type: 'string' },
    { linkId: 'c', type: 'choice', repeats: true, extension: control('check-box'), answerOption: options('a', 'b') },
    { linkId: 'h', type: 'group', repeats: true, item: [{ linkId: 'i', type: 'string' }, { linkId: 'j', type: 'string' }] },
  ] }]);
  const of = (answers) => ({ linkId: 'g', item: Object.entries(answers).map(([id, v]) => strings(id, v)) });
  const fill = (stored, ...entries) => {
    const values = { g: stored };
    const { replaced, loaded } = importQRAnswers(QR(...entries.map((e) => (e.linkId ? e : of(e)))), values, tree);
    return { g: values.g, replaced, loaded };
  };

  it('replaces entries that contradict, and says so', () => {
    expect(fill([{ x: ['1'], y: ['mine'] }, { y: ['second'] }], { x: 'srv' })).toEqual({ g: [{ x: ['srv'] }], replaced: ['Visits'], loaded: 1 });
  });

  it('joins the entries that share an answer, in the order of the response', () => {
    const { g, replaced } = fill([{ x: ['1'], y: ['one'] }, { x: ['2'], y: ['two'] }], { x: '2', z: 'new' }, { x: '1' });
    expect(g).toEqual([{ x: ['2'], y: ['two'], z: ['new'] }, { x: ['1'], y: ['one'] }]);
    expect(replaced).toEqual([]);
  });

  it('does not join entries that share no answer', () => {
    expect(fill([{ y: ['mine'] }], { x: 'srv' })).toEqual({ g: [{ x: ['srv'] }], replaced: ['Visits'], loaded: 1 });
  });

  it('does not join when one shared answer agrees and another differs', () => {
    expect(fill([{ x: ['1'], y: ['mine'], z: ['kept?'] }], { x: '1', y: 'other' })).toMatchObject({ g: [{ x: ['1'], y: ['other'] }], replaced: ['Visits'] });
  });

  it('does not guess which of two entries is meant', () => {
    expect(fill([{ x: ['1'], y: ['a'] }, { x: ['1'], y: ['b'] }], { x: '1', z: 'new' })).toMatchObject({ g: [{ x: ['1'], z: ['new'] }], replaced: ['Visits'] });
  });

  it('takes as many alike entries as before for the same list', () => {
    const { g, replaced } = fill([{ x: ['1'], y: ['a'] }, { x: ['1'], y: ['b'] }], { x: '1' }, { x: '1' });
    expect(g).toEqual([{ x: ['1'], y: ['a'] }, { x: ['1'], y: ['b'] }]);
    expect(replaced).toEqual([]);
  });

  it('gives an entry to the one it shares the most answers with', () => {
    const { g } = fill([{ x: ['1'] }, { x: ['1'], y: ['b'], z: ['zz'] }], { x: '1', y: 'b' }, { x: '1' });
    expect(g).toEqual([{ x: ['1'], y: ['b'], z: ['zz'] }, { x: ['1'] }]);
  });

  it('says nothing about an entry nobody filled in', () => {
    expect(fill([{}, { x: [''] }], { x: 'srv' })).toEqual({ g: [{ x: ['srv'] }], replaced: [], loaded: 1 });
  });

  it('compares ticked boxes without their order', () => {
    const ticks = { linkId: 'c', answer: [{ valueCoding: { code: 'b' } }, { valueCoding: { code: 'a' } }] };
    expect(fill([{ c: ['a,b'], y: ['mine'] }], { linkId: 'g', item: [ticks] })).toMatchObject({ g: [{ c: ['b,a'], y: ['mine'] }], replaced: [] });
  });

  it('joins the entries inside a joined entry by the same rule', () => {
    const inner = (i) => ({ linkId: 'g', item: [strings('x', '1'), { linkId: 'h', item: [strings('i', i)] }] });
    expect(fill([{ x: ['1'], h: [{ i: ['k'], j: ['mine'] }] }], inner('k'))).toMatchObject({ g: [{ x: ['1'], h: [{ i: ['k'], j: ['mine'] }] }], replaced: [] });
    expect(fill([{ x: ['1'], h: [{ i: ['k'], j: ['mine'] }] }], inner('other'))).toMatchObject({ g: [{ x: ['1'], h: [{ i: ['other'] }] }], replaced: ['h'] });
  });

  describe('what counts as an answer there', () => {
    const with_ = (extra) => {
      const t = toTree([{ linkId: 'g', type: 'group', text: 'Visits', repeats: true, item: [{ linkId: 'x', type: 'string' }, { linkId: 'y', type: 'string' }, extra] }]);
      return (stored, ...item) => { const values = { g: [stored] }; const { replaced } = importQRAnswers(QR({ linkId: 'g', item }), values, t); return { g: values.g, replaced }; };
    };

    it.each([[{ incomplete: true, pending: { value: '70', unit: '' } }], [{ value: '', unit: 'kg' }]])('not a half-filled quantity: %j', (w) => {
      const { g, replaced } = with_({ linkId: 'w', type: 'quantity' })({ x: ['1'], y: ['mine'], w: [w] }, strings('x', '1'), { linkId: 'w', answer: [{ valueQuantity: { value: 70, unit: 'kg' } }] });
      expect(g[0]).toMatchObject({ x: ['1'], y: ['mine'], w: [{ value: 70 }] });
      expect(replaced).toEqual([]);
    });

    it('not a default nobody changed', () => {
      const run = with_({ linkId: 'd', type: 'string', initial: [{ valueString: 'def' }] });
      expect(run({ x: ['1'], y: ['mine'], d: ['def'] }, strings('x', '1'), strings('d', 'srv'))).toEqual({ g: [{ x: ['1'], y: ['mine'], d: ['srv'] }], replaced: [] });
      expect(run({ x: ['1'], y: ['mine'], d: ['typed'] }, strings('x', '1'), strings('d', 'srv')).replaced).toEqual(['Visits']);
    });

    it('nor does a default link two entries', () => {
      const run = with_({ linkId: 'd', type: 'string', initial: [{ valueString: 'def' }] });
      expect(run({ y: ['about A'], d: ['def'] }, strings('x', 'P'), strings('d', 'def'))).toEqual({ g: [{ x: ['P'], d: ['def'] }], replaced: ['Visits'] });
    });

    it('an answer to a question with an initial expression, which may be typed', () => {
      const t = toTree([{ linkId: 'g', type: 'group', text: 'Visits', repeats: true, item: [{ linkId: 'x', type: 'string', extension: [{ url: SDC + 'initialExpression', valueExpression: { language: 'text/fhirpath', expression: "'a'" } }] }] }]);
      expect(importQRAnswers(QR(of({ x: 'srv' })), { g: [{ x: ['typed'] }] }, t).replaced).toEqual(['Visits']);
    });
  });

  it('an entry with unknown items only is an outline', () => {
    expect(fill([{ y: ['mine'] }], { zzz: 'v' })).toEqual({ g: [{ y: ['mine'] }], replaced: [], loaded: 0 });
  });
});

describe('a pre-fill of a repeating question with sub-questions', () => {
  const tree = toTree([{ linkId: 'q', type: 'string', repeats: true, item: [{ linkId: 's', type: 'string' }, { linkId: 't', type: 'string' }] }]);
  const typed = () => ({ q: ['a', 'b'], [subKey('q')]: [{ s: ['of row 1'] }, { s: ['of row 2'] }] });
  const fill = (...answer) => { const values = typed(); return { values, result: importQRAnswers(QR({ linkId: 'q', answer }), values, tree) }; };
  const only = (id, v) => ({ item: [strings(id, v)] });

  it('keeps the typed values when the answer holds sub-items only', () => {
    expect(fill(only('t', 'new')).values).toEqual({ q: ['a', 'b'], [subKey('q')]: [{ s: ['of row 1'], t: ['new'] }, { s: ['of row 2'] }] });
  });

  describe('with rows nobody touched before it', () => {
    const holes = (at, v) => { const rows = []; rows[at] = v; return rows; };
    const run = (values, ...answer) => { importQRAnswers(QR({ linkId: 'q', answer }), values, tree); return values[subKey('q')]; };

    it('a sub-answer of the second row stays there', () => {
      const values = () => ({ q: ['a', 'b'], [subKey('q')]: holes(1, { s: ['of b'] }) });
      expect(run(values(), { valueString: 'a' }, { valueString: 'b' })).toEqual([{}, { s: ['of b'] }]);
      expect(run(values(), only('t', 'new'))).toEqual([{ t: ['new'] }, { s: ['of b'] }]);
    });

    it('a sub-answer follows its value past an empty row', () => {
      expect(run({ q: holes(1, 'b'), [subKey('q')]: [{ s: ['of row 1'] }, { s: ['of b'] }] }, { valueString: 'b' })).toEqual([{ s: ['of b'] }]);
    });
  });

  it('does not repeat a value the response gives to another row', () => {
    const { values } = fill({ valueString: 'b' }, only('t', 'new'));
    expect(values.q).toEqual(['b', undefined]);
    expect(values[subKey('q')]).toMatchObject([{ s: ['of row 2'] }, { t: ['new'] }]);
  });

  it('an answer whose value cannot be read leaves the typed row as it is', () => {
    const { values, result } = fill({ valueSignature: {}, ...only('t', 'new') });
    expect(values).toEqual(typed());
    expect(result).toMatchObject({ loaded: 0, replaced: [], leftOut: ['q'] });
    expect(fill({ valueSignature: {}, ...only('t', 'new') }, { valueString: 'c' }).values).toEqual({ q: ['a', 'c'], [subKey('q')]: [{ s: ['of row 1'] }, {}] });
    expect(fill({ valueSignature: {}, ...only('t', 'new') }, { valueString: 'a' }).values).toMatchObject({ q: [undefined, 'a'], [subKey('q')]: [{ t: ['new'] }, { s: ['of row 1'] }] });
  });

  it('leaves out an unknown sub-item, and an answer that holds nothing else', () => {
    const { values, result } = fill(only('zzz', 'v'));
    expect(result).toMatchObject({ loaded: 0, unmatched: ['zzz'] });
    expect(values).toEqual(typed());
  });

  it('leaves an unknown sub-item out of an answer that is loaded', () => {
    const { values, result } = fill({ valueString: 'a', item: [strings('zzz', 'v'), strings('t', 'new')] });
    expect(result).toMatchObject({ loaded: 1, unmatched: ['zzz'] });
    expect(values[subKey('q')]).toEqual([{ s: ['of row 1'], t: ['new'] }]);
  });
});

describe('the same answer', () => {
  const file = { name: 'a.pdf', size: 3, type: 'application/pdf' };
  const id = { identifier: { system: 'urn:s', value: '7' } };
  const second = (first, other) => expect(matchAnswers([first, other], [other])).toEqual([1]);

  it.each([
    ['codes of two systems', { code: '1', system: 'A' }, { code: '1', system: 'B' }],
    ['free text and an option', 'a', { code: 'a', display: 'A' }],
    ['a quantity with a comparator', { value: 5, unit: 'mg', comparator: '<' }, { value: 5, unit: 'mg' }],
    ['texts that are equal as numbers', '02', '2'],
    ['quantities in two units', { value: 5, unit: 'g' }, { value: 5, unit: 'mg' }],
    ['a cleared quantity and zero', { value: '', unit: 'mg' }, { value: 0, unit: 'mg' }],
    ['identifiers of two systems', { identifier: { system: 'urn:t', value: '7' } }, id],
  ])('is not confused: %s', (_name, a, b) => {
    second(a, b);
    second(b, a);
    expect(matchAnswers([a], [b])).toEqual([-1]);
  });

  it.each([
    ['a number typed as text', '2.50', 2.5],
    ['a quantity typed as text', { value: '2.50', unit: 'mg' }, { value: 2.5, unit: 'mg', code: 'mg', system: 'http://unitsofmeasure.org' }],
    ['a file with its content', file, { ...file, attachment: { title: 'a.pdf', url: 'Binary/1' } }],
    ['a reference by identifier with a display', id, { ...id, display: 'Ann' }],
    ['a moment with its zone written another way', '2026-01-01T10:00:00+00:00', '2026-01-01T10:00:00Z'],
    ['a picked option with its system', { code: '1', display: 'One' }, { code: '1', system: 'A' }],
  ])('is found in another form: %s', (_name, a, b) => {
    expect(matchAnswers([a], [b])).toEqual([0]);
    expect(matchAnswers([b], [a])).toEqual([0]);
  });

  it('takes the exact one before one that only means the same', () => {
    expect(matchAnswers([2.5, '2.5'], ['2.5', 2.5])).toEqual([1, 0]);
  });

  it('pairs equal answers in order when the other side has as many', () => {
    const typed = { value: 5, unit: 'mg' };
    const full = { ...typed, code: 'mg', system: 'http://unitsofmeasure.org' };
    expect(matchAnswers([typed, { ...typed }], [full, { ...full }])).toEqual([0, 1]);
    expect(matchAnswers([typed, { ...typed }], [full])).toEqual([-1]);
    expect(matchAnswers([{ code: '1' }, { code: '1' }], [{ code: '1', system: 'A' }, { code: '1', system: 'B' }])).toEqual([-1, -1]);
  });

  it('does not guess between two systems when none is given', () => {
    expect(matchAnswers([{ code: '1', system: 'A' }, { code: '1', system: 'B' }], [{ code: '1' }])).toEqual([-1]);
    expect(matchAnswers([{ code: '1' }], [{ code: '1', system: 'A' }, { code: '1', system: 'B' }])).toEqual([-1, -1]);
  });
});

describe('a repeating question shown as an answer table', () => {
  const respond = (source, data) => {
    const tree = toTree([source]);
    tree[0]._itemControl = 'atable';
    const base = { resourceType: 'Questionnaire', item: tree.map((n) => nodeToFHIRItem(n)) };
    return buildResponse(base, { tree, variables: [] }, storeOf(data)).item[0].answer;
  };
  const sub = [{ linkId: 's', type: 'string' }];
  const question = (code, item) => ({ linkId: 'r', type: 'choice', repeats: true, extension: control(code), answerOption: options('a', 'b', 'No, never'), ...(item ? { item } : {}) });

  it('a radio keeps every row with its sub-answer', () => {
    const answer = respond(question('radio-button', sub), { r: ['a', 'b'], [subKey('r')]: [{ s: ['one'] }, { s: ['two'] }] });
    expect(answer.map((a) => [a.valueCoding.code, a.item[0].answer[0].valueString])).toEqual([['a', 'one'], ['b', 'two']]);
  });

  it('a radio with one row keeps a code that holds a comma', () => {
    expect(respond(question('radio-button'), { r: ['No, never'] }).map((a) => a.valueCoding.code)).toEqual(['No, never']);
  });

  it('a radio with one row keeps a text option that holds a comma', () => {
    const texts = { ...question('radio-button'), answerOption: [{ valueString: 'No' }, { valueString: 'No, never' }] };
    expect(respond(texts, { r: ['No, never'] })).toEqual([{ valueString: 'No, never' }]);
  });

  describe('over a value set', () => {
    const fromSet = (row, codes) => {
      const node = toTree([{ linkId: 'r', type: 'choice', repeats: true, extension: control('atable'), answerValueSet: 'http://x/vs' }])[0];
      node._vsCache = codes.map((code) => ({ code, display: code, system: 'urn:s' }));
      const base = { resourceType: 'Questionnaire', item: [nodeToFHIRItem(node)] };
      return buildResponse(base, { tree: [node], variables: [] }, storeOf({ r: [row] })).item[0].answer.map((a) => a.valueCoding.code);
    };
    it('keeps a code that holds a comma', () => { expect(fromSet('No, never', ['No', 'No, never'])).toEqual(['No, never']); });
    it('still splits ticked codes', () => { expect(fromSet('a,b', ['a', 'b'])).toEqual(['a', 'b']); });
  });

  it('a checklist whose ticked codes together spell another code answers with both', () => {
    const list = { ...question('check-box'), answerOption: options('a', 'b', 'a,b') };
    expect(respond(list, { r: ['a,b'] }).map((a) => a.valueCoding.code)).toEqual(['a', 'b']);
  });

  it('a checklist still answers once per ticked box', () => {
    expect(respond(question('check-box'), { r: ['a,b'] }).map((a) => a.valueCoding.code)).toEqual(['a', 'b']);
    expect(respond(question('check-box', sub), { r: ['a,b'], s: ['x'] }).map((a) => a.valueCoding.code)).toEqual(['a', 'b']);
  });
});

describe('an empty row of a mandatory repeating question', () => {
  const ok = (item, data) => calcFormOk(toTree([{ linkId: 'q', type: 'string', repeats: true, required: true, item }])[0], storeOf(data));
  const plain = [{ linkId: 's', type: 'string' }];
  const withDefault = [{ linkId: 's', type: 'string', initial: [{ valueString: 'std' }] }];
  const computed = [{ linkId: 's', type: 'string', extension: [{ url: SDC + 'calculatedExpression', valueExpression: { language: 'text/fhirpath', expression: "'x'" } }] }];

  it('is fine beside an answered one, wherever it stands', () => {
    expect(ok(undefined, { q: ['a', undefined] })).toBe(true);
    expect(ok(undefined, { q: ['', 'a'] })).toBe(true);
  });
  it('is not named by the message of a locked question either', () => {
    const [node] = toTree([{ linkId: 'q', type: 'string', repeats: true, required: true, item: plain }]);
    const rows = (data) => { const store = storeOf(data); return judgedRows(node, data.q, (id) => store.get(id)); };
    expect(rows({ q: ['a', undefined] })).toEqual(['a']);
    expect(rows({ q: ['a', undefined], [subKey('q')]: [{}, { s: ['note'] }] })).toEqual(['a', undefined]);
    expect(rows({ q: [undefined, ''] })).toEqual([undefined]);
  });
  it('fails when no row is answered', () => {
    expect(ok(undefined, { q: [undefined, ''] })).toBe(false);
  });
  it('fails when its sub-question was answered by hand', () => {
    expect(ok(plain, { q: ['a', undefined], [subKey('q')]: [{}, { s: ['note'] }] })).toBe(false);
    expect(ok(withDefault, { q: ['a', undefined], [subKey('q')]: [{}, { s: ['other'] }] })).toBe(false);
  });
  it('is not begun by a default or a calculated value', () => {
    expect(ok(withDefault, { q: ['a', undefined], [subKey('q')]: [{}, { s: ['std'] }] })).toBe(true);
    expect(ok(computed, { q: ['a', undefined], [subKey('q')]: [{}, { s: ['x'] }] })).toBe(true);
  });
  describe('whose sub-question has an expression', () => {
    const initial = [{ linkId: 's', type: 'string', extension: [{ url: SDC + 'initialExpression', valueExpression: { language: 'text/fhirpath', expression: "'10 mg'" } }] }];
    const at = [{ id: subKey('q'), idx: 1 }];
    // The form as filled by the expressions, then `edit`ed in the second row.
    const check = (item, edit, data = { q: ['aspirin', undefined] }) => {
      const tree = toTree([{ linkId: 'q', type: 'string', repeats: true, required: true, item }]);
      const store = storeOf(data);
      const base = { resourceType: 'Questionnaire', item: tree.map((n) => nodeToFHIRItem(n)) };
      const run = (evaluate) => { const values = store.toValueMap(); evaluate(values, buildQR(base, values)); store.merge(values); };
      if (data.q && !data[subKey('q')]) run((values, qr) => evalInitialExprNodes(tree, qr, fp, values));
      run((values, qr) => evalCalcNodes(tree, qr, fp, values, {}, base));
      edit?.(store);
      return calcFormOk(tree[0], store);
    };

    it.each([['initial', initial], ['calculated', computed]])('is begun when somebody typed over the %s value', (_name, item) => {
      expect(check(item)).toBe(true);
      expect(check(item, (s) => s.set('s', '500 mg', at))).toBe(false);
    });
    it('is not begun when the computed value was typed back, or the answer cleared', () => {
      expect(check(initial, (s) => { s.set('s', '500 mg', at); s.set('s', '10 mg', at); })).toBe(true);
      expect(check(initial, (s) => s.set('s', '', at))).toBe(true);
    });
    it.each([['integer', '10', 12, 10], ['decimal', '2.5', 3, 2.5]])('nor when a computed %s was', (type, expression, other, same) => {
      const item = [{ linkId: 's', type, extension: [{ url: SDC + 'initialExpression', valueExpression: { language: 'text/fhirpath', expression } }] }];
      expect(check(item, (s) => s.set('s', other, at))).toBe(false);
      expect(check(item, (s) => { s.set('s', other, at); s.set('s', same, at); })).toBe(true);
    });
    it('is still begun after an undo of a change to the form', () => {
      expect(check(initial, (s) => { s.set('s', '500 mg', at); s.replaceAll(_unchanged(s.toValueMap(), new Map(), new Map())); })).toBe(false);
    });
    it('is not begun by an answer a pre-fill brings', () => {
      const answer = [{ valueString: 'aspirin' }, { item: [strings('s', '20 mg')] }];
      const tree = toTree([{ linkId: 'q', type: 'string', repeats: true, item: initial }]);
      expect(check(initial, (s) => { const values = s.toValueMap(); importQRAnswers(QR({ linkId: 'q', answer }), values, tree); s.replaceAll(values); })).toBe(true);
    });
    it('is begun by the first answer in a row the expression has not filled', () => {
      expect(check(initial, (s) => s.set('s', '5 mg', at), { q: ['aspirin', undefined], [subKey('q')]: [{ s: ['10 mg'] }] })).toBe(false);
    });
    it('is not begun by loaded answers, which do not say who gave them', () => {
      expect(check(initial, null, { q: ['aspirin', undefined], [subKey('q')]: [{ s: ['10 mg'] }, { s: ['20 mg'] }] })).toBe(true);
    });
  });
  it('still counts towards the minimum number of answers', () => {
    const [node] = toTree([{ linkId: 'q', type: 'string', repeats: true, required: true }]);
    expect(calcFormOk(node, storeOf({ q: ['a', undefined] }), undefined, 2)).toBe(false);
  });
});

describe('a calculated repeating question', () => {
  const copy = { linkId: 'q', type: 'string', repeats: true, extension: [{ url: SDC + 'calculatedExpression', valueExpression: { language: 'text/fhirpath', expression: "%resource.repeat(item).where(linkId='src').answer.value" } }], item: [{ linkId: 'dose', type: 'string' }] };
  const src = { linkId: 'src', type: 'string', repeats: true };
  const doses = (rows, items = [src, copy], wrap = (map) => map, unwrap = (values) => values) => {
    const base = { resourceType: 'Questionnaire', item: items };
    const values = wrap({ src: rows, q: ['aspirin', 'ibuprofen'], [subKey('q')]: [{ dose: ['of aspirin'] }, { dose: ['of ibuprofen'] }] });
    evalCalcNodes(toTree(items), buildQR(base, values), fp, values, {}, base);
    return unwrap(values)[subKey('q')].map((m) => m.dose?.[0]);
  };

  it('keeps a sub-answer with its value when another value goes, comes or moves', () => {
    expect(doses(['ibuprofen'])).toEqual(['of ibuprofen']);
    expect(doses(['ibuprofen', 'aspirin'])).toEqual(['of ibuprofen', 'of aspirin']);
    expect(doses(['warfarin', 'aspirin', 'ibuprofen'])).toEqual([undefined, 'of aspirin', 'of ibuprofen']);
  });
  it('also inside a repeating group', () => {
    expect(doses(['ibuprofen'], [{ linkId: 'g', type: 'group', repeats: true, item: [src, copy] }], (map) => ({ g: [map] }), (values) => values.g[0])).toEqual(['of ibuprofen']);
  });
  it('a calculation that reads the sub-answers finds them with their value in the same pass', () => {
    const dose = { linkId: 'dose', type: 'string' };
    const total = { linkId: 'total', type: 'string', extension: [{ url: SDC + 'calculatedExpression', valueExpression: { language: 'text/fhirpath', expression: "%resource.repeat(item).where(linkId='q').answer.where(value='ibuprofen').item.answer.value" } }] };
    const items = [src, { ...copy, item: [dose] }, total];
    const base = { resourceType: 'Questionnaire', item: items };
    const values = { src: ['ibuprofen'], q: ['aspirin', 'ibuprofen'], [subKey('q')]: [{ dose: ['1'] }, { dose: ['400'] }] };
    evalCalcNodes(toTree(items), buildQR(base, values), fp, values, {}, base);
    expect(values.total).toBe('400');
  });
  it.each([
    ['a constant', "'n'", 'n+n'],
    ['the number of rows', "'n' + %resource.repeat(item).where(linkId='src').answer.count().toString()", 'n2+n2'],
    ['the value of its row', "%resource.repeat(item).where(linkId='q').answer.value", 'ibuprofen+warfarin'],
  ])('fills a calculated sub-question of a new row in the same pass: %s', (_name, expression, joined) => {
    const calc = (linkId, e) => ({ linkId, type: 'string', extension: [{ url: SDC + 'calculatedExpression', valueExpression: { language: 'text/fhirpath', expression: e } }] });
    const items = [src, { ...copy, item: [calc('dose', expression)] }, calc('total', "%resource.repeat(item).where(linkId='q').answer.item.where(linkId='dose').answer.value.join('+')")];
    const base = { resourceType: 'Questionnaire', item: items };
    const values = { src: ['ibuprofen', 'warfarin'], q: ['aspirin', 'ibuprofen'], [subKey('q')]: [{ dose: ['old'] }, { dose: ['old'] }] };
    evalCalcNodes(toTree(items), buildQR(base, values), fp, values, {}, base);
    expect(values[subKey('q')].map((m) => m.dose[0]).join('+')).toBe(joined);
    expect(values.total).toBe(joined);
  });
  it('that waits for a circular pair does not hold back what is calculated inside it', () => {
    const read = (id) => `%resource.item.where(linkId='${id}').answer.value`;
    const calc = (linkId, e, more) => ({ linkId, type: 'string', extension: [{ url: SDC + 'calculatedExpression', valueExpression: { language: 'text/fhirpath', expression: e } }], ...more });
    const items = [src, calc('total', "%resource.repeat(item).where(linkId='q').answer.item.where(linkId='dose').answer.value.join('+')"), calc('x', read('y')), calc('y', read('x')),
      calc('q', `${read('src')} | ${read('x')}`, { repeats: true, item: [calc('dose', "'std'")] })];
    const base = { resourceType: 'Questionnaire', item: items };
    const values = { src: ['a', 'b'], q: ['a', 'b'], [subKey('q')]: [{ dose: ['s'] }, { dose: ['s'] }] };
    evalCalcNodes(toTree(items), buildQR(base, values), fp, values, {}, base);
    expect(values.total).toBe('std+std');
  });
  it('does not count a switched-off sub-question of a new row', () => {
    const calc = (linkId, e, more) => ({ linkId, type: 'string', extension: [{ url: SDC + 'calculatedExpression', valueExpression: { language: 'text/fhirpath', expression: e } }], ...more });
    const off = { enableWhen: [{ question: 'b', operator: '=', answerBoolean: true }] };
    const items = [{ linkId: 'b', type: 'boolean' }, src, { ...copy, item: [calc('dose', "'std'", off)] }, calc('total', "%resource.repeat(item).where(linkId='q').answer.item.where(linkId='dose').answer.count().toString()")];
    const base = { resourceType: 'Questionnaire', item: items };
    const tree = toTree(items);
    const store = storeOf({ src: ['ibuprofen', 'warfarin'], q: ['aspirin', 'ibuprofen'], [subKey('q')]: [{ dose: ['std'] }, { dose: ['std'] }] });
    const values = store.toValueMap();
    const enabled = settleEnablement(tree, store, { fp, response: (path) => entryQR(base, values, undefined, path), variables: () => ({}) });
    evalCalcNodes(tree, enabled.qr, fp, values, {}, base, null, undefined, null, (q, path) => pruneDisabled(q, enabled, path));
    expect(values.total).toBe('0');
  });
  it('is matched in many rows without a delay', () => {
    const rows = (n, from) => Array.from({ length: n }, (_, i) => 'v' + (i + from));
    expect(matchAnswers(rows(3000, 0), rows(3000, 1)).filter((at) => at >= 0)).toHaveLength(2999);
  }, 5000);
  it('keeps them when a new row changes every value', () => {
    const counted = { ...copy, extension: [{ url: SDC + 'calculatedExpression', valueExpression: { language: 'text/fhirpath', expression: "%resource.item.where(linkId='src').answer.value.select($this + ' of ' + %resource.item.where(linkId='src').answer.count().toString())" } }] };
    expect(doses(['a', 'b', 'c'], [src, counted])).toEqual(['of aspirin', 'of ibuprofen', undefined]);
  });
  it('keeps it in a row whose value alone was corrected, not in one that was emptied', () => {
    expect(doses(['aspirin 100', 'ibuprofen'])).toEqual(['of aspirin', 'of ibuprofen']);
    expect(doses([])).toEqual([undefined]);
  });
});

describe('an initial expression over a static default', () => {
  const node = (extra) => toTree([{ linkId: 'c', answerOption: options('a', 'b', 'c'), extension: [...(extra.extension ?? []), { url: SDC + 'initialExpression', valueExpression: { language: 'text/fhirpath', expression: "'c'" } }],
    ...Object.fromEntries(Object.entries(extra).filter(([k]) => k !== 'extension')) }]);
  const run = (tree, value) => { const values = { c: [value] }; evalInitialExprNodes(tree, QR(), fp, values, {}, {}, null, new Map()); return [values.c].flat(); };
  const list = () => node({ type: 'choice', repeats: true, extension: control('check-box'), initial: [{ valueCoding: { code: 'a' } }, { valueCoding: { code: 'b' } }] });

  it('replaces the default of a checklist with several codes', () => { expect(run(list(), 'a,b')).toEqual(['c']); });
  it('leaves the boxes somebody ticked', () => { expect(run(list(), 'a')).toEqual(['a']); });
  it('replaces the picked option an open choice starts with', () => {
    const tree = node({ type: 'open-choice', initial: [{ valueCoding: { code: 'a', display: 'A' } }] });
    expect(run(tree, { code: 'a', display: 'A' })).toEqual(['c']);
  });
});

describe('sub-answers of a calculated question over several edits', () => {
  const calc = (linkId, e, more) => ({ linkId, type: 'string', extension: [{ url: SDC + 'calculatedExpression', valueExpression: { language: 'text/fhirpath', expression: e } }], ...more });
  const all = (id) => `%resource.repeat(item | answer).where(linkId='${id}').answer.value`;
  const form = [
    { linkId: 'off', type: 'boolean' },
    { linkId: 'src', type: 'string', repeats: true, enableWhen: [{ question: 'off', operator: '!=', answerBoolean: true }] },
    calc('total', `${all('dose')}.count().toString()`),
    calc('q', all('src'), { repeats: true, item: [{ linkId: 'dose', type: 'string' }, { linkId: 'unit', type: 'string', enableWhen: [{ question: 'dose', operator: 'exists', answerBoolean: true }] }] }),
  ];
  // The form at the root, or as an entry of a repeating group; `set` changes answers and calculates as the preview does.
  const open = (inGroup) => {
    const items = inGroup ? [{ linkId: 'g', type: 'group', repeats: true, item: form }] : form;
    const base = { resourceType: 'Questionnaire', item: items };
    const tree = toTree(items);
    const store = storeOf(inGroup ? { g: [{}] } : {});
    const at = inGroup ? entry('g', 0) : [];
    const recalc = () => {
      const values = store.toValueMap();
      const enabled = settleEnablement(tree, store, { fp, response: (path) => entryQR(base, values, undefined, path), variables: () => ({}) });
      const prune = (q, path) => pruneDisabled(q, enabled, path);
      evalCalcNodes(tree, enabled.qr, fp, values, {}, base, null, undefined, null, prune);
      store.merge(values);
      expect(enabled.qr.item).toEqual(prune(buildQR(base, store.toValueMap(), undefined, { itemText: true })).item); // the live response is the one a fresh build gives
    };
    const scope = () => store._scope(at);
    return {
      store, tree, at,
      set: (answers) => { Object.assign(scope(), answers); recalc(); },
      type: (value, row = 0, id = 'dose') => { store.set(id, value, [...at, ...entry(subKey('q'), row)]); recalc(); },
      doses: () => scope()[subKey('q')].map((m) => m.dose?.[0]),
      total: () => scope().total[0],
    };
  };

  describe.each([['at the root', false], ['inside a repeating group', true]])('%s', (_where, inGroup) => {
    it.each([['one row', ['aspirin']], ['several rows', ['aspirin', 'ibuprofen']]])('come back when the source is cleared and typed again: %s', (_name, rows) => {
      const f = open(inGroup);
      f.set({ src: rows });
      rows.forEach((r, i) => f.type('of ' + r, i));
      const typed = f.doses();
      f.set({ src: [] });
      expect(f.doses()).toEqual([undefined]);
      expect(f.total()).toBe('0');
      f.set({ src: [...rows].reverse() });
      expect(f.doses()).toEqual([...typed].reverse());
      f.set({ src: [undefined] });
      f.set({ src: rows });
      expect(f.doses()).toEqual(typed);
      expect(f.total()).toBe(String(rows.length));
    });
    it('come back when the source is switched off and on', () => {
      const f = open(inGroup);
      f.set({ src: ['aspirin', 'ibuprofen'] });
      f.type('100', 0);
      f.type('400', 1);
      f.set({ off: [true] });
      expect(f.doses()).toEqual([undefined]);
      f.set({ off: [false] });
      expect(f.doses()).toEqual(['100', '400']);
    });
    it('are not given to another value by way of an empty field', () => {
      const f = open(inGroup);
      f.set({ src: ['70'] });
      f.type('note');
      f.set({ src: [''] });
      f.set({ src: ['71'] });
      expect(f.doses()).toEqual([undefined]);
      f.set({ src: ['70'] });
      expect(f.doses()).toEqual(['note']);
    });
    it('are remembered for a value that goes while the others change, and given to no other', () => {
      const f = open(inGroup);
      f.set({ src: ['a', 'b'] });
      f.type('of a', 0);
      f.type('of b', 1);
      f.set({ src: ['c'] });
      expect(f.doses()).toEqual([undefined]);
      f.type('of c');
      f.set({ src: ['c', 'b', 'a'] });
      expect(f.doses()).toEqual(['of c', 'of b', 'of a']);
    });
    it('typed while there is no value stay in their row, beside those that come back', () => {
      const f = open(inGroup);
      f.set({ src: ['a'] });
      f.type('of a');
      f.type('mg', 0, 'unit');
      f.set({ src: [] });
      f.type('new');
      expect(f.total()).toBe('1');
      f.set({ src: ['a'] });
      expect(f.doses()).toEqual(['new']);
      expect(f.store.get('unit', [...f.at, ...entry(subKey('q'), 0)])).toBe('mg');
    });
    it('of a loaded response without the source are not lost', () => {
      const f = open(inGroup);
      f.set({ q: ['aspirin', 'ibuprofen'], [subKey('q')]: [{ dose: ['100'] }, { dose: ['400'] }] });
      expect(f.doses()).toEqual([undefined]);
      f.set({ src: ['ibuprofen'] });
      expect(f.doses()).toEqual(['400']);
      f.set({ src: ['ibuprofen', 'aspirin'] });
      expect(f.doses()).toEqual(['400', '100']);
    });
    it('are remembered over an undo, but not in the export', () => {
      const f = open(inGroup);
      f.set({ src: ['a'] });
      f.type('of a');
      f.set({ src: [] });
      expect(JSON.stringify(f.store.toValueMap())).not.toContain('of a');
      const values = f.store.toValueMap();
      const shapes = new Map(['g', 'off', 'src', 'total', 'q', 'dose', 'unit'].map((id) => [id, id === 'g' ? '["group",true]' : 's']));
      f.store.clear();
      f.store.merge(_unchanged(values, shapes, shapes));
      f.set({ src: ['a'] });
      expect(f.doses()).toEqual(['of a']);
    });
    it('of a question whose type was changed are forgotten', () => {
      const f = open(inGroup);
      f.set({ src: ['a'] });
      f.type('of a');
      f.set({ src: [] });
      f.store.removeInEntries('dose', [...(inGroup ? ['g'] : []), subKey('q')]);
      f.set({ src: ['a'] });
      expect(f.doses()).toEqual([undefined]);
    });
  });

  it('keep their value when the server answers a calculated question differently', () => {
    const f = open(false);
    f.set({ src: ['aspirin'] });
    f.type('100');
    const values = f.store.toValueMap();
    importQRAnswers(QR(strings('q', 'warfarin')), values, f.tree);
    f.store.merge(values);
    f.set({});
    expect(f.doses()).toEqual(['100']);
  });

  it('an untouched repeat inside an entry leaves no value beside the entries', () => {
    const items = [{ linkId: 'g', type: 'group', repeats: true, item: [{ linkId: 'x', type: 'string' }, { linkId: 'h', type: 'group', repeats: true, item: [calc('len', all('x'))] }] }];
    const base = { resourceType: 'Questionnaire', item: items };
    const values = { g: [{ x: ['a'] }] };
    const qr = buildQR(base, values);
    evalCalcNodes(toTree(items), qr, fp, values, {}, base);
    expect(values).toEqual({ g: [{ x: ['a'] }] });
  });

  it('a calculated checklist is read by other calculations as its separate codes', () => {
    const items = [calc('list', "'a' | 'b'", { type: 'choice', repeats: true, answerOption: options('a', 'b') }), calc('n', "%resource.item.where(linkId='list').answer.value.code.join('+')")];
    items[0].extension.push(...control('check-box'));
    const base = { resourceType: 'Questionnaire', item: items };
    const values = {};
    evalCalcNodes(toTree(items), buildQR(base, values), fp, values, {}, base);
    expect(values).toEqual({ list: 'a,b', n: 'a+b' });
  });
});

describe('a checklist ticked in another order', () => {
  const list = (...expression) => ({ linkId: 's', type: 'choice', repeats: true, answerOption: options('a', 'b'), extension: [...control('check-box'), ...expression] });
  const initial = { url: SDC + 'initialExpression', valueExpression: { language: 'text/fhirpath', expression: "'a' | 'b'" } };

  it('is not an answer somebody gave', () => {
    const tree = toTree([{ linkId: 'p', type: 'string', repeats: true, required: true, item: [list(initial)] }]);
    const store = storeOf({ p: ['x', undefined] });
    const values = store.toValueMap();
    evalInitialExprNodes(tree, QR(), fp, values);
    store.merge(values);
    expect(calcFormOk(tree[0], store)).toBe(true);
    store.set('s', 'b,a', entry(subKey('p'), 1));
    expect(calcFormOk(tree[0], store)).toBe(true);
    store.set('s', 'b', entry(subKey('p'), 1));
    expect(calcFormOk(tree[0], store)).toBe(false);
  });

  it('is still the default, which tells no entries apart', () => {
    const tree = toTree([{ linkId: 'g', type: 'group', repeats: true, item: [{ ...list(), initial: [{ valueCoding: { code: 'a' } }, { valueCoding: { code: 'b' } }] }, { linkId: 'x', type: 'string' }, { linkId: 'y', type: 'string' }] }]);
    const values = { g: [{ s: ['b,a'], x: ['1'], y: ['mine'] }] };
    importQRAnswers(QR({ linkId: 'g', item: [strings('x', '1'), { linkId: 's', answer: [{ valueCoding: { code: 'a' } }] }] }), values, tree);
    expect(values.g[0].y).toEqual(['mine']);
  });
});

describe('a pre-fill over sub-answers', () => {
  const tree = toTree([{ linkId: 'q', type: 'string', text: 'Drug', repeats: true, item: [{ linkId: 's', type: 'string' }, { linkId: 't', type: 'string' }] }]);
  const run = (values, ...answer) => ({ ...importQRAnswers(QR({ linkId: 'q', answer }), values, tree), values });

  it('keeps one typed before its question was answered', () => {
    expect(run({ [subKey('q')]: [{ s: ['10 mg'] }] }, { valueString: 'Aspirin' })).toMatchObject({ replaced: [], values: { q: ['Aspirin'], [subKey('q')]: [{ s: ['10 mg'] }] } });
    expect(run({ [subKey('q')]: [{ t: ['note'] }] }, { item: [strings('s', '5')] }).values[subKey('q')]).toEqual([{ s: ['5'], t: ['note'] }]);
  });
  it('names the question when typed ones find no value', () => {
    expect(run({ q: ['Aspirin'], [subKey('q')]: [{ s: ['10 mg'] }] }, { valueString: 'Ibuprofen' }).replaced).toEqual(['Drug']);
    expect(run({ q: ['Aspirin'], [subKey('q')]: [{}] }, { valueString: 'Ibuprofen' }).replaced).toEqual([]);
  });
  it('names a group whose entry held a quantity still being typed, not one that was cleared', () => {
    const visits = toTree([{ linkId: 'g', type: 'group', text: 'Visits', repeats: true, item: [{ linkId: 'x', type: 'string' }, { linkId: 'w', type: 'quantity' }] }]);
    const replaced = (w) => importQRAnswers(QR({ linkId: 'g', item: [strings('x', '1')] }), { g: [{ w: [w] }] }, visits).replaced;
    expect(replaced({ incomplete: true, pending: { value: '7', unit: '' } })).toEqual(['Visits']);
    expect(replaced({ value: '', unit: 'kg' })).toEqual([]);
  });
});

describe('remembered sub-answers one level down and in circles', () => {
  const calc = (linkId, e, more) => ({ linkId, type: 'string', extension: [{ url: SDC + 'calculatedExpression', valueExpression: { language: 'text/fhirpath', expression: e } }], ...more });
  const all = (id) => `%resource.repeat(item | answer).where(linkId='${id}').answer.value`;
  const text = (linkId) => ({ linkId, type: 'string' });
  const many = (linkId) => ({ ...text(linkId), repeats: true });
  const open = (items, resolve) => {
    const base = { resourceType: 'Questionnaire', item: items };
    const tree = toTree(items);
    const store = storeOf({});
    const recalc = () => {
      const values = store.toValueMap();
      const qr = buildQR(base, values, resolve, { itemText: true });
      evalCalcNodes(tree, qr, fp, values, {}, base, null, resolve);
      store.merge(values);
      expect(qr.item).toEqual(buildQR(base, store.toValueMap(), resolve, { itemText: true }).item);
    };
    return { store, tree, recalc, set: (id, rows, path) => { store._scopeOrCreate(path)[id] = rows; recalc(); } };
  };
  const row = (i) => entry(subKey('q'), i);
  const inner = (i) => [...row(i), ...entry(subKey('q2'), 0)];

  it('go with the outer row and come back with it', () => {
    const f = open([many('src'), calc('q', all('src'), { repeats: true, item: [text('in'), calc('q2', all('in'), { repeats: true, item: [text('s')] })] })]);
    f.set('src', ['a', 'b']);
    f.set('in', ['k'], row(1));
    f.set('s', ['deep'], inner(1));
    f.set('in', [], row(1));
    f.set('src', ['a']);
    f.set('src', ['a', 'b']);
    f.set('in', ['k'], row(1));
    expect(f.store.get('s', inner(1))).toBe('deep');
  });

  it('are named when a pre-fill takes the entry they were in', () => {
    const f = open([{ linkId: 'g', type: 'group', text: 'Visits', repeats: true, item: [text('k'), calc('q', all('k'), { repeats: true, item: [text('s')] })] }]);
    const at = entry('g', 0);
    f.set('k', ['x'], at);
    f.set('s', ['sx'], [...at, ...row(0)]);
    f.set('k', [], at);
    expect(importQRAnswers(QR({ linkId: 'g', item: [strings('k', 'y')] }), f.store.toValueMap(), f.tree).replaced).toEqual(['Visits']);
  });

  it('do not make a question that reads them change on every calculation', () => {
    const f = open([calc('q', "iif(%resource.repeat(item | answer).where(linkId='dose').answer.exists(), {}, 'dose missing')", { repeats: true, item: [text('dose')] })]);
    f.recalc();
    f.set('dose', ['5'], row(0));
    f.recalc();
    const settled = JSON.stringify(f.store.toValueMap());
    for (let i = 0; i < 2; i++) {
      f.recalc();
      expect(JSON.stringify(f.store.toValueMap())).toBe(settled);
    }
  });

  it('typed in a nested group of the empty row come before the entries that return', () => {
    const f = open([many('src'), calc('q', all('src'), { repeats: true, item: [{ linkId: 'h', type: 'group', repeats: true, item: [text('x'), text('y')] }] })]);
    f.set('src', ['a']);
    f.set('h', [{ x: ['x0'], y: ['y0'] }, { x: ['x1'] }], row(0));
    f.set('src', []);
    f.store.set('x', 'new', [...row(0), ...entry('h', 0)]);
    f.recalc();
    f.set('src', ['a']);
    expect(f.store._scope(row(0)).h.map((m) => [m.x?.[0], m.y?.[0]])).toEqual([['new', undefined], ['x0', 'y0'], ['x1', undefined]]);
  });

  describe('of a nested repeating question', () => {
    const meds = [many('src'), calc('q', all('src'), { repeats: true, item: [{ ...many('med'), item: [text('dose'), text('unit')] }] })];
    // [medicine, dose, unit] of each row after `typed` was put into the empty row and the outer value came back
    const after = (before, typed) => {
      const f = open(meds);
      f.set('src', ['a']);
      Object.assign(f.store._scopeOrCreate(row(0)), before);
      f.recalc();
      f.set('src', []);
      Object.assign(f.store._scopeOrCreate(row(0)), typed);
      f.recalc();
      f.set('src', ['a']);
      const m = f.store._scope(row(0));
      return m.med.map((v, i) => [v, m[subKey('med')][i]?.dose?.[0], m[subKey('med')][i]?.unit?.[0]]);
    };
    const two = { med: ['aspirin', 'ibuprofen'], [subKey('med')]: [{ dose: ['100'] }, { dose: ['400'] }] };

    it('never get another value', () => {
      expect(after({ med: ['aspirin'], [subKey('med')]: [{ dose: ['100'] }] }, { med: ['ibuprofen'] })).toEqual([['ibuprofen', undefined, undefined], ['aspirin', '100', undefined]]);
      expect(after(two, { med: ['ibuprofen'], [subKey('med')]: [{ unit: ['mg'] }] })).toEqual([['ibuprofen', '400', 'mg'], ['aspirin', '100', undefined]]);
    });
    it('typed without a value stay in their row', () => {
      expect(after(two, { [subKey('med')]: [{ unit: ['mg'] }] })).toEqual([['aspirin', '100', 'mg'], ['ibuprofen', '400', undefined]]);
    });
  });

  it.each([['with an answer under it', { unit: ['mg'] }], ['alone', {}]])('of a calculated nested question never get another value: one typed %s', (_name, under) => {
    const f = open([many('src'), calc('q', all('src'), { repeats: true, item: [text('in'), calc('q2', all('in'), { repeats: true, item: [text('dose'), text('unit')] })] })]);
    f.set('src', ['a']);
    f.set('in', ['aspirin'], row(0));
    f.set('dose', ['100'], inner(0));
    f.set('src', []);
    f.set('in', ['ibuprofen'], row(0));
    Object.assign(f.store._scopeOrCreate(inner(0)), under);
    f.recalc();
    f.set('src', ['a']);
    expect(f.store.get('q2', row(0))).toBe('ibuprofen');
    expect(f.store._scope(inner(0))).toMatchObject(under);
    expect(f.store.get('dose', inner(0))).toBeUndefined();
    f.set('in', ['aspirin'], row(0));
    expect(f.store.get('dose', inner(0))).toBe('100');
  });

  it('stay with their value when the outer and the inner rows change at once', () => {
    const f = open([many('src'), many('m'), calc('q', all('src'), { repeats: true, item: [calc('q2', all('m'), { repeats: true, item: [text('dose')] })] })]);
    f.set('m', ['asp']);
    f.set('src', ['a']);
    f.set('dose', ['100'], inner(0));
    f.set('src', []);
    f.set('m', ['ibu']);
    f.set('dose', ['5'], inner(0));
    f.store.data.m = ['war', 'zin'];
    f.set('src', ['a']);
    const doses = () => f.store._scope(row(0))[subKey('q2')].map((map) => map.dose?.[0]);
    expect(doses()).toEqual(['5', undefined]);
    f.set('m', ['war', 'asp', 'zin']);
    expect(doses()).toEqual(['5', '100', undefined]);
  });

  it('under a value equal to the default stay with it', () => {
    const f = open([many('src'), calc('q', all('src'), { repeats: true, item: [{ ...many('med'), initial: [{ valueString: 'std' }], item: [text('dose'), text('unit')] }] })]);
    f.set('src', ['a']);
    Object.assign(f.store._scopeOrCreate(row(0)), { med: ['aspirin'], [subKey('med')]: [{ dose: ['100'] }] });
    f.set('src', []);
    Object.assign(f.store._scopeOrCreate(row(0)), { med: ['std'], [subKey('med')]: [{ unit: ['mg'] }] });
    f.set('src', ['a']);
    expect(f.store._scope(row(0))).toMatchObject({ med: ['std', 'aspirin'], [subKey('med')]: [{ unit: ['mg'] }, { dose: ['100'] }] });
  });

  it('remembered for the same value in both rows are joined', () => {
    const f = open([many('src'), calc('q', all('src'), { repeats: true, item: [text('in'), calc('q2', all('in'), { repeats: true, item: [text('s'), text('w')] })] })]);
    f.set('src', ['a']);
    f.set('in', ['k'], row(0));
    f.set('w', ['old'], inner(0));
    f.set('src', []);
    f.set('in', ['k'], row(0));
    f.set('s', ['deep2'], inner(0));
    f.set('in', [], row(0));
    f.set('src', ['a']);
    expect(f.store._scope(inner(0))).toMatchObject({ s: ['deep2'], w: ['old'] });
  });

  it('remembered in the empty row are still there when the outer value returns', () => {
    const f = open([many('src'), calc('q', all('src'), { repeats: true, item: [text('in'), calc('q2', all('in'), { repeats: true, item: [text('s'), text('w')] })] })]);
    f.set('src', ['a']);
    f.set('in', ['k'], row(0));
    f.set('w', ['old'], inner(0));
    f.set('src', []);
    f.set('in', ['k2'], row(0));
    f.set('s', ['deep2'], inner(0));
    f.set('in', [], row(0));
    f.set('src', ['a']);
    expect(f.store.get('w', inner(0))).toBe('old');
    f.set('in', ['k2'], row(0));
    expect(f.store.get('s', inner(0))).toBe('deep2');
    f.set('in', ['k'], row(0));
    expect(f.store.get('w', inner(0))).toBe('old');
  });

  it('typed in two rows without a value wait for the second value', () => {
    const f = open([many('src'), calc('q', all('src'), { repeats: true, item: [text('dose')] })]);
    f.store.merge({ q: [undefined, undefined], [subKey('q')]: [{ dose: ['1'] }, { dose: ['2'] }] });
    f.set('src', ['a']);
    f.set('src', ['a', 'b']);
    expect(f.store.data[subKey('q')].map((m) => m.dose?.[0])).toEqual(['1', '2']);
  });

  it('of an emptied calculation stay remembered when a value is typed over it', () => {
    const f = open([many('src'), calc('q', all('src'), { repeats: true, item: [text('dose')] })]);
    f.set('src', ['a']);
    f.set('dose', ['of a'], row(0));
    f.set('src', []);
    f.store.set('q', 'typed');
    f.set('src', ['a']);
    expect(f.store.get('dose', row(0))).toBe('of a');
  });

  it('typed ones win over what an initial expression gives later', () => {
    const f = open([many('src'), calc('q', all('src'), { repeats: true, item: [{ ...text('s'), extension: [{ url: SDC + 'initialExpression', valueExpression: { language: 'text/fhirpath', expression: '%name' } }] }] })]);
    const written = new Map();
    const init = (name) => { const v = f.store.toValueMap(); evalInitialExprNodes(f.tree, QR(), fp, v, { name }, {}, null, written); f.store.merge(v); };
    f.set('src', ['a']);
    init([]);
    f.store.set('s', 'mine', row(0));
    f.set('src', []);
    init(['Ann']);
    expect(f.store.get('s', row(0))).toBe('Ann');
    f.set('src', ['a']);
    expect(f.store.get('s', row(0))).toBe('mine');
  });

  it('typed over an initial value count as typed after they came back', () => {
    const f = open([many('src'), calc('q', all('src'), { repeats: true, item: [{ ...text('s'), extension: [{ url: SDC + 'initialExpression', valueExpression: { language: 'text/fhirpath', expression: "'std'" } }] }] })]);
    const init = () => { const v = f.store.toValueMap(); evalInitialExprNodes(f.tree, QR(), fp, v); f.store.merge(v); };
    f.set('src', ['a']);
    f.store.data[subKey('q')] = [{}];
    f.set('src', []);
    init();
    f.store.set('s', 'mine', row(0));
    f.set('src', ['a']);
    expect(answeredByHand(f.tree[1].children, f.store._scope(row(0)))).toBe(true);
  });

  it('the code of a value set keeps its display in the live response', () => {
    const resolve = (id, code) => (id === 'c' ? { system: 'urn:x', display: code.toUpperCase() } : null);
    const f = open([many('src'), calc('c', all('src'), { type: 'choice', answerValueSet: 'http://example.org/vs' }), calc('n', "%resource.item.where(linkId='c').answer.value.display")], resolve);
    f.set('src', ['a']);
    expect(f.store.get('n')).toBe('A');
  });
});

it('"Check my form" gives a calculation the sub-answers of a calculated question', () => {
  const calc = (linkId, e, more) => ({ linkId, type: 'string', extension: [{ url: SDC + 'calculatedExpression', valueExpression: { language: 'text/fhirpath', expression: e } }], ...more });
  const items = [calc('q', '{}', { item: [{ linkId: 's', type: 'string' }] }), calc('n', "%resource.repeat(item | answer).where(linkId='s').answer.value")];
  const { run } = createRunner({ tree: toTree(items), base: { resourceType: 'Questionnaire', item: items }, fp });
  expect(run({ s: 'x' }).gave).toEqual({ q: null, n: 'x' });
});

describe('an answer that cannot be read and holds nothing else', () => {
  const tree = toTree([{ linkId: 'q', type: 'choice', text: 'Drug', repeats: true, answerOption: options('a', 'c'), item: [{ linkId: 's', type: 'string' }] }]);
  const unread = { valueCoding: { display: 'Alpha' } };
  const c = { valueCoding: { code: 'c' } };
  const fill = (values, ...answer) => { const { replaced, loaded } = importQRAnswers(QR({ linkId: 'q', answer }), values, tree); return { values, replaced, loaded }; };

  it('leaves the typed row in its place', () => {
    expect(fill({ q: ['a'], [subKey('q')]: [{ s: ['mine'] }] }, unread, c)).toEqual({ values: { q: ['a', 'c'], [subKey('q')]: [{ s: ['mine'] }, {}] }, replaced: [], loaded: 1 });
  });
  it('is left out where nothing was typed', () => {
    expect(fill({}, unread, c).values).toEqual({ q: ['c'], [subKey('q')]: [{}] });
    expect(fill({}, unread)).toEqual({ values: {}, replaced: [], loaded: 0 });
  });
});

describe('the message after a pre-fill', () => {
  const SRC = { url: SDC + 'calculatedExpression', valueExpression: { language: 'text/fhirpath', expression: "'aspirin'" } };
  const replacedOf = (q, s, values, touch = () => {}) => {
    const tree = toTree([{ linkId: 'q', type: 'string', text: 'Drug', repeats: true, ...q, item: [{ linkId: 's', type: 'string', ...s }] }]);
    evalInitialExprNodes(tree, QR(), fp, values);
    const store = storeOf(values);
    touch(store);
    return importQRAnswers(QR(strings('q', 'warfarin')), store.toValueMap(), tree).replaced;
  };
  const initial = { extension: [{ url: SDC + 'initialExpression', valueExpression: { language: 'text/fhirpath', expression: "'x'" } }] };

  it('does not name a question where only an expression had answered', () => {
    expect(replacedOf({}, initial, { q: ['aspirin'] })).toEqual([]);
    expect(replacedOf({}, initial, { q: ['aspirin'] }, (store) => store.set('s', 'typed', entry(subKey('q'), 0)))).toEqual(['Drug']);
  });
  it('names a question with an initial expression, which does not take its value back', () => {
    expect(replacedOf(initial, {}, { q: ['x'], [subKey('q')]: [{ s: ['10 mg'] }] })).toEqual(['Drug']);
  });
  it('does not name a calculated question, whose sub-answers come back', () => {
    expect(replacedOf({ extension: [SRC] }, {}, { q: ['aspirin'], [subKey('q')]: [{ s: ['100'] }] })).toEqual([]);
  });
});
