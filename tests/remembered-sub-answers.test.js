// Sub-answers of a calculated question return only to the value they were given for, and what was done last wins.
import { describe, it, expect } from 'vitest';
import { fhirItemToNode } from '../js/fhir/import-item.js';
import { importQRAnswers } from '../js/fhir/qr-import.js';
import { importFHIR } from '../js/fhir/import.js';
import { evalCalcNodes } from '../js/fhir/calc.js';
import { buildQR } from '../js/fhir/qr-builder.js';
import { subKey } from '../js/fhir/entries.js';
import { AppEvents } from '../js/events.js';
import { AnswerStore } from '../js/answer-store.js';
import { _unchanged } from '../js/ui/undo-redo.js';
import { loadFhirpath } from './helpers/fhirpath-node.js';

const fp = loadFhirpath();
const KEY = subKey('q');
const text = (linkId, more) => ({ linkId, type: 'string', ...more });
const calculated = (expression) => ({ extension: [{ url: 'http://hl7.org/fhir/uv/sdc/StructureDefinition/sdc-questionnaire-calculatedExpression', valueExpression: { language: 'text/fhirpath', expression } }] });
const toTree = (items) => items.map((i) => fhirItemToNode(i, new Map(), []));
const strings = (linkId, ...values) => ({ linkId, answer: values.map((valueString) => ({ valueString })) });
const COPY = "%resource.item.where(linkId='src').answer.value";

// A form whose question `q` is calculated from `src`; `src(...)` answers it, `type` answers a sub-question of a row, each with a calculation after it as in the preview.
function open(sub, expression = COPY, srcType = 'string', more = {}) {
  const items = [text('src', { repeats: true, type: srcType }), text('q', { repeats: true, ...calculated(expression), item: sub, ...more })];
  const base = { resourceType: 'Questionnaire', item: items };
  const tree = toTree(items);
  const store = new AnswerStore({ on() {} });
  const recalc = () => { const values = store.toValueMap(); evalCalcNodes(tree, buildQR(base, values), fp, values, {}, base); store.merge(values); };
  return {
    store, tree, recalc,
    src: (...rows) => { store.data.src = rows; recalc(); },
    type: (id, value, row = 0, more = []) => { store.set(id, value, [{ id: KEY, idx: row }, ...more]); recalc(); },
    rows: (id) => store.data.q.map((v, i) => [v, store.data[KEY][i]?.[id]?.[0]]),
    maps: () => JSON.parse(JSON.stringify(store.data[KEY])),
  };
}
const erase = (word) => Array.from(word, (_, i) => word.slice(0, word.length - i)).slice(1);
const write = (word) => Array.from(word, (_, i) => word.slice(0, i + 1));

