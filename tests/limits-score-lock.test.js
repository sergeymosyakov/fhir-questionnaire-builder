// @vitest-environment jsdom
// The embedded form: date limits, scores from option weights, and read-only groups.
import { readFileSync } from 'node:fs';
import process from 'node:process';
import { describe, it, expect, beforeAll, afterEach, vi } from 'vitest';

let Renderer, temporalLimitError, ITLH_KEY_GROUP_OR;
beforeAll(async () => {
  for (const lib of ['fhirpath.min.js', 'fhirpath.r4.min.js']) (0, eval)(readFileSync('lib/' + lib, 'utf8'));
  globalThis.CSS ||= { escape: (s) => String(s) };
  ({ QuestionnaireRenderer: Renderer } = await import('../js/renderer/index.js'));
  ({ temporalLimitError } = await import('../js/fhir/form-checks.js'));
  ({ ITLH_KEY_GROUP_OR } = await import('../js/utils.js'));
});

const widgets = [];
afterEach(() => { widgets.splice(0).forEach((w) => w.destroy()); document.body.innerHTML = ''; });
const sleep = () => new Promise((r) => setTimeout(r, 150));
const HL7 = 'http://hl7.org/fhir/StructureDefinition/';
const CALC = 'http://hl7.org/fhir/uv/sdc/StructureDefinition/sdc-questionnaire-calculatedExpression';
const expression = (url, text) => ({ url, valueExpression: { language: 'text/fhirpath', expression: text } });
const calc = (linkId, type, text, more = {}) => ({ linkId, type, readOnly: true, extension: [expression(CALC, text)], ...more });
const Q = (item, extra = {}) => ({ resourceType: 'Questionnaire', status: 'draft', url: 'urn:q', item, ...extra });
const answered = (linkId, ...answer) => ({ linkId, answer });
const text = (linkId, more = {}) => ({ linkId, type: 'string', initial: [{ valueString: 'x-' + linkId }], ...more });
const group = (linkId, item, more = {}) => ({ linkId, type: 'group', item, ...more });

async function mount(questionnaire) {
  const el = document.body.appendChild(document.createElement('div'));
  const widget = new Renderer(el, { questionnaire, config: { validation: true } });
  widgets.push(widget);
  await vi.waitFor(() => expect(widget._renderer._initialised).toBe(true), { timeout: 30_000, interval: 20 });
  await sleep();
  const load = async (item) => { widget.setResponse({ resourceType: 'QuestionnaireResponse', status: 'in-progress', item }); await sleep(); };
  const row = (linkId) => el.querySelector(`[data-preview-id="${linkId}"]`);
  const answer = (linkId) => widget.getResponse().item.find((i) => i.linkId === linkId)?.answer?.[0];
  return { el, widget, load, row, answer };
}

