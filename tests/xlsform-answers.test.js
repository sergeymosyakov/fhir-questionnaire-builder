// @vitest-environment jsdom
// Repeating questions, quantities, code systems, references, urls and locked groups in XLSForm: cells for ODK, and the same form back.
import { describe, it, expect } from 'vitest';
import fhirpath from 'fhirpath';
import { toSheets } from '../js/fhir/converters/xlsform/from-fhir.js';
import { writeWorkbook } from '../js/fhir/converters/xlsform/xlsx.js';
import { parseXlsform, toFHIR } from '../js/fhir/converters/xlsform/index.js';
import { FHIR } from '../js/fhir/urls/fhir.js';
import { APP_URL } from '../js/fhir/urls/app.js';

const UCUM = 'http://unitsofmeasure.org';
const kg = { system: UCUM, code: 'kg', display: 'kilogram' };
const lb = { system: UCUM, code: '[lb_av]', display: 'pound' };
const unitOptions = [kg, lb].map((valueCoding) => ({ url: FHIR.unitOption, valueCoding }));
const expr = (url, expression) => ({ url, valueExpression: { language: 'text/fhirpath', expression } });
const A = (id) => `%resource.repeat(item).where(linkId='${id}').answer`;
const form = (...item) => ({ resourceType: 'Questionnaire', status: 'draft', title: 'T', item });
const text = (linkId, more = {}) => ({ linkId, text: linkId.toUpperCase(), type: 'string', ...more });
const when = (question, operator, answer) => ({ enableWhen: [{ question, operator, ...answer }] });
const weight = (more = {}) => ({ linkId: 'w', text: 'Weight', type: 'quantity', extension: unitOptions, ...more });
const names = (more = {}) => ({ linkId: 'n', text: 'Names', type: 'string', repeats: true, ...more });

const objects = (table) => table.slice(1).map((r) => Object.fromEntries(table[0].map((h, i) => [h, r[i]]).filter(([, v]) => v !== '' && v !== undefined)));
function save(q) {
  const issues = [];
  const sheets = toSheets(q, { fhirpath, issues });
  return { sheets, issues, survey: objects(sheets.survey), choices: objects(sheets.choices), row: (name) => objects(sheets.survey).find((r) => r.name === name) };
}
/** Loads the sheets; `edit(survey, choices)` changes their rows first. */
function load({ sheets }, edit = () => {}) {
  const tables = ['survey', 'choices'].map((name) => ({ name, rows: objects(sheets[name]) }));
  edit(...tables.map((t) => t.rows));
  const table = ({ name, rows }) => { const head = [...new Set([...sheets[name][0], ...rows.flatMap(Object.keys)])]; return { name, rows: [head, ...rows.map((r) => head.map((h) => r[h] ?? ''))] }; };
  const issues = [];
  const q = toFHIR(parseXlsform(writeWorkbook([...tables.map(table), { name: 'settings', rows: sheets.settings }])), { issues });
  return { q, issues, messages: issues.map((i) => i.message).join('\n'), item: (id) => find(q.item, id) };
}
function find(items, id) { for (const i of items ?? []) { const hit = i.linkId === id ? i : find(i.item, id); if (hit) return hit; } return undefined; }
/** Without the notes the import keeps for the next export. */
const plain = (items) => JSON.parse(JSON.stringify(items, (k, v) => {
  if (k !== 'extension' || !Array.isArray(v)) return v;
  const own = v.filter((e) => !String(e.url).startsWith(APP_URL.xlsformNs));
  return own.length ? own : undefined;
}));
const named = (name) => (r) => r.name === name;

