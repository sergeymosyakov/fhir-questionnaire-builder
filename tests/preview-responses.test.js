// @vitest-environment jsdom
// The embedded form's answers: what a loaded response, repeats and switched-off questions do to them.
import { readFileSync } from 'node:fs';
import { describe, it, expect, beforeAll, afterEach, vi } from 'vitest';

let Renderer;
beforeAll(async () => {
  for (const lib of ['fhirpath.min.js', 'fhirpath.r4.min.js']) (0, eval)(readFileSync('lib/' + lib, 'utf8'));
  globalThis.CSS ||= { escape: (s) => String(s) };
  ({ QuestionnaireRenderer: Renderer } = await import('../js/renderer/index.js'));
});

const widgets = [];
afterEach(() => { widgets.splice(0).forEach((w) => w.destroy()); document.body.innerHTML = ''; });
const sleep = () => new Promise((r) => setTimeout(r, 150));
const SDC = 'http://hl7.org/fhir/uv/sdc/StructureDefinition/sdc-questionnaire-';
const expr = (name, expression) => ({ url: SDC + name, valueExpression: { language: 'text/fhirpath', expression } });
const Q = (item) => ({ resourceType: 'Questionnaire', status: 'draft', url: 'urn:q', item });
const QR = (item) => ({ resourceType: 'QuestionnaireResponse', status: 'completed', item });
const str = (linkId, v) => ({ linkId, answer: [{ valueString: v }] });

async function mount(questionnaire, extra = {}) {
  const el = document.body.appendChild(document.createElement('div'));
  const widget = new Renderer(el, { questionnaire, ...extra });
  widgets.push(widget);
  await vi.waitFor(() => expect(widget._renderer._initialised).toBe(true), { timeout: 30_000, interval: 20 });
  await sleep(); // the render after the initial values
  return { widget, el };
}
const answers = (items, out = {}) => {
  for (const i of items || []) {
    if (i.answer) out[i.linkId] = (out[i.linkId] || []).concat(i.answer.map((a) => Object.entries(a).find(([k]) => k.startsWith('value'))?.[1]));
    answers(i.item, out);
    (i.answer || []).forEach((a) => answers(a.item, out));
  }
  return out;
};
const click = async (el) => { el.click(); await sleep(); };

describe('loaded answers', () => {
  it('replace the earlier response instead of adding to it', async () => {
    const { widget } = await mount(Q([{ linkId: 'a', type: 'string' }, { linkId: 'b', type: 'string' }]));
    widget.setResponse(QR([str('a', '1'), str('b', '2')]));
    widget.setResponse(QR([str('a', '3')]));
    expect(answers(widget.getResponse().item)).toEqual({ a: ['3'] });
  });

  it('are kept when the input is not a response, and an error says so', async () => {
    const { widget } = await mount(Q([{ linkId: 'a', type: 'string' }]));
    widget.setResponse(QR([str('a', '1')]));
    const errors = [];
    widget.on('error', (m) => errors.push(m));
    widget.setResponse({ resourceType: 'Bundle' });
    expect(answers(widget.getResponse().item)).toEqual({ a: ['1'] });
    expect(errors).toHaveLength(1);
  });

  it('are not overwritten by an initial expression when the form is built again', async () => {
    const q = Q([{ linkId: 'n', type: 'string', extension: [expr('initialExpression', "'from-expression'")] }, { linkId: 'm', type: 'string', extension: [expr('initialExpression', '{}')] }]);
    const { widget } = await mount(q, { response: QR([str('n', 'typed'), str('m', 'also')]) });
    const { AppEvents } = await import('../js/events.js');
    widget._session.bus.dispatch(AppEvents.REINIT_FORM, { silent: true });
    await sleep();
    expect(answers(widget.getResponse().item)).toEqual({ n: ['typed'], m: ['also'] });
  });

  it('an initial expression still fills an unanswered question', async () => {
    const { widget } = await mount(Q([{ linkId: 'n', type: 'string', extension: [expr('initialExpression', "'from-expression'")] }]));
    expect(answers(widget.getResponse().item)).toEqual({ n: ['from-expression'] });
  });
});

