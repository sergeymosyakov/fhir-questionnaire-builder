// Answers of repeats and checklists stay with their entry, row and value: in the response, in a pre-fill and in the checks.
import { describe, it, expect } from 'vitest';
import { fhirItemToNode } from '../js/fhir/import-item.js';
import { nodeToFHIRItem } from '../js/fhir/export.js';
import { importQRAnswers } from '../js/fhir/qr-import.js';
import { buildResponse } from '../js/fhir/enabled-response.js';
import { evalCalcNodes, evalInitialExprNodes } from '../js/fhir/calc.js';
import { buildQR } from '../js/fhir/qr-builder.js';
import { calcFormOk, judgedRows } from '../js/fhir/form-checks.js';
import { mergeCodings } from '../js/fhir/coding-resolver.js';
import { subKey } from '../js/fhir/entries.js';
import { matchAnswers } from '../js/fhir/same-answer.js';
import { AnswerStore } from '../js/answer-store.js';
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
    expect(values[subKey('q')]).toEqual([{ s: ['of row 2'] }, { t: ['new'] }]);
  });

  it('does not put a typed value where the response has one we cannot read', () => {
    const { values } = fill({ valueSignature: {}, ...only('t', 'new') });
    expect(values.q).toEqual([undefined]);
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
  it('still counts towards the minimum number of answers', () => {
    const [node] = toTree([{ linkId: 'q', type: 'string', repeats: true, required: true }]);
    expect(calcFormOk(node, storeOf({ q: ['a', undefined] }), undefined, 2)).toBe(false);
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