describe('a source that passes through empty', () => {
  const doses = () => { const f = open([text('dose')]); f.src('aspirin', 'ibuprofen'); f.type('dose', '81 mg'); f.type('dose', '400 mg', 1); return f; };

  it('gives no sub-answer to another value', () => {
    const f = open([text('dose')]);
    f.src('aspirin');
    f.type('dose', '81 mg');
    f.src();
    f.src('warfarin');
    expect(f.rows('dose')).toEqual([['warfarin', undefined]]);
    f.src('aspirin');
    expect(f.rows('dose')).toEqual([['aspirin', '81 mg']]);
  });
  it('nor when it is erased and typed letter by letter', () => {
    const f = doses();
    for (const v of [...erase('aspirin'), '', ...write('amox')]) f.src(v, 'ibuprofen');
    expect(f.rows('dose')).toEqual([['amox', undefined], ['ibuprofen', '400 mg']]);
  });
  it.each([['pasted', ['aspirin']], ['typed letter by letter', write('aspirin')]])('gives it back to the value it was typed for: %s', (_how, back) => {
    const f = doses();
    for (const v of [...erase('aspirin'), '', ...back]) f.src(v, 'ibuprofen');
    expect(f.rows('dose')).toEqual([['aspirin', '81 mg'], ['ibuprofen', '400 mg']]);
  });
  it('gives it back to a value corrected in place, and to the one before', () => {
    for (const again of ['aspirin 200', 'aspirin 100']) {
      const f = open([text('dose')]);
      f.src('aspirin 100');
      f.type('dose', '1 tablet');
      f.src('aspirin 200');
      expect(f.rows('dose')).toEqual([['aspirin 200', '1 tablet']]);
      f.src();
      f.src(again);
      expect(f.rows('dose')).toEqual([[again, '1 tablet']]);
    }
  });
  it('does not carry it on to a longer value that begins like the one it came back for', () => {
    const f = open([text('dose')]);
    f.src('B1');
    f.type('dose', 'x');
    f.src();
    for (const v of write('B12')) f.src(v);
    expect(f.rows('dose')).toEqual([['B12', undefined]]);
    f.src('B1');
    expect(f.rows('dose')).toEqual([['B1', 'x']]);
  });
  it('nor from a value the row only had in passing', () => {
    const f = open([text('dose')], `${COPY}.select($this / 2)`, 'decimal');
    f.src(70);
    f.type('dose', 'x');
    f.src(7);
    f.src();
    f.src(7);
    f.src(75);
    expect(f.rows('dose')).toEqual([['37.5', undefined]]);
    f.src(70);
    expect(f.rows('dose')).toEqual([['35', 'x']]);
  });
  it('keeps the rows of equal values apart', () => {
    const f = open([text('dose')]);
    f.src('a', 'a');
    f.type('dose', 'second', 1);
    f.src();
    f.src('a', 'a');
    expect(f.rows('dose')).toEqual([['a', undefined], ['a', 'second']]);
  });
  it('takes the one with a sub-answer when one of two equal values goes', () => {
    for (const [first, rows] of [['b', [['b', undefined], ['a', 'second']]], [undefined, [['a', 'second']]]]) {
      const f = open([text('dose')]);
      f.src('a', 'a');
      f.type('dose', 'second', 1);
      f.src(first, 'a');
      expect(f.rows('dose')).toEqual(rows);
    }
  });
  it('leaves it in its row while two rows are equal for a moment', () => {
    const f = open([text('dose')]);
    f.src('aspirin', 'aspirin 100');
    f.type('dose', '1 tab', 1);
    for (const v of ['aspirin 1', 'aspirin ', 'aspirin', 'aspiri', 'aspirin', 'aspirin 2']) f.src('aspirin', v);
    expect(f.rows('dose')).toEqual([['aspirin', undefined], ['aspirin 2', '1 tab']]);
  });
  it.each([['only the other row has one', undefined], ['both have one', '2 tab']])('nor takes it from the other of the two: %s', (_name, first) => {
    const f = open([text('dose')]);
    f.src('aspirin 100', 'aspirin');
    if (first) f.type('dose', first);
    f.type('dose', '1 tab', 1);
    for (const v of ['aspirin 1', 'aspirin ', 'aspirin', 'aspiri', 'aspirin', 'aspirin 2']) f.src(v, 'aspirin');
    expect(f.rows('dose')).toEqual([['aspirin 2', first], ['aspirin', '1 tab']]);
  });
  it('keeps the order of equal rows when one above them goes or comes', () => {
    const f = open([text('dose')]);
    f.src('v', 'a', 'a');
    f.type('dose', 'x', 1);
    f.type('dose', 'y', 2);
    f.src('a', 'a');
    expect(f.rows('dose')).toEqual([['a', 'x'], ['a', 'y']]);
    f.src('v', 'a', 'a');
    expect(f.rows('dose')).toEqual([['v', undefined], ['a', 'x'], ['a', 'y']]);
  });
  it('does not give it to a value it only had while it was being erased', () => {
    const f = open([text('dose')]);
    for (const v of ['aspirin', 'aspiri', 'as']) { f.src(v); if (v === 'aspirin') f.type('dose', '81 mg'); }
    f.src();
    f.src('as');
    expect(f.rows('dose')).toEqual([['as', undefined]]);
  });
  it('but gives it to a shorter code picked from a list', () => {
    const f = open([text('dose')], COPY, 'string', { type: 'choice', answerOption: ['E11', 'E11.9'].map((code) => ({ valueCoding: { code } })) });
    f.src('E11.9');
    f.type('dose', 'x');
    f.src('E11');
    f.src();
    f.src('E11');
    expect(f.rows('dose')).toEqual([['E11', 'x']]);
  });
  it('still knows whose it is after a row above was removed', () => {
    const f = open([text('dose')]);
    f.src('z', 'B1');
    f.type('dose', 'x', 1);
    f.src('z', 'B2');
    f.store.removeInstance(KEY, 0);
    f.store.set('q', f.store.get('q$$1'), [], { moved: true });
    f.store.remove('q$$1');
    f.store.set('q$$n', 0);
    f.src('B2');
    f.src();
    f.src('B1');
    expect(f.rows('dose')).toEqual([['B1', 'x']]);
  });
  it('knows the new value of a row the user changed', () => {
    const f = open([text('dose')]);
    f.src('a');
    f.type('dose', 'x');
    f.store.set('q', 'b');
    f.src();
    f.src('b');
    expect(f.rows('dose')).toEqual([['b', 'x']]);
  });
  it('gives one that a response sent for a value to no earlier value of the row', () => {
    const f = open([text('dose')]);
    f.src('aspirin');
    f.type('dose', '81');
    f.src('warfarin');
    const values = f.store.toValueMap();
    importQRAnswers({ resourceType: 'QuestionnaireResponse', item: [{ linkId: 'q', answer: [{ valueString: 'warfarin', item: [strings('dose', '5 mg')] }] }] }, values, f.tree);
    f.store.merge(values);
    f.src();
    f.src('aspirin');
    expect(f.rows('dose')).toEqual([['aspirin', undefined]]);
    f.src('warfarin');
    expect(f.rows('dose')).toEqual([['warfarin', '5 mg']]);
  });
  it('joins what was typed meanwhile with what comes back, also when the value comes letter by letter', () => {
    const f = open([text('dose'), text('note')]);
    f.src('aspirin');
    f.type('dose', '81 mg');
    f.src();
    f.type('note', 'new');
    for (const v of write('aspirin')) f.src(v);
    expect(f.maps()).toEqual([{ dose: ['81 mg'], note: ['new'] }]);
  });
  it('remembers it all over an undo', () => {
    const f = doses();
    for (const v of [...erase('aspirin')]) f.src(v, 'ibuprofen');
    const values = f.store.toValueMap();
    f.store.clear();
    f.store.merge(_unchanged(values, new Map(), new Map([['g', '["group"']])));
    f.src('', 'ibuprofen');
    f.src('aspirin', 'ibuprofen');
    expect(f.rows('dose')).toEqual([['aspirin', '81 mg'], ['ibuprofen', '400 mg']]);
  });
});