describe('switched-off questions', () => {
  const q = Q([
    { linkId: 'on', type: 'boolean' },
    { linkId: 'v', type: 'integer', enableWhen: [{ question: 'on', operator: '=', answerBoolean: true }] },
    { linkId: 'dep', type: 'string', enableWhen: [{ question: 'v', operator: 'exists', answerBoolean: true }] },
    { linkId: 'sum', type: 'integer', readOnly: true, extension: [expr('calculatedExpression', "iif(%resource.item.where(linkId='v').answer.exists(), %resource.item.where(linkId='v').answer.value, 0)")] },
  ]);

  it('leave their answers out of the response and out of the logic', async () => {
    const { widget } = await mount(q);
    widget.setResponse(QR([{ linkId: 'on', answer: [{ valueBoolean: false }] }, { linkId: 'v', answer: [{ valueInteger: 40 }] }, str('dep', 'x')]));
    await sleep();
    const response = widget.getResponse();
    expect(response.item.map((i) => i.linkId)).toEqual(['on', 'sum']);
    expect(answers(response.item).sum).toEqual([0]);
  });

  it('give them back when the condition holds again', async () => {
    const { widget } = await mount(q);
    widget.setResponse(QR([{ linkId: 'on', answer: [{ valueBoolean: true }] }, { linkId: 'v', answer: [{ valueInteger: 40 }] }, str('dep', 'x')]));
    await sleep();
    expect(answers(widget.getResponse().item)).toEqual({ on: [true], v: [40], dep: ['x'], sum: [40] });
  });
});

describe('repeats', () => {
  it('a condition inside a repeating group follows an answer outside it', async () => {
    const q = Q([{ linkId: 't', type: 'boolean' }, { linkId: 'g', type: 'group', repeats: true, item: [{ linkId: 'o', type: 'string' }, { linkId: 'c', type: 'string', enableWhen: [{ question: 't', operator: '=', answerBoolean: true }] }] }]);
    const { widget, el } = await mount(q);
    widget.setResponse(QR([{ linkId: 'g', item: [str('o', 'x')] }])); // the entry holds something of its own
    await sleep();
    const field = () => el.querySelector('[data-preview-id="c"] textarea, [data-preview-id="c"] input');
    expect(field() === null || field().disabled).toBe(true);
    await click(el.querySelector('[data-preview-id="t"] .bool-seg__btn'));
    await vi.waitFor(() => expect(field()?.disabled).toBe(false), { timeout: 30_000, interval: 20 });
  });

  it('radio buttons of different entries are separate groups', async () => {
    const q = Q([{ linkId: 'g', type: 'group', repeats: true, item: [{ linkId: 'r', type: 'choice', answerOption: [{ valueString: 'a' }, { valueString: 'b' }], extension: [{ url: 'http://hl7.org/fhir/StructureDefinition/questionnaire-itemControl', valueCodeableConcept: { coding: [{ code: 'radio-button' }] } }] }] }]);
    const { widget, el } = await mount(q);
    widget.setResponse(QR([{ linkId: 'g', item: [{ linkId: 'r' }] }, { linkId: 'g', item: [{ linkId: 'r' }] }]));
    await sleep();
    const names = new Set([...el.querySelectorAll('input[type="radio"]')].map((r) => r.name));
    expect(names.size).toBe(2);
  });

  it('a checkbox list with sub-questions answers with one code each', async () => {
    const q = Q([{ linkId: 'c', type: 'choice', repeats: true, answerOption: [{ valueCoding: { code: 'a' } }, { valueCoding: { code: 'b' } }], extension: [{ url: 'http://hl7.org/fhir/StructureDefinition/questionnaire-itemControl', valueCodeableConcept: { coding: [{ code: 'check-box' }] } }], item: [{ linkId: 'd', type: 'string' }] }]);
    const { widget } = await mount(q);
    widget.setResponse(QR([{ linkId: 'c', answer: [{ valueCoding: { code: 'a' }, item: [str('d', 'x')] }, { valueCoding: { code: 'b' } }] }]));
    await sleep();
    expect(answers(widget.getResponse().item)).toEqual({ c: [{ code: 'a' }, { code: 'b' }], d: ['x'] });
  });
});

