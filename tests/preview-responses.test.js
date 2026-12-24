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
    expect(field()?.disabled).toBe(false);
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