describe('comes back as it was', () => {
  it.each([
    ['a repeating text with two starting values and a condition', [text('f'), names({ required: true, initial: [{ valueString: 'a' }, { valueString: 'b' }], ...when('f', '=', { answerString: 'x' }) })]],
    ['a repeating number with a smallest and a largest number of answers', [names({ type: 'integer', extension: [{ url: FHIR.minOccurs, valueInteger: 1 }, { url: FHIR.maxOccurs, valueInteger: 4 }] })]],
    ['a fixed number of answers', [names({ extension: [{ url: FHIR.minOccurs, valueInteger: 3 }, { url: FHIR.maxOccurs, valueInteger: 3 }] })]],
    ['a repeating yes/no', [names({ type: 'boolean' })]],
    ['a repeating quantity', [weight({ repeats: true })]],
    ['a repeating question in a repeating group', [{ linkId: 'g', text: 'G', type: 'group', repeats: true, item: [names()] }]],
    ['a quantity that starts with a number and a unit', [weight({ initial: [{ valueQuantity: { value: 5, unit: 'kilogram', system: UCUM, code: 'kg' } }] })]],
    ['a quantity that starts with a number only', [weight({ initial: [{ valueQuantity: { value: 5 } }] })]],
    ['a quantity with one unit', [weight({ extension: [{ url: FHIR.unit, valueCoding: kg }], initial: [{ valueQuantity: { value: 5 } }] })]],
    ['a quantity with a free unit', [weight({ extension: undefined, initial: [{ valueQuantity: { value: 5, unit: 'stone' } }] })]],
    ['a hidden quantity', [weight({ extension: [{ url: FHIR.hidden, valueBoolean: true }, ...unitOptions], initial: [{ valueQuantity: { value: 5, code: 'kg' } }] })]],
    ['a url and a reference', [{ linkId: 'u', text: 'U', type: 'url', initial: [{ valueUri: 'http://x' }] }, { linkId: 'r', text: 'R', type: 'reference', initial: [{ valueReference: { reference: 'Patient/1', display: 'Ann' } }] }]],
    ['options of a code system, and a rule that names it', [{ linkId: 'c', text: 'C', type: 'choice', answerOption: [{ valueCoding: { system: 'http://s', code: 'a', display: 'A' } }, { valueCoding: { code: 'b', display: 'B' } }] },
      text('t', when('c', '=', { answerCoding: { system: 'http://s', code: 'a' } })), text('v', when('c', '=', { answerCoding: { code: 'a' } }))]],
    ['a locked group', [{ linkId: 'g', text: 'G', type: 'group', readOnly: true, item: [text('a'), text('b', { readOnly: true })] }]],
    ['a group locked by a condition', [text('f'), { linkId: 'g', text: 'G', type: 'group', readOnly: false, _readOnly: { extension: [expr(FHIR.cqfExpression, `${A('f')}.valueString = 'x'`)] }, item: [text('a')] }]],
    ['a read-only condition ODK cannot check', [text('f', { readOnly: false, _readOnly: { extension: [expr(FHIR.cqfExpression, '%patient.active')] } })]],
  ])('%s', (_, items) => {
    const file = save(form(...items));
    expect(plain(load(file).q.item)).toEqual(plain(items));
  });

  it.each([
    ['>', { answerQuantity: { value: 5 } }], ['=', { answerQuantity: { value: 5, code: 'kg' } }], ['!=', { answerQuantity: { value: 5, code: 'kg' } }], ['exists', { answerBoolean: true }],
  ])('a rule on a quantity: %s %j', (operator, answer) => {
    const items = [weight(), text('t', when('w', operator, answer))];
    expect(plain(load(save(form(...items))).q.item)).toEqual(items);
  });

  it('a formula over them, with its FHIRPath', () => {
    const calc = (linkId, e) => ({ linkId, text: linkId, type: 'decimal', readOnly: true, extension: [expr(FHIR.calculatedExpression, e)] });
    const items = [weight(), names({ type: 'integer' }), calc('a', `${A('w')}.valueQuantity.value * 2`), calc('b', `${A('n')}.count()`)];
    expect(plain(load(save(form(...items))).q.item)).toEqual(items);
  });
});