describe('switched-off questions behind repeats, calculations and variables', () => {
  const type = async (el, id, value) => {
    const field = el.querySelector(`[data-preview-id="${id}"] input, [data-preview-id="${id}"] textarea`);
    field.value = value;
    field.dispatchEvent(new Event('input', { bubbles: true }));
    field.dispatchEvent(new Event('change', { bubbles: true }));
    await sleep();
  };

  it('a condition expression inside a repeat is read per entry', async () => {
    const q = Q([{ linkId: 'g', type: 'group', repeats: true, item: [{ linkId: 't', type: 'boolean' },
      { linkId: 'd', type: 'string', extension: [expr('enableWhenExpression', "%resource.repeat(item).where(linkId='t').answer.value = true")] }] }]);
    const { widget } = await mount(q);
    widget.setResponse(QR([{ linkId: 'g', item: [{ linkId: 't', answer: [{ valueBoolean: false }] }, str('d', 'no')] },
      { linkId: 'g', item: [{ linkId: 't', answer: [{ valueBoolean: true }] }, str('d', 'MINE')] }]));
    await sleep();
    expect(answers(widget.getResponse().item).d).toEqual(['MINE']);
  });

  it('a calculated value that switches a question off also drops its answer from other calculations', async () => {
    const calc = (linkId, expression) => ({ linkId, type: 'integer', readOnly: true, extension: [expr('calculatedExpression', expression)] });
    const q = Q([{ linkId: 'a', type: 'integer' }, calc('c', "%resource.item.where(linkId='a').answer.value * 2"),
      { linkId: 'v', type: 'integer', enableWhen: [{ question: 'c', operator: '>', answerInteger: 10 }] },
      calc('s', "iif(%resource.item.where(linkId='v').answer.exists(), %resource.item.where(linkId='v').answer.value, 0)")]);
    const { widget, el } = await mount(q);
    await type(el, 'a', '10');
    await type(el, 'v', '40');
    expect(answers(widget.getResponse().item).s).toEqual([40]);
    await type(el, 'a', '3');
    expect(answers(widget.getResponse().item)).toEqual({ a: [3], c: [6], s: [0] });
  });

  it('a chain of conditions is switched off as a whole, for variables too', async () => {
    const answered = (id) => expr('enableWhenExpression', `%resource.item.where(linkId='${id}').answer.exists()`);
    const variable = { url: 'http://hl7.org/fhir/StructureDefinition/variable', valueExpression: { name: 'x', language: 'text/fhirpath', expression: "%resource.item.where(linkId='v').answer.value" } };
    const q = { ...Q([{ linkId: 'on', type: 'boolean' }, { linkId: 'v', type: 'string', enableWhen: [{ question: 'on', operator: '=', answerBoolean: true }] },
      { linkId: 'w', type: 'string', extension: [answered('v')] }, { linkId: 'e', type: 'string', extension: [answered('w')] },
      { linkId: 's', type: 'string', readOnly: true, extension: [expr('calculatedExpression', "iif(%x.exists(), %x, 'none')")] }]), extension: [variable] };
    const { widget } = await mount(q);
    widget.setResponse(QR([{ linkId: 'on', answer: [{ valueBoolean: false }] }, str('v', '1'), str('w', '2'), str('e', '3')]));
    await sleep();
    expect(answers(widget.getResponse().item)).toEqual({ on: [false], s: ['none'] });
  });

  it('a parent whose only sub-question is switched off has no empty answer', async () => {
    const q = Q([{ linkId: 'on', type: 'boolean' }, { linkId: 'p', type: 'string', item: [{ linkId: 'c', type: 'string', enableWhen: [{ question: 'on', operator: '=', answerBoolean: true }] }] }]);
    const { widget } = await mount(q);
    widget.setResponse(QR([{ linkId: 'on', answer: [{ valueBoolean: false }] }, { linkId: 'p', answer: [{ item: [str('c', 'x')] }] }]));
    await sleep();
    expect(widget.getResponse().item.find((i) => i.linkId === 'p')).toEqual({ linkId: 'p' });
  });

  it('a chain longer than twenty links is switched off to its end', async () => {
    const items = [{ linkId: 'gate', type: 'boolean' }, ...Array.from({ length: 26 }, (_, i) => ({ linkId: `q${i}`, type: 'string',
      ...(i === 0 ? { enableWhen: [{ question: 'gate', operator: '=', answerBoolean: true }] }
        : { extension: [expr('enableWhenExpression', `%resource.item.where(linkId='q${i - 1}').answer.exists()`)] }) }))];
    const { widget } = await mount(Q(items));
    widget.setResponse(QR([{ linkId: 'gate', answer: [{ valueBoolean: false }] }, ...items.slice(1).map((i) => str(i.linkId, 'a'))]));
    await sleep();
    expect(widget.getResponse().item.map((i) => i.linkId)).toEqual(['gate']);
  });

  it('the response-changed event carries the response after the calculations', async () => {
    const q = Q([{ linkId: 'a', type: 'integer' }, { linkId: 'c', type: 'integer', readOnly: true, extension: [expr('calculatedExpression', "%resource.item.where(linkId='a').answer.value * 2")] },
      { linkId: 'v', type: 'integer', enableWhen: [{ question: 'c', operator: '>', answerInteger: 10 }] }]);
    const { widget } = await mount(q);
    const events = [];
    widget.on('response-changed', (qr) => events.push(answers(qr.item)));
    widget.setResponse(QR([{ linkId: 'a', answer: [{ valueInteger: 10 }] }, { linkId: 'v', answer: [{ valueInteger: 40 }] }]));
    expect(events.at(-1)).toEqual({ a: [10], c: [20], v: [40] });
  });

  it('keeps the focus in an entry that a condition outside rebuilds', async () => {
    const q = Q([{ linkId: 'a', type: 'string' }, { linkId: 'g', type: 'group', repeats: true, item: [{ linkId: 'o', type: 'string' }, { linkId: 'c', type: 'string', enableWhen: [{ question: 'a', operator: 'exists', answerBoolean: true }] }] }]);
    const { widget, el } = await mount(q);
    widget.setResponse(QR([{ linkId: 'g', item: [str('o', '1')] }, { linkId: 'g', item: [str('o', '2')] }]));
    await sleep();
    const second = () => el.querySelectorAll('[data-preview-id="o"] textarea, [data-preview-id="o"] input')[1];
    const a = el.querySelector('[data-preview-id="a"] textarea, [data-preview-id="a"] input');
    a.value = 'x';
    a.dispatchEvent(new Event('input', { bubbles: true }));
    a.dispatchEvent(new Event('change', { bubbles: true }));
    second().focus();
    await sleep();
    expect(document.activeElement).toBe(second());
  });

  it('a calculation inside a repeat that switches a question on is read by the next one', async () => {
    const calc = (linkId, expression) => ({ linkId, type: 'integer', readOnly: true, extension: [expr('calculatedExpression', expression)] });
    const q = Q([{ linkId: 'g', type: 'group', repeats: true, item: [{ linkId: 'a', type: 'integer' }, calc('c', "%resource.repeat(item).where(linkId='a').answer.value * 2"),
      { linkId: 'v', type: 'integer', enableWhen: [{ question: 'c', operator: '>', answerInteger: 10 }] },
      calc('s', "iif(%resource.repeat(item).where(linkId='v').answer.exists(), %resource.repeat(item).where(linkId='v').answer.value, 0)")] }]);
    const { widget } = await mount(q);
    widget.setResponse(QR([{ linkId: 'g', item: [{ linkId: 'a', answer: [{ valueInteger: 10 }] }, { linkId: 'v', answer: [{ valueInteger: 40 }] }] }]));
    await sleep();
    expect(answers(widget.getResponse().item)).toEqual({ a: [10], c: [20], v: [40], s: [40] });
  });

  it('a response given at creation waits for the initial values before options are judged', async () => {
    const toggle = { url: SDC + 'answerOptionsToggleExpression', extension: [{ url: 'option', valueString: 'A' }, { url: 'expression', valueExpression: { language: 'text/fhirpath', expression: "%resource.item.where(linkId='h').answer.value = 'n'" } }] };
    const q = Q([{ linkId: 'h', type: 'string', extension: [{ url: 'http://hl7.org/fhir/StructureDefinition/questionnaire-hidden', valueBoolean: true }, expr('initialExpression', "'n'")] },
      { linkId: 'town', type: 'choice', answerOption: [{ valueString: 'A' }, { valueString: 'B' }], extension: [toggle] }]);
    const { widget } = await mount(q, { response: QR([str('town', 'A')]) });
    expect(answers(widget.getResponse().item)).toEqual({ h: ['n'], town: ['A'] });
  });

  it('two conditions that contradict each other give the same result whatever else there is', async () => {
    const empty = (other) => ({ enableWhen: [{ question: other, operator: 'exists', answerBoolean: false }] });
    const results = [];
    for (const extra of [[], [{ linkId: 'z', type: 'string', enableWhen: [{ question: 'x', operator: '=', answerString: 'no' }] }]]) {
      const { widget } = await mount(Q([{ linkId: 'x', type: 'string', ...empty('y') }, { linkId: 'y', type: 'string', ...empty('x') }, ...extra]));
      widget.setResponse(QR([str('x', '1'), str('y', '2')]));
      await sleep();
      results.push(answers(widget.getResponse().item));
    }
    expect(results[1]).toEqual(results[0]);
    expect(Object.keys(results[0]).length).toBeGreaterThan(0);
  });

  it('a long chain of conditions is read at once', async () => {
    const items = Array.from({ length: 40 }, (_, i) => ({ linkId: `q${i}`, type: 'integer',
      ...(i > 1 ? { enableBehavior: 'all', enableWhen: [{ question: `q${i - 1}`, operator: '>', answerInteger: 0 }, { question: `q${i - 2}`, operator: '>', answerInteger: 0 }] } : {}) }));
    const { widget } = await mount(Q(items));
    widget.setResponse(QR(items.map((i) => ({ linkId: i.linkId, answer: [{ valueInteger: 1 }] }))));
    expect(widget.getResponse().item).toHaveLength(40);
  }, 5000);

  it('a response the widget is created with that cannot be read is reported', async () => {
    const el = document.body.appendChild(document.createElement('div'));
    const widget = new Renderer(el, { questionnaire: Q([{ linkId: 'a', type: 'string' }]), response: { resourceType: 'Bundle' } });
    widgets.push(widget);
    const errors = [];
    widget.on('error', (m) => errors.push(m));
    await sleep();
    expect(errors).toHaveLength(1);
  });
});