describe('what was done last while the value was gone wins', () => {
  const note = text('note', { initial: [{ valueString: 'no' }] });
  it.each([['the default', ['no'], 'no'], ['nothing', ['x', ''], '']])('%s', (_name, typed, last) => {
    const f = open([note]);
    f.src('A');
    f.type('note', 'yes');
    f.src();
    for (const v of typed) f.type('note', v);
    f.src('A');
    expect(f.rows('note')).toEqual([['A', last]]);
  });
  it('but not a default the form itself put there', () => {
    const written = [];
    const bus = { dispatch: (name, detail) => { if (name === AppEvents.ANSWER_SET) written.push(detail); } };
    const questDoc = { tree: [], meta: {}, variables: [], contained: [], translations: {} };
    importFHIR({ resourceType: 'Questionnaire', status: 'draft', item: [text('q', { repeats: true, ...calculated(COPY), item: [note] })] }, { questDoc, bus });
    expect(written).toEqual([{ id: 'note', value: 'no', path: [{ id: KEY, idx: 0 }], byForm: true }]);
    const f = open([note]);
    f.src('A');
    f.type('note', 'yes');
    f.src();
    f.store.set('note', 'no', [{ id: KEY, idx: 0 }], { byForm: true });
    f.src('A');
    expect(f.rows('note')).toEqual([['A', 'yes']]);
  });
});