describe('what ODK gets', () => {
  it('a repeat around a repeating question, with its text and condition', () => {
    const { survey } = save(form(text('f'), names({ required: true, ...when('f', '=', { answerString: 'x' }) })));
    expect(survey.slice(1)).toMatchObject([
      { type: 'begin repeat', name: 'n_entries', label: 'Names', relevant: "${f} = 'x'" }, { type: 'text', name: 'n', label: 'Names', required: 'yes' }, { type: 'end repeat' }]);
    expect(survey[2].relevant).toBeUndefined();
  });

  it('a list of units beside the number, asked once there is one', () => {
    const { survey, choices } = save(form(weight(when('f', 'exists', { answerBoolean: true })), text('f')));
    expect(survey[0]).toMatchObject({ type: 'decimal', name: 'w', relevant: "${f} != ''" });
    expect(survey[1]).toMatchObject({ type: 'select_one w_units', name: 'w_unit', label: 'Weight (unit)', required: "${w} != ''", relevant: "${f} != ''" });
    expect(choices).toEqual([{ list_name: 'w_units', name: 'kg', label: 'kilogram', fhir_system: UCUM }, { list_name: 'w_units', name: '[lb_av]', label: 'pound', fhir_system: UCUM }]);
  });

  it('one unit as the hint, and no other question', () => {
    const { survey } = save(form(weight({ extension: [{ url: FHIR.unit, valueCoding: kg }] })));
    expect(survey).toMatchObject([{ type: 'decimal', name: 'w', hint: 'kilogram' }]);
  });

  it('a name of its own for each row, whatever the form has', () => {
    const { survey } = save(form(weight(), text('W_UNIT'), text('w_unit_2'), { ...names(), linkId: '1.1' }));
    expect(survey.map((r) => r.name)).toEqual(['w', 'w_unit_3', 'W_UNIT', 'w_unit_2', 'q_1.1_entries', 'q_1.1', 'q_1.1_entries']);
  });

  it.each([
    ['n', '=', { answerString: 'a' }, "count(${n}[. = 'a']) > 0"],
    ['n', '!=', { answerString: 'a' }, "(count(${n}[. != '' and . != 'a']) > 0 or count-non-empty(${n}) = 0)"],
    ['n', 'exists', { answerBoolean: true }, 'count-non-empty(${n}) > 0'],
    ['n', 'exists', { answerBoolean: false }, 'count-non-empty(${n}) = 0'],
    ['w', '>', { answerQuantity: { value: 5, code: 'kg' } }, '${w} > 5'],
    ['w', '=', { answerQuantity: { value: 5, code: 'kg' } }, "(${w} = 5 and ${w_unit} = 'kg')"],
    ['w', '!=', { answerQuantity: { value: 5, unit: 'pound' } }, "not(${w} = 5 and ${w_unit} = '[lb_av]')"],
    ['h', '=', { answerQuantity: { value: 5, code: 'kg' } }, '${h} = 5'],
    ['h', '=', { answerQuantity: { value: 5, code: 'g' } }, 'false()'],
    ['h', '!=', { answerQuantity: { value: 5, code: 'g' } }, 'true()'],
    ['r', '=', { answerReference: { reference: 'Patient/1' } }, "${r} = 'Patient/1'"],
  ])('a rule: %s %s %j', (question, operator, answer, relevant) => {
    const items = [names(), weight(), { linkId: 'h', text: 'H', type: 'quantity', extension: [{ url: FHIR.unit, valueCoding: kg }] }, { linkId: 'r', text: 'R', type: 'reference' }];
    expect(save(form(...items, text('t', when(question, operator, answer)))).row('t').relevant).toBe(relevant);
  });

  it('a rule on the unit of a repeated quantity, in one entry', () => {
    const { row } = save(form(weight({ repeats: true }), text('t', when('w', '=', { answerQuantity: { value: 5, code: 'kg' } })), text('u', when('w', '!=', { answerQuantity: { value: 5, code: 'kg' } }))));
    expect(row('t').relevant).toBe("count(${w}[. = 5 and ../w_unit = 'kg']) > 0");
    expect(row('u').relevant).toBe("(count(${w}[. != '' and not(. = 5 and ../w_unit = 'kg')]) > 0 or count-non-empty(${w}) = 0)");
  });

  it.each([
    [`${A('n')}.count()`, 'count-non-empty(${n})'],
    [`${A('n')}.valueInteger.sum()`, "if(join('', ${n}) = '', '', sum(${n}))"],
    [`${A('w')}.valueQuantity.value * 2`, "if(${w} = '', '', ${w} * 2)"],
  ])('a calculation %s', (e, calculation) => {
    const { row } = save(form(weight(), names({ type: 'integer' }), { linkId: 'c', text: 'C', type: 'decimal', readOnly: true, extension: [expr(FHIR.calculatedExpression, e)] }));
    expect(row('c').calculation).toBe(calculation);
  });

  it.each([
    [`${A('n')}.exists()`, 'count-non-empty(${n}) > 0'],
    [`${A('w')}.valueQuantity.code = 'kg'`, "${w_unit} = 'kg'"],
    [`${A('r')}.valueReference.reference = 'Patient/1'`, "${r} = 'Patient/1'"],
    [`${A('r')}.value = 'Patient/1'`, undefined],
    [`${A('w')}.value > 5`, undefined], // a quantity is not a number
  ])('a condition %s', (e, relevant) => {
    const { row } = save(form(weight(), names(), { linkId: 'r', text: 'R', type: 'reference' }, text('t', { extension: [expr(FHIR.enableWhenExpression, e)] })));
    expect(row('t').relevant).toBe(relevant);
  });

  it('a rule of the repeating question itself reads one entry', () => {
    const constraint = { url: FHIR.constraint, extension: [{ url: 'key', valueId: 'k' }, { url: 'severity', valueCode: 'error' }, { url: 'expression', valueString: `${A('n')}.valueInteger < 9` }, { url: 'human', valueString: 'Less' }] };
    expect(save(form(names({ type: 'integer', extension: [constraint] }))).row('n').constraint).toBe('. < 9');
  });

  it('says when several answers cannot be a repeat', () => {
    const { survey, issues } = save(form(names({ extension: [{ url: FHIR.hidden, valueBoolean: true }] })));
    expect(survey).toHaveLength(1);
    expect(issues.map((i) => i.message).join()).toMatch(/several answers of this question cannot be written as a repeat/);
  });
});