describe('minValue and maxValue of a date, dateTime or time', () => {
  const node = (itemType, min, max) => {
    const key = { date: 'valueDate', dateTime: 'valueDateTime', time: 'valueTime' }[itemType];
    return { itemType, _minValueRaw: min && { [key]: min }, _maxValueRaw: max && { [key]: max } };
  };

  it.each([
    ['date', '2020-01-01', '2020-12-31', '2019-12-31', 'Min: 2020-01-01'],
    ['date', '2020-01-01', '2020-12-31', '2021-01-01', 'Max: 2020-12-31'],
    ['date', '2020-01-01', '2020-12-31', '2020-01-01', ''],
    ['date', '2020-01-01', '2020-12-31', '2020-12-31', ''],
    ['date', '2020-03-15', undefined, '2020-03', ''], // a month cannot be told apart from a day in it
    ['date', '2020-03', undefined, '2020-02-28', 'Min: 2020-03'],
    ['dateTime', '2020-01-01', '2020-01-01', '2020-01-01T23:00:00', ''],
    ['dateTime', '2020-01-01T10:00:00Z', undefined, '2020-01-01T12:30:00+03:00', 'Min: 2020-01-01T10:00:00Z'],
    ['dateTime', undefined, '2020-01-01T10:00:00Z', '2020-01-01T12:30:00+03:00', ''],
    ['dateTime', '2020-01-01T10:00:00', undefined, '2020-01-01T09:59:00', 'Min: 2020-01-01T10:00:00'],
    ['time', '09:00:00', '17:00:00', '08:59:00', 'Min: 09:00:00'],
    ['time', '09:00:00', '17:00:00', '17:00:00', ''],
    ['time', '09:00:00', '17:00:00', '18:00:00', 'Max: 17:00:00'],
    ['date', '2020-01-01', undefined, '', ''],
    ['date', '2020-01-01', undefined, 5, ''], // not a date at all
    ['dateTime', '2020-01-01T10:00:00', undefined, '2020-01-05T12:00:00+14:00', ''],
    ['dateTime', '2020-01-01T10:00:00Z', undefined, '2020-01-05T10:00:00.500', ''],
    ['dateTime', '2020-01-01T10:00:00Z', undefined, '2019-12-28T10:00:00.500', 'Min: 2020-01-01T10:00:00Z'],
  ])('%s %s..%s: %s', (type, min, max, value, told) => {
    expect(temporalLimitError(node(type, min, max), value)).toBe(told);
  });

  it('reads a value without a zone as local time when the limit names one', () => {
    const zone = process.env.TZ;
    process.env.TZ = 'Asia/Tokyo'; // UTC+9, so local and written times differ on any machine
    try {
      const bound = node('dateTime', '2020-06-01T10:00:00Z');
      expect([temporalLimitError(bound, '2020-06-01T18:59:00'), temporalLimitError(bound, '2020-06-01T19:01:00')]).toEqual(['Min: 2020-06-01T10:00:00Z', '']);
    } finally {
      if (zone === undefined) delete process.env.TZ; else process.env.TZ = zone;
    }
  });

  it('marks the answer outside the limits, and only that one', async () => {
    const limits = [{ url: HL7 + 'minValue', valueDate: '2020-01-01' }, { url: HL7 + 'maxValue', valueDate: '2020-12-31' }];
    const { load, row } = await mount(Q([{ linkId: 'd', type: 'date', extension: limits }]));
    await load([answered('d', { valueDate: '2019-05-05' })]);
    expect(row('d').querySelector('.icon-fail')).not.toBeNull();
    expect(row('d').querySelector('[data-testid="temporal-err"]').textContent).toBe('Min: 2020-01-01');
    await load([answered('d', { valueDate: '2020-05-05' })]);
    expect(row('d').querySelector('.icon-fail')).toBeNull();
    expect(row('d').querySelector('[data-testid="temporal-err"]').textContent).toBe('');
  });

  it.each([['dateTime', 'valueDateTime', '2020-01-01T10:00:00', '2020-01-01T11:00:00'], ['time', 'valueTime', '10:00:00', '11:00:00']])('says so under a %s control', async (type, key, max, late) => {
    const { load, row } = await mount(Q([{ linkId: 'd', type, extension: [{ url: HL7 + 'maxValue', [key]: max }] }]));
    await load([answered('d', { [key]: late })]);
    expect(row('d').querySelector('[data-testid="temporal-err"]').textContent).toBe('Max: ' + max);
  });

  it('repaints the message when a calculation changes the time', async () => {
    const late = 'iif(%resource.item.where(linkId=\'late\').answer.value = true, @T18:00:00, @T10:00:00)';
    const { row } = await mount(Q([{ linkId: 'late', type: 'boolean' }, calc('t', 'time', late, { readOnly: false, extension: [expression(CALC, late), { url: HL7 + 'maxValue', valueTime: '12:00:00' }] })]));
    const message = () => row('t').querySelector('[data-testid="temporal-err"]').textContent;
    const click = async (n) => { row('late').querySelectorAll('button.bool-seg__btn')[n].click(); await sleep(); }; // a click repaints in place, loading a response rebuilds
    await click(0);
    expect(message()).toBe('Max: 12:00:00');
    await click(1);
    expect(message()).toBe('');
  });

  it('says why a locked answer fails', async () => {
    const { row } = await mount(Q([{ linkId: 'd', type: 'date', readOnly: true, initial: [{ valueDate: '2019-01-01' }], extension: [{ url: HL7 + 'minValue', valueDate: '2020-01-01' }] }]));
    const note = row('d').querySelector('[data-testid="temporal-err"]');
    expect([note.textContent, note.style.display]).toEqual(['Min: 2020-01-01', 'inline']); // the class alone hides it
  });

  it('marks a locked answer as invalid in the patient view', async () => {
    const el = document.body.appendChild(document.createElement('div'));
    const item = { linkId: 'd', type: 'date', readOnly: true, initial: [{ valueDate: '2019-01-01' }], extension: [{ url: HL7 + 'minValue', valueDate: '2020-01-01' }] };
    const widget = new Renderer(el, { questionnaire: Q([item]), config: { previewMode: 'patient' } });
    widgets.push(widget);
    await vi.waitFor(() => expect(el.querySelector('[data-preview-id="d"].lform-item--invalid')).not.toBeNull(), { timeout: 30_000, interval: 20 });
  });

  it('takes the invalid mark off a locked row when the value is fine again', async () => {
    const el = document.body.appendChild(document.createElement('div'));
    const day = calc('d', 'date', "iif(%resource.item.where(linkId='ok').answer.value = true, @2020-06-01, @2030-01-01)", { readOnly: false });
    day.extension.push({ url: HL7 + 'maxValue', valueDate: '2020-12-31' });
    const widget = new Renderer(el, { questionnaire: Q([{ linkId: 'ok', type: 'boolean' }, group('g', [day], { readOnly: true })]), config: { previewMode: 'patient' } });
    widgets.push(widget);
    await vi.waitFor(() => expect(widget._renderer._initialised).toBe(true), { timeout: 30_000, interval: 20 });
    await sleep();
    const marked = () => !!el.querySelector('[data-preview-id="d"].lform-item--invalid');
    const click = (n) => el.querySelectorAll('[data-preview-id="ok"] button.bool-seg__btn')[n].click(); // Yes, No
    click(1);
    await vi.waitFor(() => expect(marked()).toBe(true), { timeout: 30_000, interval: 20 });
    click(0);
    await vi.waitFor(() => expect(marked()).toBe(false), { timeout: 30_000, interval: 20 });
  });

  it('says why a calculated date in a locked group fails', async () => {
    const day = calc('c', 'date', '@2030-01-01', { readOnly: false, extension: [expression(CALC, '@2030-01-01'), { url: HL7 + 'maxValue', valueDate: '2020-12-31' }] });
    const { row } = await mount(Q([{ linkId: 'g', type: 'group', readOnly: true, item: [day] }]));
    expect(row('c').querySelector('[data-testid="temporal-err"]').textContent).toBe('Max: 2020-12-31');
  });
});