describe('a sub-answer typed later', () => {
  it('is not replaced by an older one that waited for a shorter value', () => {
    const f = open([text('dose')]);
    f.src();
    f.type('dose', '10 mg');
    f.src('aspirin');
    f.src('aspirin', 'aspirin 500');
    f.type('dose', '500 mg', 1);
    f.src('aspirin');
    f.src('aspirin 500');
    expect(f.rows('dose')).toEqual([['aspirin 500', '500 mg']]);
    f.src('aspirin', 'aspirin 500');
    expect(f.rows('dose')).toEqual([['aspirin', '10 mg'], ['aspirin 500', '500 mg']]);
  });
  it('is not mixed with one that belongs to a value which stayed while others changed', () => {
    const f = open([text('dose')]);
    f.src('aspirin 500');
    f.type('dose', '500 mg');
    f.src();
    f.type('dose', '10 mg');
    f.src('aspirin');
    f.src('aspirin', 'warfarin');
    f.src('aspirin 500', 'warfarin');
    expect(f.rows('dose')).toEqual([['aspirin 500', '500 mg'], ['warfarin', undefined]]);
    f.src('aspirin', 'warfarin');
    expect(f.rows('dose')).toEqual([['aspirin', '10 mg'], ['warfarin', undefined]]);
  });
  it('for a value that is part of a longer one does not replace that of the longer one', () => {
    const f = open([text('dose')]);
    f.src('B12');
    f.type('dose', 'x');
    f.src();
    f.src('B1');
    f.type('dose', 'y');
    f.src('B12');
    expect(f.rows('dose')).toEqual([['B12', 'x']]);
    f.src('B1', 'B12');
    expect(f.rows('dose')).toEqual([['B1', 'y'], ['B12', 'x']]);
  });
  it('in the empty row belongs to the value that comes next, not to the one before', () => {
    const f = open([text('dose')]);
    f.src('alpha');
    f.type('dose', 'd1');
    f.src('beta');
    f.src();
    f.type('dose', 'd2');
    f.src('beta');
    expect(f.rows('dose')).toEqual([['beta', 'd2']]);
    f.src();
    f.src('alpha', 'beta');
    expect(f.rows('dose')).toEqual([['alpha', 'd1'], ['beta', 'd2']]);
  });
});

describe('two values that were shown with the same sub-answers', () => {
  const GROUP = [{ id: 'g', idx: 0 }];
  const both = () => {
    const f = open([text('dose'), text('note'), { linkId: 'g', type: 'group', repeats: true, item: [text('x')] }]);
    f.src('alpha');
    f.type('dose', 'd1');
    f.type('note', 'n1');
    f.type('x', 'x1', 0, GROUP);
    f.src('beta');
    f.src();
    f.type('dose', 'd2');
    f.src('beta');
    return f;
  };
  it.each([['alpha', 0], ['beta', 1]])('are edited apart: %s', (_name, row) => {
    const f = both();
    f.src('alpha', 'beta');
    f.type('note', '', row);
    f.type('x', 'changed', row, GROUP);
    const [mine, other] = [f.maps()[row], f.maps()[1 - row]];
    expect([mine.note, mine.g[0].x]).toEqual([[''], ['changed']]);
    expect([other.note, other.g[0].x]).toEqual([['n1'], ['x1']]);
  });
  it('also while the first one is only remembered', () => {
    const f = both();
    f.type('note', 'n2');
    f.src();
    f.src('alpha');
    expect([f.rows('dose'), f.rows('note')]).toEqual([[['alpha', 'd1']], [['alpha', 'n1']]]);
  });
});

describe('repeats typed while the value was gone', () => {
  it('are added to the remembered answers', () => {
    const f = open([text('n', { repeats: true })]);
    f.src('A');
    f.type('n', 'n1');
    f.type('n$$1', 'n2');
    f.src();
    f.type('n', 'n3');
    f.type('n$$1', 'n2');
    f.src('A');
    expect(f.maps()).toEqual([{ n: ['n3', 'n2', 'n1'] }]);
  });
  it('are one entry with a remembered one that says the same', () => {
    const f = open([{ linkId: 'g', type: 'group', repeats: true, item: [text('x'), text('y')] }]);
    const at = (idx) => [{ id: 'g', idx }];
    f.src('A');
    f.type('x', 'rash', 0, at(0));
    f.type('y', 'arm', 0, at(0));
    f.type('x', 'cough', 0, at(1));
    f.src();
    f.type('x', 'rash', 0, at(0));
    f.type('x', 'fever', 0, at(1));
    f.src('A');
    expect(f.maps()).toEqual([{ g: [{ x: ['rash'], y: ['arm'] }, { x: ['fever'] }, { x: ['cough'] }] }]);
  });
});