describe('an edited file', () => {
  it('takes the units from the list when it was changed, and leaves them otherwise', () => {
    const file = save(form(weight()));
    const { item } = load(file, (_, choices) => { choices[1].label = 'pounds'; choices.push({ list_name: 'w_units', name: 'g', label: 'gram' }); });
    expect(item('w').extension.filter((e) => e.url === FHIR.unitOption).map((e) => e.valueCoding)).toEqual([kg, { ...lb, display: 'pounds' }, { code: 'g', display: 'gram' }]);
  });

  it('takes the starting unit from its row', () => {
    const { item } = load(save(form(weight({ initial: [{ valueQuantity: { value: 5, code: 'kg' } }] }))), (survey) => { survey.find(named('w_unit')).default = '[lb_av]'; });
    expect(item('w').initial).toEqual([{ valueQuantity: { value: 5, unit: 'pound', system: UCUM, code: '[lb_av]' } }]);
  });

  it('makes the unit a question again when its number is not before it', () => {
    const { q, messages } = load(save(form(weight())), (survey) => { survey.splice(1, 0, { type: 'text', name: 'new', label: 'New' }); });
    expect(q.item.map((i) => [i.linkId, i.type])).toEqual([['w', 'quantity'], ['new', 'string'], ['w_unit', 'choice']]);
    expect(messages).toMatch(/"w_unit" was the unit of a quantity\. Its number is not right before it any more/);
  });

  it('keeps both rows when the number became a whole number or the unit a multiple choice', () => {
    const file = save(form(weight()));
    expect(load(file, (survey) => { survey[0].type = 'integer'; }).q.item.map((i) => i.type)).toEqual(['integer', 'choice']);
    const { q, messages } = load(file, (survey) => { survey[1].type = 'select_multiple w_units'; });
    expect(q.item.map((i) => i.type)).toEqual(['quantity', 'choice']);
    expect(messages).toMatch(/Its type was changed/);
  });

  it('makes a repeat that got another question a repeating group', () => {
    const { q, messages } = load(save(form(names())), (survey) => { survey.splice(2, 0, { type: 'text', name: 'new', label: 'New' }); });
    expect(q.item).toMatchObject([{ linkId: 'n_entries', type: 'group', repeats: true, item: [{ linkId: 'n' }, { linkId: 'new' }] }]);
    expect(q.item[0].item[0].repeats).toBeUndefined();
    expect(messages).toMatch(/held the answers of one question/);
  });

  it('takes a number of entries and a condition typed in the file', () => {
    const { item } = load(save(form(text('f'), names({ ...when('f', '=', { answerString: 'x' }), extension: [{ url: FHIR.minOccurs, valueInteger: 1 }, { url: FHIR.maxOccurs, valueInteger: 4 }] }))), (survey) => {
      survey.find(named('n_entries')).repeat_count = '3';
      survey.find(named('n')).relevant = "${f} != 'y'";
    });
    expect(plain(item('n').extension).filter((e) => /Occurs/.test(e.url)).map((e) => e.valueInteger)).toEqual([3, 3]);
    expect(item('n').enableWhen).toMatchObject([{ question: 'f', operator: '=', answerString: 'x' }, { question: 'f', operator: '!=', answerString: 'y' }]);
  });

  it('follows a renamed quantity and repeating question', () => {
    const { q } = load(save(form(weight(when('n', '=', { answerString: 'a' })), names(), text('t', when('w', '>', { answerQuantity: { value: 5 } })))), (survey) => {
      for (const r of survey) { if (r.name === 'w') r.name = 'mass'; for (const c of ['relevant', 'required']) if (r[c]) r[c] = r[c].replace('${w}', '${mass}'); }
    });
    expect(q.item.map((i) => [i.linkId, i.type])).toEqual([['mass', 'quantity'], ['n', 'string'], ['t', 'string']]);
    expect(find(q.item, 't').enableWhen).toEqual([{ question: 'mass', operator: '>', answerQuantity: { value: 5 } }]);
    expect(find(q.item, 'mass').enableWhen).toEqual([{ question: 'n', operator: '=', answerString: 'a' }]);
  });

  it('reads a new condition on a unit as FHIRPath', () => {
    const { item } = load(save(form(weight(), text('t'))), (survey) => { survey.find(named('t')).relevant = "${w_unit} = 'kg'"; });
    const { expression } = item('t').extension.find((e) => e.url === FHIR.enableWhenExpression).valueExpression;
    const qr = { resourceType: 'QuestionnaireResponse', item: [{ linkId: 'w', answer: [{ valueQuantity: { value: 1, code: 'kg' } }] }] };
    expect(fhirpath.evaluate(qr, expression, { resource: qr })).toEqual([true]);
  });

  it('unlocks a group, and locks one of a file made elsewhere', () => {
    const locked = { linkId: 'g', text: 'G', type: 'group', readOnly: true, item: [text('a')] };
    expect(load(save(form(locked)), (survey) => { delete survey[0].read_only; }).item('g').readOnly).toBeUndefined();
    expect(load(save(form({ ...locked, readOnly: false })), (survey) => { survey[0].read_only = 'true'; }).item('g').readOnly).toBe(true);
  });

  it('keeps rows the builder does not use outside the repeat and behind the unit', () => {
    const point = (name) => ({ type: 'geopoint', name, label: 'P' });
    const { q } = load(save(form(names(), weight())), (survey) => { survey.splice(3, 0, point('p1')); survey.push(point('p2')); });
    expect(save(q).survey.map((r) => r.name)).toEqual(['n_entries', 'n', 'n_entries', 'p1', 'w', 'w_unit', 'p2']);
  });
});

it('a hidden number of the form is read as a number', () => {
  const { q } = load(save(form({ linkId: 'h', text: 'H', type: 'integer', initial: [{ valueInteger: 7 }], extension: [{ url: FHIR.hidden, valueBoolean: true }] }, text('t', when('h', '>', { answerInteger: 5 })))));
  expect(find(q.item, 't').enableWhen).toEqual([{ question: 'h', operator: '>', answerInteger: 5 }]);
});