describe('scores from option weights', () => {
  const option = (code, w) => ({ valueCoding: { system: 'urn:s', code }, extension: [{ url: HL7 + 'itemWeight', valueDecimal: w }] });
  const scored = { linkId: 's', type: 'choice', answerOption: [option('a', 1), option('b', 5)] };
  const picked = [answered('s', { valueCoding: { system: 'urn:s', code: 'b' } })];
  const sum = '%resource.item.where(linkId=\'s\').answer.value.weight()';

  it('computes a calculation that uses weight()', async () => {
    const { load, answer } = await mount(Q([scored, calc('c', 'decimal', sum)]));
    await load(picked);
    expect(answer('c')).toEqual({ valueDecimal: 5 });
  });

  it('computes it through a variable and in a show condition', async () => {
    const { load, row, answer } = await mount(Q(
      [scored, calc('c', 'decimal', '%score'), { linkId: 't', type: 'string', extension: [expression('http://hl7.org/fhir/uv/sdc/StructureDefinition/sdc-questionnaire-enableWhenExpression', '%score > 3')] }],
      { extension: [{ url: HL7 + 'variable', valueExpression: { name: 'score', language: 'text/fhirpath', expression: sum } }] },
    ));
    await load(picked);
    expect(answer('c')).toEqual({ valueDecimal: 5 });
    expect(row('t').querySelector('textarea:not([disabled])')).not.toBeNull();
  });

  it('reads ordinalValue the same way', async () => {
    const valued = { linkId: 's', type: 'choice', answerOption: [{ valueCoding: { system: 'urn:s', code: 'b' }, extension: [{ url: HL7 + 'ordinalValue', valueDecimal: 4 }] }] };
    const { load, answer } = await mount(Q([valued, calc('c', 'decimal', sum.replace('weight()', 'ordinal()'))]));
    await load(picked);
    expect(answer('c')).toEqual({ valueDecimal: 4 });
  });
});

describe('the sample form', () => {
  it('loads with its score computed, its record locked and no limit broken', async () => {
    const { load, row } = await mount(JSON.parse(readFileSync('sampledata/input-constraints-demo.fhir.json', 'utf8')));
    await load([{ linkId: 'triage', item: [answered('pain', { valueCoding: { code: 'severe' } })] }, answered('appointment-slot', { valueDateTime: '2027-03-01T10:00:00Z' })]);
    expect(row('triage-total').textContent).toContain('3');
    expect(row('record-number').querySelector('textarea, input')).toBeNull();
    expect(row('appointment-slot').querySelector('.icon-fail')).toBeNull();
  });
});