describe('a repeating question with sub-items', () => {
  const med = (extra = []) => ({ linkId: 'med', type: 'string', repeats: true, item: [{ linkId: 'dose', type: 'string' }, ...extra] });
  const two = QR([{ linkId: 'med', answer: [{ valueString: 'aspirin', item: [str('dose', '1')] }, { valueString: 'ibuprofen', item: [str('dose', '2')] }] }]);
  const rows = (widget) => widget.getResponse().item.find((i) => i.linkId === 'med')?.answer?.map((a) => [a.valueString, answers(a.item).dose?.[0]]);
  const all = (el, id) => [...el.querySelectorAll(`[data-preview-id="${id}"] textarea, [data-preview-id="${id}"] input`)];
  const meds = (el) => [...el.querySelectorAll('[data-preview-id="med"] .repeat-row textarea, [data-preview-id="med"] .repeat-row input')];
  const type = async (field, value) => {
    field.value = value;
    field.dispatchEvent(new Event('input', { bubbles: true }));
    field.dispatchEvent(new Event('change', { bubbles: true }));
    await sleep();
  };

  it('keeps the sub-answers of each answer', async () => {
    const { widget, el } = await mount(Q([med()]));
    widget.setResponse(two);
    await sleep();
    expect(rows(widget)).toEqual([['aspirin', '1'], ['ibuprofen', '2']]);
    expect(all(el, 'dose').map((f) => f.value)).toEqual(['1', '2']);
  });

  it('shows one set of sub-items per answer while answers are added, typed and removed', async () => {
    const { widget, el } = await mount(Q([med()]));
    await type(meds(el)[0], 'aspirin');
    await type(all(el, 'dose')[0], '1');
    await click(el.querySelector('[data-testid="repeat-add-btn"]'));
    await type(meds(el)[1], 'ibuprofen');
    await type(all(el, 'dose')[1], '2');
    expect(all(el, 'dose')).toHaveLength(2);
    expect(rows(widget)).toEqual([['aspirin', '1'], ['ibuprofen', '2']]);
    await click(el.querySelector('[data-testid="repeat-remove-btn"]'));
    expect(rows(widget)).toEqual([['ibuprofen', '2']]);
    expect(all(el, 'dose').map((f) => f.value)).toEqual(['2']);
  });

  it('reads a condition on the answer it belongs to, and a calculation per answer', async () => {
    const q = Q([med([{ linkId: 'why', type: 'string', enableWhen: [{ question: 'med', operator: '=', answerString: 'other' }] },
      { linkId: 'len', type: 'integer', readOnly: true, extension: [expr('calculatedExpression', "%resource.repeat(item | answer.item).where(linkId='dose').answer.value.length()")] }])]);
    const { widget, el } = await mount(q);
    widget.setResponse(QR([{ linkId: 'med', answer: [{ valueString: 'aspirin', item: [str('dose', '1'), str('why', 'kept?')] }, { valueString: 'other', item: [str('dose', '222'), str('why', 'yes')] }] }]));
    await sleep();
    const answered = widget.getResponse().item[0].answer.map((a) => answers(a.item));
    expect(answered).toEqual([{ dose: ['1'], len: [1] }, { dose: ['222'], why: ['yes'], len: [3] }]);
    expect(el.querySelectorAll('[data-preview-id="why"] textarea, [data-preview-id="why"] input:not([disabled])')).toHaveLength(1);
  });

  it('keeps an answer that holds sub-answers only', async () => {
    const { widget } = await mount(Q([med()]));
    widget.setResponse(QR([{ linkId: 'med', answer: [{ item: [str('dose', '5')] }, { valueString: 'b' }] }]));
    await sleep();
    expect(rows(widget)).toEqual([[undefined, '5'], ['b', undefined]]);
  });

  it('drops the sub-answers with the rows that are trimmed or removed', async () => {
    const { widget } = await mount(Q([med()]));
    widget.setResponse(two);
    const store = widget._session.answerStore;
    store.set('med$$n', 0);
    store.set('med$$n', 1);
    expect(rows(widget)).toEqual([['aspirin', '1']]);
    store.remove('med');
    store.set('med', 'new');
    expect(rows(widget)).toEqual([['new', undefined]]);
  });

  it('works inside a repeating group', async () => {
    const q = Q([{ linkId: 'g', type: 'group', repeats: true, item: [med()] }]);
    const { widget } = await mount(q);
    const entry = (name, dose) => ({ linkId: 'g', item: [{ linkId: 'med', answer: [{ valueString: name, item: [str('dose', dose)] }, { valueString: name + '2', item: [str('dose', dose + '0')] }] }] });
    widget.setResponse(QR([entry('a', '1'), entry('b', '2')]));
    await sleep();
    expect(widget.getResponse().item).toEqual([entry('a', '1'), entry('b', '2')]);
  });

  const why = (question, value) => ({ linkId: 'why', type: 'string', enableWhen: [{ question, operator: '=', answerString: value }] });
  const medWith = (...item) => ({ ...med(), item });
  const add = (el) => click(el.querySelector('[data-testid="repeat-add-btn"]'));
  const enabled = (el, id) => all(el, id).filter((f) => !f.disabled);
  const response = (widget) => widget.getResponse().item;

  it('keeps every answer when no sub-item was touched', async () => {
    const { widget, el } = await mount(Q([med()]));
    await type(meds(el)[0], 'a');
    await add(el);
    await type(meds(el)[1], 'b');
    expect(rows(widget)).toEqual([['a', undefined], ['b', undefined]]);
    expect(JSON.stringify(response(widget))).not.toContain('"item":[]');
  });

  it('judges a condition on its own answer when the first row is empty', async () => {
    const { widget, el } = await mount(Q([medWith(why('med', 'other'))]));
    await add(el);
    await type(meds(el)[1], 'other');
    await type(enabled(el, 'why')[0], 'because');
    expect(response(widget)[0].answer).toEqual([{ valueString: 'other', item: [str('why', 'because')] }]);
  });

  it('reads a question of the enclosing repeating group', async () => {
    const q = Q([{ linkId: 'g', type: 'group', repeats: true, item: [{ linkId: 'flag', type: 'string' }, medWith(why('flag', 'y'))] }]);
    const { widget, el } = await mount(q);
    const entry = [{ linkId: 'g', item: [str('flag', 'y'), { linkId: 'med', answer: [{ valueString: 'a', item: [str('why', 'w')] }] }] }];
    widget.setResponse(QR(entry));
    await sleep();
    expect(response(widget)).toEqual(entry);
    expect(enabled(el, 'why')).toHaveLength(1);
  });

  it('fires a condition outside the question that asks about a sub-item', async () => {
    const follow = { linkId: 'follow', type: 'string', enableWhen: [{ question: 'dose', operator: 'exists', answerBoolean: true }] };
    const { widget, el } = await mount(Q([med(), follow]));
    widget.setResponse(QR([{ linkId: 'med', answer: [{ valueString: 'a', item: [str('dose', '1')] }] }, str('follow', 'keep')]));
    await sleep();
    expect(enabled(el, 'follow')).toHaveLength(1);
    expect(response(widget)[1]).toEqual(str('follow', 'keep'));
  });

  it('writes each calculation to its own answer when the first row is empty', async () => {
    const dbl = { linkId: 'dbl', type: 'integer', readOnly: true, extension: [expr('calculatedExpression', "%resource.repeat(item | answer.item).where(linkId='n').answer.value * 2")] };
    const { widget, el } = await mount(Q([medWith({ linkId: 'n', type: 'integer' }, dbl)]));
    await add(el);
    await type(meds(el)[1], 'b');
    await type(all(el, 'n')[1], '5');
    expect(answers(response(widget)).dbl).toEqual([10]);
  });

  it('fails the icon of a group over a missing required sub-answer', async () => {
    const q = Q([{ linkId: 'grp', type: 'group', item: [{ linkId: 'x', type: 'string', required: true }, medWith({ linkId: 'dose', type: 'string', required: true })] }]);
    const { widget, el } = await mount(q, { config: { validation: true } });
    widget.setResponse(QR([{ linkId: 'grp', item: [str('x', '1'), { linkId: 'med', answer: [{ valueString: 'a' }] }] }]));
    await sleep();
    const icon = () => el.querySelector('[data-preview-id="grp"] .icon-ok, [data-preview-id="grp"] .icon-fail').className;
    expect(icon()).toBe('icon-fail');
    await type(all(el, 'dose')[0], '1');
    expect(icon()).toBe('icon-ok');
  });

  const sum = { linkId: 'c', type: 'integer', readOnly: true, extension: [expr('calculatedExpression', "%resource.item.where(linkId='a').answer.value * 2")] };

  it('shows a calculated sub-item before the question has an answer', async () => {
    const { widget, el } = await mount(Q([{ linkId: 'a', type: 'integer' }, medWith(sum)]));
    await type(all(el, 'a')[0], '4');
    expect(answers(response(widget)).c).toEqual([8]);
    expect(el.querySelector('[data-preview-id="c"]').textContent).toContain('8');
  });

  it('updates the options and the constraint mark of a sub-item when an outside answer changes', async () => {
    const toggle = { url: SDC + 'answerOptionsToggleExpression', extension: [{ url: 'option', valueString: 'B' },
      { url: 'expression', valueExpression: { language: 'text/fhirpath', expression: "%resource.item.where(linkId='a').answer.value = 'y'" } }] };
    const rule = { url: 'http://hl7.org/fhir/StructureDefinition/questionnaire-constraint', extension: [{ url: 'key', valueId: 'k' }, { url: 'severity', valueCode: 'error' },
      { url: 'human', valueString: 'a first' }, { url: 'expression', valueString: "%resource.item.where(linkId='a').answer.exists()" }] };
    const pick = { linkId: 'pick', type: 'choice', answerOption: [{ valueString: 'A' }, { valueString: 'B' }], extension: [toggle, rule,
      { url: 'http://hl7.org/fhir/StructureDefinition/questionnaire-itemControl', valueCodeableConcept: { coding: [{ code: 'radio-button' }] } }] };
    const { el } = await mount(Q([{ linkId: 'a', type: 'string' }, medWith(pick)]), { config: { validation: true } });
    const offered = () => [...el.querySelectorAll('[data-preview-id="pick"] input[type="radio"]:not([disabled])')].length;
    const mark = () => el.querySelector('[data-preview-id="pick"] .icon-ok, [data-preview-id="pick"] .icon-fail').className;
    expect([offered(), mark()]).toEqual([1, 'icon-fail']);
    await type(all(el, 'a')[0], 'y');
    expect([offered(), mark()]).toEqual([2, 'icon-ok']);
  });

  it('updates the constraint mark alone when an outside answer changes', async () => {
    const rule = { url: 'http://hl7.org/fhir/StructureDefinition/questionnaire-constraint', extension: [{ url: 'key', valueId: 'k' }, { url: 'severity', valueCode: 'error' },
      { url: 'human', valueString: 'a first' }, { url: 'expression', valueString: "%resource.item.where(linkId='a').answer.exists()" }] };
    const { el } = await mount(Q([{ linkId: 'a', type: 'string' }, medWith({ linkId: 'd', type: 'string', extension: [rule] })]), { config: { validation: true } });
    const mark = () => el.querySelector('[data-preview-id="d"] .icon-ok, [data-preview-id="d"] .icon-fail').className;
    expect(mark()).toBe('icon-fail');
    await type(all(el, 'a')[0], 'y');
    expect(mark()).toBe('icon-ok');
  });

  it.each(['constraint', 'answerExpression'])('updates a field of a repeating group when an outside answer changes its %s', async (kind) => {
    const rule = { url: 'http://hl7.org/fhir/StructureDefinition/questionnaire-constraint', extension: [{ url: 'key', valueId: 'k' }, { url: 'severity', valueCode: 'error' },
      { url: 'human', valueString: 'a first' }, { url: 'expression', valueString: "%resource.item.where(linkId='a').answer.exists()" }] };
    const radio = { url: 'http://hl7.org/fhir/StructureDefinition/questionnaire-itemControl', valueCodeableConcept: { coding: [{ code: 'radio-button' }] } };
    const d = kind === 'constraint' ? { linkId: 'd', type: 'string', extension: [rule] }
      : { linkId: 'd', type: 'choice', extension: [expr('answerExpression', "'A' | %resource.item.where(linkId='a').answer.value"), radio] };
    const { el } = await mount(Q([{ linkId: 'a', type: 'string' }, { linkId: 'g', type: 'group', repeats: true, item: [d] }]), { config: { validation: true } });
    const shown = () => (kind === 'constraint' ? el.querySelector('[data-preview-id="d"] .icon-ok, [data-preview-id="d"] .icon-fail').className
      : el.querySelectorAll('[data-preview-id="d"] input[type="radio"]').length);
    const before = shown();
    await type(all(el, 'a')[0], 'y');
    expect([before, shown()]).toEqual(kind === 'constraint' ? ['icon-fail', 'icon-ok'] : [1, 2]);
  });

  it('updates the computed options of a sub-item when an outside answer changes', async () => {
    const pick = { linkId: 'pick', type: 'choice', extension: [expr('answerExpression', "'A' | %resource.item.where(linkId='a').answer.value"),
      { url: 'http://hl7.org/fhir/StructureDefinition/questionnaire-itemControl', valueCodeableConcept: { coding: [{ code: 'radio-button' }] } }] };
    pick.extension[0].url = 'http://hl7.org/fhir/uv/sdc/StructureDefinition/sdc-questionnaire-answerExpression';
    const { el } = await mount(Q([{ linkId: 'a', type: 'string' }, medWith(pick)]));
    const offered = () => el.querySelectorAll('[data-preview-id="pick"] input[type="radio"]').length;
    expect(offered()).toBe(1);
    await type(all(el, 'a')[0], 'y');
    expect(offered()).toBe(2);
  });

  it('explains a hidden question with the answer of a sub-item', async () => {
    const f = { linkId: 'f', type: 'string', enableBehavior: 'all', enableWhen: [{ question: 'dose', operator: '=', answerString: '1' }, { question: 'med', operator: '=', answerString: 'zz' }] };
    const { widget, el } = await mount(Q([med(), f]));
    widget.setResponse(QR([{ linkId: 'med', answer: [{ valueString: 'a', item: [str('dose', '1')] }] }]));
    await sleep();
    const tip = el.querySelector('.preview-condition-hint').dataset.tipBody;
    expect(tip).not.toContain('(no answer)');
  });

  it('leaves the row in place when an unrelated answer changes', async () => {
    const q = Q([{ linkId: 'x', type: 'string' }, { linkId: 'shown', type: 'string', enableWhen: [{ question: 'x', operator: '=', answerString: 'show' }] },
      { ...med(), initial: [{ valueString: 'a' }] }, { linkId: 'g', type: 'group', repeats: true, item: [{ ...med(), linkId: 'inner' }] }]);
    const { el } = await mount(q);
    await type(all(el, 'x')[0], 'show'); // the whole form is built again
    const button = () => [...el.querySelectorAll('[data-testid="repeat-add-btn"]')];
    const before = button();
    await type(all(el, 'shown')[0], 'one');
    await type(all(el, 'shown')[0], 'two');
    expect(button()).toHaveLength(before.length);
    button().forEach((b, i) => expect(b).toBe(before[i]));
    await type(meds(el)[0], 'b'); // only this question's row is built again
    expect(button().at(-1)).toBe(before.at(-1));
  });

  it('does not add rows again under a switched-off group', async () => {
    const q = Q([{ linkId: 'x', type: 'string' }, { linkId: 'g', type: 'group', enableWhen: [{ question: 'x', operator: '=', answerString: 'on' }], item: [med()] }]);
    const { widget, el } = await mount(q);
    const rowsShown = () => el.querySelectorAll('.lform-item').length;
    const before = rowsShown();
    widget._session.answerStore.set('med', 'kept'); // an answer of a switched-off question changes under it
    for (const v of ['a', 'b', 'c']) await type(all(el, 'x')[0], v);
    expect(rowsShown()).toBe(before);
  });

  it('keeps the cell layout of a table when the row is built again', async () => {
    const toggle = { url: SDC + 'answerOptionsToggleExpression', extension: [{ url: 'option', valueString: 'B' },
      { url: 'expression', valueExpression: { language: 'text/fhirpath', expression: "%resource.item.where(linkId='a').answer.value = 'y'" } }] };
    const gtable = { url: 'http://hl7.org/fhir/StructureDefinition/questionnaire-itemControl', valueCodeableConcept: { coding: [{ code: 'gtable' }] } };
    const pick = { linkId: 'pick', type: 'choice', answerOption: [{ valueString: 'A' }, { valueString: 'B' }], extension: [toggle] };
    const q = Q([{ linkId: 'a', type: 'string' }, { linkId: 't', type: 'group', extension: [gtable], item: [medWith(pick)] }]);
    const { el } = await mount(q);
    const cell = () => el.querySelector('.gtable-td [data-preview-id="med"]');
    const first = cell();
    const labels = () => cell().querySelectorAll('.preview-optional-badge').length;
    expect(labels()).toBe(0);
    await type(all(el, 'a')[0], 'y');
    expect(cell()).not.toBe(first);
    expect(labels()).toBe(0);
  });

  it.each([
    ['initial', { initial: [{ valueString: '10' }] }],
    ['initialExpression', { extension: [expr('initialExpression', "'10'")] }],
  ])('pre-fills a sub-item from %s', async (_name, extra) => {
    const { widget, el } = await mount(Q([medWith({ linkId: 'dose', type: 'string', ...extra })]));
    expect(all(el, 'dose').map((f) => f.value)).toEqual(['10']);
    expect(answers(response(widget)).dose).toEqual(['10']);
  });
});