it('the first row taken out leaves what it remembered for other values', () => {
  const f = open([text('dose')]);
  f.src('aspirin', 'ibuprofen');
  f.type('dose', '81 mg');
  f.type('dose', '400 mg', 1);
  f.src('aspirin');
  f.store.removeInstance(KEY, 0);
  f.store.set('q', undefined);
  f.src('aspirin', 'ibuprofen');
  expect(f.rows('dose')).toEqual([['aspirin', undefined], ['ibuprofen', '400 mg']]);
});

describe('a pre-fill with an answer that cannot be read', () => {
  const form = [{ linkId: 'q', type: 'choice', text: 'Drug', repeats: true, answerOption: ['a', 'b', 'B', 'C'].map((code) => ({ valueCoding: { code } })), item: [text('dose')] }];
  const unread = (...item) => ({ valueCoding: { display: 'Aspirin (no code)' }, item });
  const fill = (values, ...answer) => {
    const { loaded, replaced, leftOut } = importQRAnswers({ resourceType: 'QuestionnaireResponse', item: [{ linkId: 'q', answer }] }, values, toTree(form));
    return { q: values.q, doses: values[KEY]?.map((m) => m.dose?.[0]), loaded, replaced, leftOut };
  };
  const dose = strings('dose', '81 mg');

  it('names the question when its row has a value already', () => {
    expect(fill({ q: ['a'] }, unread(dose))).toMatchObject({ q: ['a'], loaded: 0, replaced: [], leftOut: ['Drug'] });
    expect(fill({ q: ['a', 'b'] }, unread(dose), { valueCoding: { code: 'b' } })).toMatchObject({ q: ['a', 'b'], doses: [undefined, undefined], leftOut: ['Drug'] });
    expect(fill({ q: ['a'] }, unread())).toMatchObject({ q: ['a'], loaded: 0, leftOut: [] });
  });
  it('leaves a sub-answer typed before its value with the row it stands in', () => {
    const value = (code, ...item) => ({ valueCoding: { code }, item });
    const typed = () => ({ [KEY]: [{ dose: ['10 mg'] }] });
    const sent = strings('dose', 'sent');
    expect(fill(typed(), value('a'), unread())).toMatchObject({ q: ['a'], doses: ['10 mg'], leftOut: [] });
    expect(fill(typed(), value('a'), unread(), value('b'))).toMatchObject({ q: ['a', 'b'], doses: ['10 mg', undefined] });
    expect(fill(typed(), value('a'), unread(sent))).toMatchObject({ q: ['a'], doses: ['10 mg'], replaced: [], leftOut: ['Drug'] });
    expect(fill(typed(), value('a'), { item: [sent] })).toMatchObject({ q: ['a', undefined], doses: ['10 mg', 'sent'], replaced: [], leftOut: [] });
  });
  it('leaves the sub-answer of an equal value in its own row, or names the question', () => {
    const only = { item: [strings('dose', 'sent')] };
    expect(fill({ q: ['a', 'a'], [KEY]: [{ dose: ['X'] }, {}] }, { valueCoding: { code: 'b' } }, only, unread())).toMatchObject({ q: ['b', 'a'], doses: [undefined, 'sent'], replaced: ['Drug'] });
    expect(fill({ q: ['a', 'a', 'b'], [KEY]: [{}, { dose: ['X'] }, {}] }, only, { valueCoding: { code: 'C' } })).toMatchObject({ q: ['a', 'C'], doses: ['sent', undefined], replaced: ['Drug'] });
  });
  describe.each([['initialExpression'], ['calculatedExpression']])('after another pre-fill, with a remembered sub-answer: %s', (kind) => {
    const tree = toTree([{ ...form[0], extension: [{ ...calculated("'a'").extension[0], url: calculated("'a'").extension[0].url.replace('calculatedExpression', kind) }] }]);
    const again = (...answers) => {
      const store = new AnswerStore({ on() {} });
      store.set('q', 'a');
      store.set('q$$n', 1);
      store.set('dose', 'T', [{ id: KEY, idx: 1 }]);
      let result;
      for (const answer of [[{ valueCoding: { code: 'a' } }], ...answers]) {
        const values = store.toValueMap();
        result = importQRAnswers({ resourceType: 'QuestionnaireResponse', item: [{ linkId: 'q', answer }] }, values, tree);
        store.merge(values);
      }
      return { q: store.data.q, doses: store.data[KEY].map((m) => m.dose?.[0]), leftOut: result.leftOut };
    };
    it.each([['with a sub-answer', [strings('dose', 'S')], ['Drug']], ['without one', [], []]])('an answer that cannot be read, %s, does not take its place', (_name, item, leftOut) => {
      expect(again([{ valueCoding: { code: 'a' } }, unread(...item)])).toEqual({ q: ['a', undefined], doses: [undefined, 'T'], leftOut });
    });
  });
  it('one sent into the row of a typed one takes no other value either', () => {
    const tree = toTree([{ ...form[0], ...calculated("'a'") }]);
    const values = { q: [undefined, 'a'], [KEY]: [{ dose: ['X'] }, { dose: ['T'] }] };
    const send = (...answer) => importQRAnswers({ resourceType: 'QuestionnaireResponse', item: [{ linkId: 'q', answer }] }, values, tree);
    send({ item: [strings('dose', 'S')] }, { valueCoding: { code: 'b' } });
    send({ valueCoding: { code: 'a' } });
    expect([values.q, values[KEY].map((m) => m.dose?.[0])]).toEqual([['a'], ['T']]);
  });
  describe.each([
    ['question', { linkId: 'rep', type: 'string' }, (...dose) => ({ linkId: 'rep', answer: [{ valueString: 'z', item: dose }] }), { rep: ['z'], [subKey('rep')]: [{ dose: ['T'] }] }, (m) => m[subKey('rep')]?.[0]?.dose?.[0]],
    ['group', { linkId: 'rep', type: 'group' }, (...dose) => ({ linkId: 'rep', item: [strings('x', 'z'), ...dose] }), { rep: [{ x: ['z'], dose: ['T'] }] }, (m) => m.rep?.[0]?.dose?.[0]],
  ])('one typed in a repeating %s under a row without a value, when the response names only that', (kind, rep, sent, typed, doseOf) => {
    const start = () => {
      const tree = toTree([{ ...form[0], ...calculated("'a'"), item: [{ ...rep, repeats: true, item: kind === 'group' ? [text('x'), text('dose')] : [text('dose')] }] }]);
      const values = { q: ['a', undefined], [KEY]: [{}, structuredClone(typed)] };
      const send = (...answer) => {
        const { leftOut } = importQRAnswers({ resourceType: 'QuestionnaireResponse', item: [{ linkId: 'q', answer }] }, values, tree);
        return { doses: values[KEY].map(doseOf), leftOut };
      };
      send({ valueCoding: { code: 'a' } }, { item: [sent()] });
      return send;
    };
    it('is not replaced by one sent for a value that cannot be read', () => {
      expect(start()({ valueCoding: { code: 'a' } }, unread(sent(strings('dose', 'S'))))).toEqual({ doses: [undefined, 'T'], leftOut: ['Drug'] });
    });
    it('comes back for the value of its row', () => {
      const send = start();
      send({ valueCoding: { code: 'a' } });
      expect(send({ valueCoding: { code: 'a' } }, { valueCoding: { code: 'b' } }).doses).toEqual([undefined, 'T']);
    });
  });
  describe('the value of a repeating sub-question typed under a row without a value, when the response names only what is under it', () => {
    const start = () => {
      const tree = toTree([{ ...form[0], ...calculated("'a'"), item: [text('rep', { repeats: true, item: [text('dose')] })] }]);
      const values = { q: ['a', undefined], [KEY]: [{}, { rep: ['T'] }] };
      const send = (...answer) => {
        const { leftOut } = importQRAnswers({ resourceType: 'QuestionnaireResponse', item: [{ linkId: 'q', answer: [{ valueCoding: { code: 'a' } }, ...answer] }] }, values, tree);
        return { reps: values[KEY].map((m) => m.rep?.[0]), leftOut };
      };
      send({ item: [{ linkId: 'rep', answer: [{ item: [strings('dose', 'S')] }] }] });
      return send;
    };
    it('is not replaced by one sent for a value that cannot be read', () => {
      expect(start()(unread(strings('rep', 'y')))).toEqual({ reps: [undefined, 'T'], leftOut: ['Drug'] });
    });
    it('comes back for the value of its row', () => {
      const send = start();
      send();
      expect(send({ valueCoding: { code: 'b' } }).reps).toEqual([undefined, 'T']);
    });
  });
  it('one sent without a value is not laid over that of the value that comes next', () => {
    const tree = toTree([{ ...form[0], ...calculated("'a'") }]);
    const store = new AnswerStore({ on() {} });
    store.set('q', 'a');
    store.set('dose', 'T', [{ id: KEY, idx: 0 }]);
    const send = (...answer) => {
      const values = store.toValueMap();
      importQRAnswers({ resourceType: 'QuestionnaireResponse', item: [{ linkId: 'q', answer }] }, values, tree);
      store.merge(values);
      return [store.data.q, store.data[KEY].map((m) => m.dose?.[0])];
    };
    send({ valueCoding: { code: 'b' } });
    for (const sent of ['S', 'S2']) expect(send({ valueCoding: { code: 'C' } }, { item: [strings('dose', sent)] })).toEqual([['C', undefined], [undefined, sent]]);
    expect(send({ valueCoding: { code: 'C' } }, { valueCoding: { code: 'a' } })).toEqual([['C', 'a'], [undefined, 'T']]);
  });
  it('replaces a sub-answer sent before for a value that could not be read', () => {
    const values = { q: ['a'] };
    const a = { valueCoding: { code: 'a' } };
    fill(values, a, unread(strings('dose', 'S1')));
    expect(fill(values, a, unread(strings('dose', 'S2')))).toMatchObject({ doses: [undefined, 'S2'], leftOut: [] });
  });
  it('leaves equal rows the response says nothing about as they are', () => {
    expect(fill({ q: ['b', 'a', 'a'], [KEY]: [{}, { dose: ['X'] }, { dose: ['Y'] }] }, { item: [strings('dose', 'sent')] })).toMatchObject({ q: ['b', 'a', 'a'], doses: ['sent', 'X', 'Y'], replaced: [] });
  });
  it('names the question when one typed before its value finds no row', () => {
    expect(fill({ q: ['a'], [KEY]: [{}, { dose: ['10 mg'] }] }, unread(), { valueCoding: { code: 'a' } })).toMatchObject({ q: ['a'], replaced: ['Drug'] });
  });
  it('puts its sub-answers into an empty row', () => {
    expect(fill({}, unread(dose))).toMatchObject({ doses: ['81 mg'], loaded: 1, leftOut: [] });
    expect(fill({ q: [undefined, 'b'] }, unread(dose))).toMatchObject({ q: [undefined, 'b'], doses: ['81 mg', undefined], loaded: 1, leftOut: [] });
  });
  it('leaves what was typed in a row without a value, and names the question', () => {
    expect(fill({ q: [undefined, 'b'], [KEY]: [{ dose: ['X'] }, { dose: ['B'] }] }, unread(strings('dose', 'n0')), { valueCoding: { code: 'b' } })).toMatchObject({ q: [undefined, 'b'], doses: ['X', 'B'], leftOut: ['Drug'] });
  });
  it('does not lay its sub-answers over those that come back for a value', () => {
    const f = open([text('dose')]);
    f.src('a');
    f.type('dose', 'A');
    f.src();
    const values = f.store.toValueMap();
    importQRAnswers({ resourceType: 'QuestionnaireResponse', item: [{ linkId: 'q', answer: [unread(strings('dose', 'n'))] }] }, values, f.tree);
    f.store.merge(values);
    f.src('a');
    expect(f.rows('dose')).toEqual([['a', 'A']]);
    f.src('b');
    f.src('a', 'b');
    expect(f.maps().map((m) => m.dose?.[0])).not.toContain('n');
  });
  it('leaves the other rows in their places', () => {
    const only = (d) => ({ item: [strings('dose', d)] });
    expect(fill({ q: [undefined, 'B', 'C'] }, unread(strings('dose', 'n0')), only('for B'), only('for C'))).toMatchObject({ q: [undefined, 'B', 'C'], doses: ['n0', 'for B', 'for C'] });
    expect(fill({ q: [undefined, 'B', 'C'] }, unread(), only('for B'), only('for C'))).toMatchObject({ q: ['B', 'C'], doses: ['for B', 'for C'] });
  });
});