describe('read-only of a group', () => {
  const fields = (row) => row.querySelectorAll('input, textarea, button.bool-seg__btn, .sc-trigger').length;
  const value = (row) => row.querySelector('[data-testid="preview-readonly-value"]')?.textContent;

  it('locks the questions beneath it, nested groups included, and not the ones beside it', async () => {
    const { row } = await mount(Q([group('g', [text('a'), group('h', [text('b')])], { readOnly: true }), text('c')]));
    for (const id of ['a', 'b']) {
      expect(fields(row(id))).toBe(0);
      expect(value(row(id))).toBe('x-' + id);
    }
    expect(fields(row('c'))).toBeGreaterThan(0);
  });

  const gtable = { url: HL7 + 'questionnaire-itemControl', valueCodeableConcept: { coding: [{ code: 'gtable' }] } };
  const buttons = (el) => el.querySelectorAll('[data-testid="rg-add-btn"], [data-testid="rg-remove-btn"], [data-testid="gtable-add-btn"], [data-testid="gtable-remove-btn"]').length;

  it('shows a calculated value inside it, in a table cell too', async () => {
    const two = () => calc('c', 'integer', '1 + 1', { readOnly: false });
    const { row, el } = await mount(Q([group('g', [two()], { readOnly: true }), group('t', [{ ...two(), linkId: 'd' }], { readOnly: true, extension: [gtable] })]));
    expect(row('c').textContent).toContain('2');
    expect(el.querySelector('.gtable-td').textContent).toContain('2');
  });

  it('takes away the remove buttons of entries that are already there', async () => {
    const lock = { extension: [{ url: HL7 + 'cqf-expression', valueExpression: { language: 'text/fhirpath', expression: "%resource.item.where(linkId='lock').answer.value = true" } }] };
    const { el, load } = await mount(Q([{ linkId: 'lock', type: 'boolean' }, group('g', [group('r', [text('a')], { repeats: true }), group('t', [text('b')], { repeats: true, extension: [gtable] })], { _readOnly: lock })]));
    const entry = (id, leaf) => ({ linkId: id, item: [{ linkId: leaf, answer: [{ valueString: 'v' }] }] });
    const entries = [entry('r', 'a'), entry('r', 'a'), entry('t', 'b'), entry('t', 'b')];
    await load([answered('lock', { valueBoolean: false }), { linkId: 'g', item: entries }]);
    expect(el.querySelectorAll('[data-testid="rg-remove-btn"]')).toHaveLength(2);
    expect(el.querySelectorAll('[data-testid="gtable-remove-btn"]')).toHaveLength(2);
    await load([answered('lock', { valueBoolean: true }), { linkId: 'g', item: entries }]);
    expect(buttons(el)).toBe(0);
  });

  it('shows every answer of a repeating question, options by their labels', async () => {
    const options = [{ valueCoding: { code: 'LA1', display: 'Daily' } }, { valueCoding: { code: 'LA2', display: 'Weekly' } }];
    const boxes = { url: HL7 + 'questionnaire-itemControl', valueCodeableConcept: { coding: [{ code: 'check-box' }] } };
    const { load, row } = await mount(Q([group('g', [
      { linkId: 's', type: 'string', repeats: true },
      { linkId: 'c', type: 'choice', answerOption: options },
      { linkId: 'k', type: 'choice', repeats: true, answerOption: options, extension: [boxes] },
      { linkId: 'b', type: 'boolean' },
    ], { readOnly: true })]));
    await load([{ linkId: 'g', item: [
      answered('s', { valueString: 'first' }, { valueString: 'second' }), answered('c', { valueCoding: { code: 'LA1' } }),
      answered('k', { valueCoding: { code: 'LA1' } }, { valueCoding: { code: 'LA2' } }), answered('b', { valueBoolean: false }),
    ] }]);
    expect(['s', 'c', 'k', 'b'].map((id) => value(row(id)))).toEqual(['first, second', 'Daily', 'Daily, Weekly', 'No']);
  });

  it('labels a locked answer from an answer expression, and keeps free text as typed', async () => {
    const answerExpression = expression('http://hl7.org/fhir/uv/sdc/StructureDefinition/sdc-questionnaire-answerExpression', "%resource.item.where(linkId='src').answer.value");
    const coding = { code: 'LA1', display: 'Daily' };
    const { load, row } = await mount(Q([{ linkId: 'src', type: 'choice', answerOption: [{ valueCoding: coding }] }, group('g', [
      { linkId: 'e', type: 'choice', extension: [answerExpression] },
      { linkId: 'o', type: 'open-choice', answerOption: [{ valueCoding: { code: 'a', display: 'Apple' } }] },
    ], { readOnly: true })]));
    await load([answered('src', { valueCoding: coding }), { linkId: 'g', item: [answered('e', { valueCoding: coding }), answered('o', { valueString: 'a' })] }]);
    expect([value(row('e')), value(row('o'))]).toEqual(['Daily', 'a']);
  });

  it('can be destroyed while a render is under way', async () => {
    const { widget } = await mount(Q([group('g', [text('a'), text('b')])]));
    const preview = widget._renderer;
    const render = preview._asyncRender(++preview._renderVersion); // stops at its first pause
    widgets.splice(widgets.indexOf(widget), 1);
    widget.destroy();
    await expect(render).resolves.toBeUndefined(); // one that went on would read the released session
  });

  it('shows every value of a repeating calculated question, and a calculated option by its label', async () => {
    const options = [{ valueCoding: { code: 'LA1', display: 'Daily' } }];
    const many = calc('n', 'integer', '1 | 2 | 3', { readOnly: false, repeats: true });
    const one = calc('c', 'choice', "'LA1'", { readOnly: false, answerOption: options });
    const yes = calc('b', 'boolean', 'true', { readOnly: false });
    const { row } = await mount(Q([group('g', [many, one, yes], { readOnly: true })]));
    const shown = (id) => row(id).querySelector('.preview-calc-value, .calc-badge').textContent;
    expect([shown('n'), shown('c')]).toEqual(['1, 2, 3', 'Daily']);
  });

  it('judges every value of a repeating calculated date', async () => {
    const days = calc('d', 'date', '@2019-01-01 | @2030-01-01', { readOnly: false, repeats: true });
    days.extension.push({ url: HL7 + 'maxValue', valueDate: '2020-12-31' });
    const { row } = await mount(Q([group('g', [days], { readOnly: true })]));
    const note = row('d').querySelector('[data-testid="temporal-err"]');
    expect([note.textContent, note.getAttribute('role'), note.getAttribute('aria-live')]).toEqual(['Max: 2020-12-31', 'alert', 'assertive']);
  });

  it('labels a locked answer by its own system, and as the dropdown would', async () => {
    const two = [{ valueCoding: { system: 'urn:a', code: '1', display: 'Apple' } }, { valueCoding: { system: 'urn:b', code: '1', display: 'Banana' } }];
    const prefix = { url: HL7 + 'questionnaire-optionPrefix', valueString: 'A)' };
    const column = { url: 'http://hl7.org/fhir/uv/sdc/StructureDefinition/sdc-questionnaire-choiceColumn', extension: [{ url: 'path', valueString: 'code' }, { url: 'forDisplay', valueBoolean: true }] };
    const agree = [{ valueCoding: { code: 'y', display: 'Agree' }, extension: [prefix] }];
    const { load, row } = await mount(Q([group('g', [
      { linkId: 'a', type: 'choice', answerOption: two }, { linkId: 'b', type: 'open-choice', answerOption: two }, { linkId: 'other', type: 'open-choice', answerOption: two },
      { linkId: 'p', type: 'choice', answerOption: agree }, { linkId: 'col', type: 'choice', answerOption: [{ valueCoding: { code: 'mg', display: 'milligram' } }], extension: [column] },
      { linkId: 'ref', type: 'reference' },
    ], { readOnly: true })]));
    await load([{ linkId: 'g', item: [
      answered('a', { valueCoding: two[0].valueCoding }), answered('b', { valueCoding: two[1].valueCoding }),
      answered('other', { valueCoding: { system: 'urn:zzz', code: '1', display: 'Penicillin' } }),
      answered('p', { valueCoding: { code: 'y' } }), answered('col', { valueCoding: { code: 'mg' } }),
      answered('ref', { valueReference: { identifier: { value: 'MRN1' } } }),
    ] }]);
    expect(['a', 'b', 'other', 'p', 'col', 'ref'].map((id) => value(row(id))))
      .toEqual(['Apple', 'Banana', 'Penicillin', 'A)\u00a0Agree', 'mg', 'identifier MRN1']);
  });

  it('labels a locked option as each control labels it', async () => {
    const itemControl = (code) => ({ url: HL7 + 'questionnaire-itemControl', valueCodeableConcept: { coding: [{ code }] } });
    const column = { url: 'http://hl7.org/fhir/uv/sdc/StructureDefinition/sdc-questionnaire-choiceColumn', extension: [{ url: 'path', valueString: 'code' }, { url: 'forDisplay', valueBoolean: true }] };
    const mg = { valueCoding: { code: 'mg', display: 'milligram' }, extension: [{ url: HL7 + 'questionnaire-optionPrefix', valueString: 'A)' }] };
    const items = [
      { linkId: 'drop', type: 'choice', answerOption: [mg], extension: [column, itemControl('drop-down')] },
      { linkId: 'radio', type: 'choice', answerOption: [mg], extension: [column, itemControl('radio-button')] },
      { linkId: 'boxes', type: 'choice', repeats: true, answerOption: [mg], extension: [column, itemControl('check-box')] },
      { linkId: 'open', type: 'open-choice', answerOption: [mg] },
    ];
    const coding = { valueCoding: { code: 'mg', display: 'milligram' } };
    const answers = items.map((i) => answered(i.linkId, coding));
    const free = await mount(Q(items));
    await free.load(answers);
    const flat = (t) => t.replace(/\s+/g, ' ').trim();
    const shownByControl = {
      drop: free.row('drop').querySelector('.sc-trigger-text').textContent,
      radio: free.row('radio').querySelector('input:checked').closest('label').textContent,
      boxes: free.row('boxes').querySelector('input:checked').closest('label').textContent,
      open: free.row('open').querySelector('input').value,
    };
    free.el.remove();
    const locked = await mount(Q([group('g', items, { readOnly: true })]));
    await locked.load([{ linkId: 'g', item: answers }]);
    for (const [linkId, label] of Object.entries(shownByControl)) expect([linkId, flat(value(locked.row(linkId)))]).toEqual([linkId, flat(label)]);
  });

  it('reads the options of an answer expression as the control does: from the whole response', async () => {
    const all = expression('http://hl7.org/fhir/uv/sdc/StructureDefinition/sdc-questionnaire-answerExpression', "%resource.repeat(item).where(linkId='src').answer.value");
    const drug = (code, display) => ({ code, display });
    const [aspirin, ibuprofen] = [drug('a', 'Aspirin'), drug('b', 'Ibuprofen')];
    const rows = group('r', [{ linkId: 'src', type: 'choice', answerOption: [{ valueCoding: aspirin }, { valueCoding: ibuprofen }] }, { linkId: 'e', type: 'choice', readOnly: true, extension: [all] }], { repeats: true });
    const { load, el } = await mount(Q([rows]));
    const entry = (src, e) => ({ linkId: 'r', item: [answered('src', { valueCoding: src }), ...(e ? [answered('e', { valueCoding: { code: e } })] : [])] });
    await load([entry(aspirin, 'b'), entry(ibuprofen)]);
    expect(value(el.querySelector('[data-preview-id="e"]'))).toBe('Ibuprofen');
  });

  it('leaves no progress message behind when destroyed while it is being built', async () => {
    const messages = [];
    const el = document.body.appendChild(document.createElement('div'));
    const widget = new Renderer(el, { questionnaire: Q([text('a')]), config: { onProgress: (m) => messages.push(m) } });
    widget.destroy();
    const fired = messages.length;
    await sleep();
    expect([messages.at(-1) ?? null, messages.slice(fired).filter(Boolean)]).toEqual([null, []]);
  });

  it('keeps an answer its options no longer offer: it could not be given again', async () => {
    const toggle = { url: 'http://hl7.org/fhir/uv/sdc/StructureDefinition/sdc-questionnaire-answerOptionsToggleExpression', extension: [
      { url: 'option', valueCoding: { code: 'b' } }, { url: 'expression', valueExpression: { language: 'text/fhirpath', expression: "%resource.item.where(linkId='k').answer.value = true" } }] };
    const choice = (linkId) => ({ linkId, type: 'choice', answerOption: [{ valueCoding: { code: 'a' } }, { valueCoding: { code: 'b' } }], extension: [toggle] });
    const { load, widget } = await mount(Q([{ linkId: 'k', type: 'boolean' }, group('g', [choice('in')], { readOnly: true }), choice('out')]));
    await load([answered('k', { valueBoolean: false }), { linkId: 'g', item: [answered('in', { valueCoding: { code: 'b' } })] }, answered('out', { valueCoding: { code: 'b' } })]);
    const items = widget.getResponse().item;
    expect(items.find((i) => i.linkId === 'g').item[0].answer[0].valueCoding.code).toBe('b');
    expect(items.find((i) => i.linkId === 'out')?.answer).toBeUndefined(); // an editable one is still cleared
  });

  it('locks hidden questions beneath it too', async () => {
    const hidden = { url: HL7 + 'questionnaire-hidden', valueBoolean: true };
    const { el } = await mount(Q([group('g', [{ linkId: 'b', type: 'boolean', extension: [hidden] }, group('r', [text('a')], { repeats: true, extension: [hidden] })], { readOnly: true })]));
    expect(el.querySelectorAll('button.bool-seg__btn')).toHaveLength(0);
    expect(buttons(el)).toBe(0);
  });

  it('says in the badge and the table header that the group locks', async () => {
    const { el, row } = await mount(Q([group('g', [text('a')], { readOnly: true }), group('t', [text('b')], { readOnly: true, extension: [gtable] }), text('own', { readOnly: true })]));
    const badge = (node) => node.querySelector('[data-tip-title="Read-only field"]').dataset;
    expect([badge(row('a')).tipBody, badge(row('a')).tipSpec]).toEqual(['This field is read-only because a group it belongs to is read-only.', 'R5']);
    expect(badge(row('own')).tipSpec).toBe('R4');
    const column = el.querySelector('[data-tip-title="Read-only column"]').dataset;
    expect([column.tipBody, column.tipSpec]).toEqual(['Values in this column are read-only: the group is read-only.', 'R5']);
  });

  it('offers no way to add or remove entries of a repeating group or table', async () => {
    const { el, row } = await mount(Q([group('g', [group('r', [text('a')], { repeats: true }), group('t', [text('b')], { repeats: true, extension: [gtable] })], { readOnly: true })]));
    expect(row('a')).not.toBeNull();
    expect(buttons(el)).toBe(0);
    expect(el.querySelectorAll('.gtable-td input, .gtable-td textarea, .rg-inst textarea')).toHaveLength(0);
  });

  it('locks the sub-items of a repeating question inside it', async () => {
    const { row } = await mount(Q([group('g', [{ linkId: 'q', type: 'string', repeats: true, item: [text('sub')] }], { readOnly: true })]));
    expect(fields(row('sub'))).toBe(0);
  });

  it('follows a read-only condition of the group', async () => {
    const condition = { extension: [{ url: HL7 + 'cqf-expression', valueExpression: { language: 'text/fhirpath', expression: "%resource.item.where(linkId='lock').answer.value = true" } }] };
    const { load, row } = await mount(Q([{ linkId: 'lock', type: 'boolean' }, group('g', [text('a')], { _readOnly: condition })]));
    const locked = (yes) => vi.waitFor(() => expect(fields(row('a')) === 0).toBe(yes), { timeout: 30_000, interval: 20 });
    await locked(false);
    await load([answered('lock', { valueBoolean: true })]);
    await locked(true);
    await load([answered('lock', { valueBoolean: false })]);
    await locked(false);
  });

  it('keeps readOnly of a question from its sub-items, hidden ones included', async () => {
    const hidden = { url: HL7 + 'questionnaire-hidden', valueBoolean: true };
    const { row } = await mount(Q([text('q', { readOnly: true, item: [text('sub')] }), text('h', { readOnly: true, extension: [hidden], item: [text('under')] })]));
    expect([fields(row('sub')), fields(row('under'))].every((n) => n > 0)).toBe(true);
  });
});

describe('why a value shown as text fails', () => {
  const rule = (url, key, value) => ({ url: HL7 + url, [key]: value });
  const items = [
    { linkId: 'n', type: 'integer', extension: [rule('maxValue', 'valueInteger', 5)] },
    { linkId: 'd', type: 'decimal', extension: [rule('maxDecimalPlaces', 'valueInteger', 1)] },
    { linkId: 's', type: 'string', extension: [rule('minLength', 'valueInteger', 3)] },
    { linkId: 'r', type: 'string', extension: [rule('regex', 'valueString', '[0-9]+')] },
    { linkId: 'u', type: 'url' },
    { linkId: 'q', type: 'string', required: true },
    { linkId: 'o', type: 'string' },
  ];

  it('names the broken limit, or the missing required value', async () => {
    const { load, row } = await mount(Q([group('g', items, { readOnly: true })]));
    await load([{ linkId: 'g', item: [
      answered('n', { valueInteger: 9 }), answered('d', { valueDecimal: 1.25 }), answered('s', { valueString: 'ab' }),
      answered('r', { valueString: 'ab' }), answered('u', { valueUri: 'not a url' }),
    ] }]);
    const note = (id) => row(id).querySelector('[data-testid="limit-err"]')?.textContent ?? '';
    expect(items.map((i) => note(i.linkId))).toEqual(['Max: 5', 'Max 1 decimal place', 'Min length: 3', 'Does not match the required format', 'Not a valid URL', 'Required, but no value', '']);
    expect(row('q').querySelector('.icon-fail')).not.toBeNull();
  });
});

describe('an "any item" group', () => {
  const anyOf = () => ({ url: HL7 + 'questionnaire-constraint', extension: [{ url: 'key', valueId: ITLH_KEY_GROUP_OR }] });
  const limit = (linkId) => ({ linkId, type: 'date', extension: [{ url: HL7 + 'maxValue', valueDate: '2020-12-31' }] });
  const failed = (row) => !!row('g').querySelector(':scope .icon-fail');

  it('is not passed by an optional question left empty', async () => {
    const { load, row } = await mount(Q([group('g', [limit('a'), limit('b')], { extension: [anyOf()] })]));
    expect(failed(row)).toBe(false); // nothing said, nothing to judge
    await load([{ linkId: 'g', item: [answered('a', { valueDate: '2030-01-01' })] }]);
    expect(failed(row)).toBe(true);
    await load([{ linkId: 'g', item: [answered('a', { valueDate: '2030-01-01' }), answered('b', { valueDate: '2020-05-05' })] }]);
    expect(failed(row)).toBe(false);
  });
});

describe('a score that cannot be computed', () => {
  it('says which option needs a weight', async () => {
    const weigh = (code, value) => ({ valueCoding: { system: 'urn:s', code }, ...(value === undefined ? {} : { extension: [{ url: HL7 + 'itemWeight', valueDecimal: value }] }) });
    const scored = { linkId: 's', type: 'choice', answerOption: [weigh('a', 3), weigh('skip')] };
    const { load, row } = await mount(Q([scored, calc('t', 'decimal', "%resource.item.answer.value.ofType(Coding).weight().sum()")]));
    await load([answered('s', { valueCoding: { system: 'urn:s', code: 'skip' } })]);
    expect(row('t').innerHTML).toContain('give its option a weight');
  });
});

describe('an empty optional question with a rule of its own', () => {
  it('does not pass an "any item" group for one that fails', async () => {
    const limit = { linkId: 'a', type: 'date', extension: [{ url: HL7 + 'maxValue', valueDate: '2020-12-31' }] };
    const ruled = { linkId: 'b', type: 'string', extension: [{ url: HL7 + 'questionnaire-constraint', extension: [{ url: 'key', valueId: 'k' }, { url: 'severity', valueCode: 'error' }, { url: 'expression', valueString: 'true' }] }] };
    const anyOf = { url: HL7 + 'questionnaire-constraint', extension: [{ url: 'key', valueId: ITLH_KEY_GROUP_OR }] };
    const { load, row } = await mount(Q([group('g', [limit, ruled], { extension: [anyOf] })]));
    await load([{ linkId: 'g', item: [answered('a', { valueDate: '2030-01-01' })] }]);
    expect(row('g').querySelector('.icon-fail')).not.toBeNull();
  });
});

describe('the note under a locked value', () => {
  it('is for a question with no answer, not for an empty row beside an answered one, nor for a hidden question', async () => {
    const hidden = { url: HL7 + 'questionnaire-hidden', valueBoolean: true };
    const items = [{ linkId: 'r', type: 'string', required: true, repeats: true }, { linkId: 'h', type: 'string', required: true, extension: [hidden] }];
    const { load, row } = await mount(Q([group('g', items, { readOnly: true })]));
    const note = (id) => row(id).querySelector('[data-testid="limit-err"]')?.textContent ?? '';
    await load([{ linkId: 'g', item: [answered('r', { valueString: '' }, { valueString: 'y' })] }]);
    expect(note('r')).toBe('');
    await load([{ linkId: 'g', item: [answered('r', { valueString: '' }, { valueString: '' })] }]);
    expect([note('r'), note('h')]).toEqual(['Required, but no value', '']);
  });
});
