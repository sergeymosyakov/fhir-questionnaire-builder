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
    expect(survey[1]).toMatchObject({ type: 'select_one w_units', name: 'w_unit', label: 'Weight (unit)', required: 'yes', relevant: "${w} != ''" });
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
    expect(q.item.map((i) => [i.linkId, i.type])).toEqual([['w', 'decimal'], ['new', 'string'], ['w_unit', 'choice']]);
    expect(messages).toMatch(/"w_unit" was the unit of a quantity\. The row of its number is not right before it any more/);
    expect(messages).toMatch(/The unit row of the quantity "w" is gone, so it is a plain number/);
  });

  it('keeps both rows when the number became a whole number or the unit a multiple choice', () => {
    const file = save(form(weight()));
    expect(load(file, (survey) => { survey[0].type = 'integer'; }).q.item.map((i) => i.type)).toEqual(['integer', 'choice']);
    const { q, messages } = load(file, (survey) => { survey[1].type = 'select_multiple w_units'; });
    expect(q.item.map((i) => i.type)).toEqual(['decimal', 'choice']);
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

describe('rows a person took apart or changed', () => {
  const occurs = (n) => [FHIR.minOccurs, FHIR.maxOccurs].map((url) => ({ url, valueInteger: n }));
  const drop = (...names) => (survey) => { for (const n of names) survey.splice(survey.findIndex(named(n)), 1); };

  it('a unit row does not join another quantity', () => {
    const { q, messages } = load(save(form({ linkId: 'h', text: 'H', type: 'quantity', extension: [{ url: FHIR.unit, valueCoding: { code: 'cm', display: 'cm' } }] }, weight())), drop('w'));
    expect(q.item.map((i) => [i.linkId, i.type])).toEqual([['h', 'quantity'], ['w_unit', 'choice']]);
    expect(plain(q.item)[0].extension.map((e) => e.valueCoding.code)).toEqual(['cm']);
    expect(messages).toMatch(/"w_unit" was the unit/);
  });

  it('a quantity whose unit row was deleted is a number', () => {
    const { item, messages } = load(save(form(weight({ initial: [{ valueQuantity: { value: 5, code: 'kg' } }] }), text('t', when('w', '>', { answerQuantity: { value: 3 } })))), drop('w_unit'));
    expect(plain(item('w'))).toEqual({ linkId: 'w', text: 'Weight', type: 'decimal', initial: [{ valueDecimal: 5 }] });
    expect(item('t').enableWhen).toEqual([{ question: 'w', operator: '>', answerDecimal: 3 }]);
    expect(messages).toMatch(/is a plain number/);
  });

  it.each([
    ['a quantity made a whole number', [weight({ initial: [{ valueQuantity: { value: 5, code: 'kg', comparator: '<' } }] })], (s) => { s[0].type = 'integer'; }, 'w', [{ valueInteger: 5 }]],
    ['two texts outside a repeat', [names({ initial: [{ valueString: 'a' }, { valueString: 'b' }] })], (s) => { s.pop(); s.shift(); }, 'n', [{ valueString: 'a' }]],
    ['two texts made numbers', [names({ initial: [{ valueString: '1' }, { valueString: '2' }] })], (s) => { s[1].type = 'integer'; }, 'n', [{ valueInteger: 1 }]],
  ])('starting values follow the cells: %s', (_, items, edit, id, initial) => {
    expect(load(save(form(...items)), edit).item(id).initial).toEqual(initial);
  });

  it('a kept rule is read again when its question has another type', () => {
    const file = save(form(names({ type: 'reference', repeats: false }), text('t', when('n', '=', { answerReference: { reference: 'Patient/1', display: 'Ann' } }))));
    expect(file.row('t').fhir_relevant).toBeTruthy();
    expect(load(file, (s) => { delete s[0].fhir_type; }).item('t').enableWhen).toEqual([{ question: 'n', operator: '=', answerString: 'Patient/1' }]);
    expect(load(file).item('t').enableWhen[0].answerReference.display).toBe('Ann');
  });

  it('the number of entries goes with the repeat and with its cell', () => {
    const three = save(form(names({ extension: occurs(3) })));
    const limits = (edit) => plain(load(three, edit).item('n')).extension;
    expect(limits()).toHaveLength(2);
    expect(limits((s) => { delete s[0].repeat_count; })).toBeUndefined();
    expect(limits((s) => { s.pop(); s.shift(); })).toBeUndefined();
    expect(limits((s) => { s.splice(2, 0, { type: 'text', name: 'x', label: 'X' }); })).toBeUndefined();
    const range = save(form(names({ extension: [{ url: FHIR.minOccurs, valueInteger: 1 }, { url: FHIR.maxOccurs, valueInteger: 4 }] })));
    expect(plain(load(range, (s) => { s.pop(); s.shift(); }).item('n')).extension).toBeUndefined();
  });

  it('a calculated number of entries is applied, and one that cannot be is kept', () => {
    const file = save(form({ linkId: 'c', text: 'C', type: 'integer' }, names()));
    const counted = load(file, (s) => { s[1].repeat_count = '${c}'; });
    expect(counted.item('n').extension.find((e) => e.url === FHIR.maxOccurs)._valueInteger.extension[0].valueExpression.expression).toContain("linkId='c'");
    expect(save(counted.q).row('n_entries').repeat_count).toBe('${c}');
    const odd = load(file, (s) => { s[1].repeat_count = '0'; });
    expect(odd.messages).toMatch(/repeat_count "0" is kept but not applied to the answers of "n"/);
    expect(save(odd.q).row('n_entries').repeat_count).toBe('0');
  });

  it('keeps what was typed into the rows beside a question, and says it is not used', () => {
    const { q, messages } = load(save(form(weight(), names())), (s) => {
      Object.assign(s[1], { label: 'In which unit?', hint: 'Look at the scale', 'bind::x': '1' });
      Object.assign(s[2], { hint: 'One per line', 'label::French (fr)': 'Noms' });
    });
    expect(messages).toMatch(/"w_unit" is the unit of "w": what was changed in it \((?=.*label)(?=.*hint)(?=.*bind::x).*\) is kept in the file but not used here/);
    expect(messages).toMatch(/The repeat "n_entries" holds the answers of "n": what was changed in it \((?=.*hint)(?=.*label::french).*\) is kept/);
    const { row } = save(q);
    expect(row('w_unit')).toMatchObject({ label: 'In which unit?', hint: 'Look at the scale', 'bind::x': '1' });
    expect(objects(toSheets(q, { fhirpath }).survey).find((r) => r.type === 'begin repeat')).toMatchObject({ hint: 'One per line', 'label::French (fr)': 'Noms' });
  });

  it('says nothing when only the question itself was changed', () => {
    const { messages } = load(save(form(weight({ required: true, readOnly: true }), names())), (s) => { s[0].label = 'Mass'; delete s[0].required; delete s[0].read_only; s[3].label = 'Other names'; });
    expect(messages).toBe('');
  });

  it('keeps the name, the languages and the other columns of a unit list', () => {
    const { q } = load(save(form(weight())), (s, choices) => {
      s[1].type = 'select_one weight_units';
      for (const c of choices) Object.assign(c, { list_name: 'weight_units', 'label::French (fr)': 'fr ' + c.name, note: 'n' });
    });
    expect(save(q).choices).toMatchObject([{ list_name: 'weight_units', name: 'kg', 'label::French (fr)': 'fr kg', note: 'n' }, { list_name: 'weight_units', name: '[lb_av]', 'label::French (fr)': 'fr [lb_av]', note: 'n' }]);
  });

  it('does not start with a unit that left the list, nor offer a list made a text', () => {
    const file = save(form(weight({ initial: [{ valueQuantity: { value: 5, code: 'kg' } }] })));
    const { item, messages } = load(file, (_, choices) => { choices.shift(); });
    expect(item('w').initial).toEqual([{ valueQuantity: { value: 5 } }]);
    expect(messages).toMatch(/The unit "kg" that "w" starts with is not in its list any more/);
    expect(plain(load(file, (s) => { s[1].type = 'text'; }).item('w')).extension).toBeUndefined();
  });

  it('does not make a rule of a condition on the unit of a repeated quantity', () => {
    const { item, messages } = load(save(form(weight({ repeats: true }), text('t'))), (s) => { s.find(named('t')).relevant = "${w_unit} = 'kg'"; });
    expect(item('t').enableWhen).toBeUndefined();
    expect(messages).toMatch(/could not be converted/);
  });
});

describe('what the export writes for several answers is read back after an edit', () => {
  const rep = (type) => names({ type, repeats: true });
  /** The rule of `t` once `from` was replaced by `to` in its cell, with nothing kept beside it. */
  const edited = (items, from, to) => {
    const { item, messages } = load(save(form(...items)), (s) => { const r = s.find(named('t')); expect(r.relevant).toContain(from); r.relevant = r.relevant.split(from).join(to); });
    return { rules: item('t').enableWhen, behavior: item('t').enableBehavior, expression: item('t').extension?.find((e) => e.url === FHIR.enableWhenExpression)?.valueExpression.expression, messages };
  };

  it.each([
    ['integer', '>', { answerInteger: 3 }, '3', '4', { answerInteger: 4 }], ['integer', '!=', { answerInteger: 3 }, '3', '4', { answerInteger: 4 }], ['decimal', '<=', { answerDecimal: 3.5 }, '3.5', '4.5', { answerDecimal: 4.5 }],
    ['string', '=', { answerString: 'a' }, "'a'", "'b'", { answerString: 'b' }], ['string', '!=', { answerString: 'a' }, "'a'", "'b'", { answerString: 'b' }],
    ['date', '>=', { answerDate: '2020-01-01' }, '2020', '2021', { answerDate: '2021-01-01' }], ['boolean', '=', { answerBoolean: true }, 'yes', 'no', { answerBoolean: false }],
    ['reference', '=', { answerReference: { reference: 'Patient/1' } }, 'Patient/1', 'Patient/2', { answerReference: { reference: 'Patient/2' } }],
    ['integer', 'exists', { answerBoolean: true }, '> 0', '= 0', { answerBoolean: false }],
  ])('%s %s %j', (type, operator, answer, from, to, now) => {
    expect(edited([rep(type), text('t', when('n', operator, answer))], from, to).rules).toEqual([{ question: 'n', operator, ...now }]);
  });

  it.each([[false, '='], [false, '!='], [true, '='], [true, '!=']])('a quantity with its unit (repeats: %s) %s', (repeats, operator) => {
    const items = [weight({ repeats }), text('t', when('w', operator, { answerQuantity: { value: 5, code: 'kg' } }))];
    expect(edited(items, '5', '6').rules).toEqual([{ question: 'w', operator, answerQuantity: { value: 6, code: 'kg', system: UCUM } }]);
    expect(edited(items, "'kg'", "'[lb_av]'").rules).toEqual([{ question: 'w', operator, answerQuantity: { value: 5, code: '[lb_av]', system: UCUM } }]);
  });

  it.each(['any', 'all'])('several rules joined by %s', (enableBehavior) => {
    const rules = [{ question: 'n', operator: '!=', answerInteger: 3 }, { question: 'f', operator: '=', answerString: 'x' }, { question: 'w', operator: '=', answerQuantity: { value: 5, code: 'kg' } }];
    const { rules: now, behavior } = edited([rep('integer'), text('f'), weight(), text('t', { enableWhen: rules, enableBehavior })], "'x'", "'y'");
    expect(now).toEqual([rules[0], { ...rules[1], answerString: 'y' }, { ...rules[2], answerQuantity: { value: 5, code: 'kg', system: UCUM } }]);
    expect(behavior).toBe(enableBehavior);
  });

  it('one edited into something no rule can say is a FHIRPath', () => {
    const { rules, expression } = edited([rep('integer'), text('t', when('n', '>', { answerInteger: 3 }))], '3]) > 0', '3]) > 1');
    expect(rules).toBeUndefined();
    const at = (...values) => { const qr = { resourceType: 'QuestionnaireResponse', item: [{ linkId: 'n', answer: values.map((valueInteger) => ({ valueInteger })) }] }; return fhirpath.evaluate(qr, expression, { resource: qr }); };
    expect([at(4, 1), at(4, 5)]).toEqual([[false], [true]]);
  });

  it('a calculation and a constraint', () => {
    const calc = { linkId: 'c', text: 'C', type: 'decimal', readOnly: true, extension: [expr(FHIR.calculatedExpression, `${A('n')}.count()`)] };
    const { q, item } = load(save(form(names({ type: 'integer', extension: [{ url: FHIR.maxValue, valueInteger: 10 }] }), calc)), (s) => {
      s.find(named('c')).calculation += ' + 1';
      s.find(named('n')).constraint = '. <= 20';
    });
    const qr = (...values) => ({ resourceType: 'QuestionnaireResponse', item: [{ linkId: 'n', answer: values.map((valueInteger) => ({ valueInteger })) }] });
    const run = (e, r) => fhirpath.evaluate(r, e, { resource: r });
    expect(run(item('c').extension.find((e) => e.url === FHIR.calculatedExpression).valueExpression.expression, qr(1, 2))).toEqual([3]);
    const rule = item('n').extension.find((e) => e.url === FHIR.constraint).extension.find((e) => e.url === 'expression').valueString;
    expect([run(rule, qr(1, 20)), run(rule, qr(1, 21)), run(rule, { resourceType: 'QuestionnaireResponse' })]).toEqual([[true], [false], [true]]);
    expect(save(q).row('n').constraint).toBe('. <= 20');
  });
});

describe('units the form does not name by a code of a system', () => {
  const cups = ['cup', 'spoon'].map((display) => ({ url: FHIR.unitOption, valueCoding: { display } }));

  it('are read from the unit of the answer', () => {
    const { item } = load(save(form(weight({ extension: cups }), text('t'))), (s) => { s.find(named('t')).relevant = "${w} > 1 and ${w_unit} = 'cup'"; });
    const { expression } = item('t').extension.find((e) => e.url === FHIR.enableWhenExpression).valueExpression;
    const qr = { resourceType: 'QuestionnaireResponse', item: [{ linkId: 'w', answer: [{ valueQuantity: { value: 2, unit: 'cup' } }] }] };
    expect(fhirpath.evaluate(qr, expression, { resource: qr })).toEqual([true]);
  });

  it('have a rule with the unit as text', () => {
    const { item } = load(save(form(weight({ extension: cups }), text('t', when('w', '=', { answerQuantity: { value: 1, unit: 'cup' } })))), (s) => { const r = s.find(named('t')); r.relevant = r.relevant.replace('= 1', '= 2'); });
    expect(item('t').enableWhen).toEqual([{ question: 'w', operator: '=', answerQuantity: { value: 2, unit: 'cup' } }]);
  });

  it('stand once in the list when two have one code, and both come back', () => {
    const extension = ['ratio', 'count'].map((display) => ({ url: FHIR.unitOption, valueCoding: { code: '1', display } }));
    const file = save(form(weight({ extension })));
    expect(file.choices).toHaveLength(1);
    expect(file.issues.map((i) => i.message).join()).toMatch(/Two units of "w" have the same code/);
    expect(plain(load(file).item('w')).extension).toEqual(extension);
  });

  it('start a question that has no number yet', () => {
    const { item } = load(save(form(weight({ initial: [{ valueQuantity: { unit: 'pound', code: '[lb_av]', system: UCUM } }] }))), (s) => { s[1].default = 'kg'; });
    expect(item('w').initial).toEqual([{ valueQuantity: { unit: 'kilogram', code: 'kg', system: UCUM } }]);
  });
});

describe('a rule on the unit of a quantity ODK does not ask for', () => {
  const hidden = { url: FHIR.hidden, valueBoolean: true };
  const relevantOf = (quantity, unit, operator = '=') => save(form({ linkId: 'h', text: 'H', type: 'quantity', ...quantity }, text('t', when('h', operator, { answerQuantity: { value: 5, code: unit } }))));

  it('reads the unit a hidden one starts with', () => {
    const h = { extension: [hidden, ...unitOptions], initial: [{ valueQuantity: { value: 5, code: 'kg' } }] };
    expect(relevantOf(h, 'kg').row('t').relevant).toBe('${h} = 5');
    expect(relevantOf(h, '[lb_av]').row('t').relevant).toBe('false()');
    expect(relevantOf(h, '[lb_av]', '!=').row('t').relevant).toBe('true()');
    expect(relevantOf({ extension: [hidden], initial: [{ valueQuantity: { value: 5, unit: 'cm' } }] }, 'cm').row('t').relevant).toBe('${h} = 5');
    expect(relevantOf({ extension: [hidden, ...unitOptions] }, 'kg').row('t').relevant).toBe('false()');
  });

  it('is not written for a calculated one, and the report says so', () => {
    const { row, issues } = relevantOf({ readOnly: true, extension: [...unitOptions, expr(FHIR.calculatedExpression, '5')] }, 'kg');
    expect(row('t').relevant).toBeUndefined();
    const said = issues.map((i) => `${i.nodeId}: ${i.message}`).join('\n');
    expect(said).toMatch(/t: An enableWhen condition could not be written as relevant/);
    expect(said).toMatch(/h: ODK holds only the number of this hidden or calculated quantity/);
  });
});

it('a hidden number of the form is read as a number', () => {
  const { q } = load(save(form({ linkId: 'h', text: 'H', type: 'integer', initial: [{ valueInteger: 7 }], extension: [{ url: FHIR.hidden, valueBoolean: true }] }, text('t', when('h', '>', { answerInteger: 5 })))));
  expect(find(q.item, 't').enableWhen).toEqual([{ question: 'h', operator: '>', answerInteger: 5 }]);
});

describe('what one row cannot say', () => {
  const hidden = { url: FHIR.hidden, valueBoolean: true };
  const answerOption = ['a', 'b'].map((code) => ({ valueCoding: { code, display: code.toUpperCase() } }));

  it.each([
    ['a hidden repeating question', names({ extension: [hidden], initial: [{ valueString: 'a' }, { valueString: 'b' }] })],
    ['a hidden repeating question with limits', names({ required: true, type: 'integer', extension: [{ url: FHIR.minOccurs, valueInteger: 1 }, { url: FHIR.maxOccurs, valueInteger: 4 }, hidden] })],
    ['a hidden choice', { linkId: 'c', text: 'C', type: 'choice', answerOption, extension: [hidden] }],
    ['a hidden choice of several', { linkId: 'c', text: 'C', type: 'open-choice', repeats: true, answerOption, extension: [hidden] }],
  ])('comes back: %s', (_, item) => {
    const back = plain(load(save(form(item))).q.item)[0];
    expect(back).toEqual({ ...item, extension: expect.arrayContaining(item.extension) });
    expect(back.extension).toHaveLength(item.extension.length);
  });

  it('is gone when the row became another question', () => {
    const { item } = load(save(form(names({ extension: [hidden] }))), (s) => { s[0].type = 'integer'; delete s[0].fhir_type; });
    expect(plain(item('n'))).toEqual({ linkId: 'n', text: 'Names', type: 'integer' });
  });
});

describe('a condition of an edited file joins only what belongs together', () => {
  const read = (relevant, ...items) => load(save(form(...items, text('t'))), (s) => { s.at(-1).relevant = relevant; }).item('t');
  const pick = { linkId: 'c', text: 'C', type: 'choice', repeats: true, answerOption: ['a', 'b'].map((code) => ({ valueCoding: { code, display: code } })) };

  it('a number and a unit with `or` between them are two tests', () => {
    expect(read("${w} = 5 and ${w_unit} = 'kg'", weight()).enableWhen).toHaveLength(1);
    expect(read("${w} = 5 or ${w_unit} = 'kg'", weight()).enableWhen).toBeUndefined();
  });

  it('"any other answer" needs `or`', () => {
    const other = (op) => `(count(\${n}[. != '' and . != 'x']) > 0 ${op} count-non-empty(\${n}) = 0)`;
    expect(read(other('or'), names()).enableWhen).toEqual([{ question: 'n', operator: '!=', answerString: 'x' }]);
    expect(read(other('and'), names()).enableWhen ?? []).not.toContainEqual(expect.objectContaining({ operator: '!=' }));
  });

  it('another choice of several', () => {
    const rule = [{ question: 'c', operator: '!=', answerCoding: { code: 'a' } }];
    const other = (op, name = 'c', n = 1) => `not(selected(\${c}, 'a')) ${op} count-selected(\${${name}}) > ${n}`;
    expect(read(other('or'), pick).enableWhen).toEqual(rule);
    expect(read(other('and'), pick).enableWhen).toBeUndefined();
    expect(read(other('or', 'c', 2), pick).enableWhen).toBeUndefined();
    expect(read(other('or', 'd'), pick, { ...pick, linkId: 'd' }).enableWhen).toBeUndefined();
  });
});

describe('the unit of a quantity follows its number', () => {
  it('also when the number is required on a condition, and in a repeat', () => {
    const key = [{ url: 'key', valueId: 'k' }, { url: 'severity', valueCode: 'error' }, { url: 'human', valueString: 'Needed' }];
    for (const more of [{ required: true }, { repeats: true }, { extension: [...unitOptions, { url: FHIR.constraint, extension: [...key, { url: 'expression', valueString: `${A('w')}.exists()` }] }] }]) {
      expect(save(form(weight(more))).row('w_unit')).toMatchObject({ required: 'yes', relevant: "${w} != ''" });
    }
  });

  it('another condition of its own is not taken, one of the number is', () => {
    const own = load(save(form(weight(), text('f'))), (s) => { s.find(named('w_unit')).relevant = "${f} = 'x'"; });
    expect(own.messages).toMatch(/"w_unit" is the unit of "w" and is asked with its number: another relevant is not taken/);
    const number = load(save(form(weight(), text('f'))), (s) => { s.find(named('w')).relevant = "${f} = 'x'"; });
    expect(number.messages).not.toMatch(/w_unit/);
    expect(number.item('w').enableWhen).toEqual([{ question: 'f', operator: '=', answerString: 'x' }]);
  });
});

it('a repeat made a group leaves a question with one answer, and the report says so', () => {
  const { item, messages } = load(save(form(names())), (s) => { s[0].type = 'begin group'; s[2].type = 'end group'; });
  expect(messages).toMatch(/"n_entries" held the several answers of one question\. It is no repeat any more/);
  expect(item('n_entries')).toMatchObject({ type: 'group', item: [{ linkId: 'n', type: 'string' }] });
  expect(item('n').repeats).toBeUndefined();
});

it('a calculated question of several answers keeps all its starting values', () => {
  const initial = [{ valueString: 'x' }, { valueString: 'y' }];
  const { q } = load(save(form(names({ initial, readOnly: true, extension: [{ url: FHIR.hidden, valueBoolean: true }, expr(FHIR.calculatedExpression, "'q'")] }))));
  expect(find(q.item, 'n')).toMatchObject({ repeats: true, initial });
});

it('the compatibility report says that ODK does not hold the limits of a multiple choice from a value set in the form', async () => {
  const { XLSFormCompatValidator } = await import('../js/fhir/validators/xlsform-compat.js');
  const v = new XLSFormCompatValidator();
  v.enabled = true;
  const limits = [FHIR.minOccurs, FHIR.maxOccurs].map((url) => ({ url, valueInteger: 2 }));
  const contained = [{ resourceType: 'ValueSet', id: 'v', status: 'active', compose: { include: [{ system: 'http://s', concept: [{ code: 'a' }] }] } }];
  const said = (await v._run({ ...form({ linkId: 'c', text: 'C', type: 'choice', repeats: true, answerValueSet: '#v', extension: limits }), contained }, [], {})).map((i) => i.message).join('\n');
  expect(said).toMatch(/questionnaire-minOccurs" is not used by ODK/);
});

describe('a variable of the form', () => {
  const variable = (name, expression) => ({ url: FHIR.variable, valueExpression: { name, language: 'text/fhirpath', expression } });
  const withVariable = (expression) => ({ ...form(names({ type: 'integer' }), text('t', { extension: [expr(FHIR.enableWhenExpression, '%v > 1')] })), extension: [variable('v', expression)] });

  it('that reads one of several answers is not computed by ODK; the file keeps it, and nothing reads it there', () => {
    const q = withVariable(`${A('n')}.first().valueInteger`);
    const file = save(q);
    expect(file.row('v').calculation).toBe("''");
    expect(file.issues.map((i) => i.message)).toContain('ODK cannot compute the variable "v"; the file keeps it for the import back.');
    expect(file.row('t').relevant).toBeUndefined();
    const back = load(file).q;
    expect(back.extension.filter((e) => e.url === FHIR.variable)).toEqual(q.extension);
    expect(plain(back.item)).toEqual(q.item);
  });

  it('that adds the answers up is computed', () => {
    const { row } = save(withVariable(`${A('n')}.valueInteger.sum()`));
    expect(row('v').calculation).toMatch(/sum\(\$\{n\}\)/);
    expect(row('t').relevant).toMatch(/\$\{v\}/);
  });
});

describe('a unit that cannot be chosen is not asked for', () => {
  const five = [{ valueQuantity: { value: 5 } }];
  it.each([
    ['a read-only quantity', [weight({ readOnly: true, initial: five })]],
    ['a read-only group', [{ linkId: 'g', text: 'G', type: 'group', readOnly: true, item: [weight({ initial: five })] }]],
    ['a quantity locked on a condition', [weight({ initial: five, _readOnly: { extension: [expr(FHIR.cqfExpression, 'true')] } })]],
  ])('%s', (_, items) => {
    expect(save(form(...items)).row('w_unit').required).toBeUndefined();
  });

  it.each([
    ['beside a read-only question', [text('f', { readOnly: true }), weight({ initial: five })]],
    ['under a read-only question', [text('f', { readOnly: true, item: [weight({ initial: five })] })]],
    ['locked with its unit', [weight({ readOnly: true, initial: [{ valueQuantity: { value: 5, code: 'kg', system: UCUM } }] })]],
    ['locked on a condition, without a number', [weight({ _readOnly: { extension: [expr(FHIR.cqfExpression, 'true')] } })]],
  ])('it still is: %s', (_, items) => {
    expect(save(form(...items)).row('w_unit').required).toBe('yes');
  });
});

it('a read-only question keeps its read-only condition', () => {
  const item = text('f', { readOnly: true, _readOnly: { extension: [expr(FHIR.cqfExpression, "1 = 1")] } });
  const file = save(form(item));
  expect(file.row('f').read_only).toBe('yes');
  expect(plain(load(file).q.item)).toEqual([item]);
  expect(load(file, (s) => { delete s[0].read_only; }).item('f').readOnly).not.toBe(true);
});

it('a calculated web address keeps its type', () => {
  const { item } = load(save(form({ linkId: 'u', text: 'U', type: 'url', readOnly: true, extension: [{ url: FHIR.hidden, valueBoolean: true }, expr(FHIR.calculatedExpression, "'http://x'")] })));
  expect(item('u').type).toBe('url');
});

it('an initial value no cell holds is kept, and the report says so', () => {
  const initial = [{ valueAttachment: { url: 'http://x' } }];
  const file = save(form({ linkId: 'a', text: 'A', type: 'attachment', initial }));
  expect(file.issues.map((i) => i.message)).toContain('XLSForm cannot hold an initial value of this type; the file keeps it for the import back.');
  expect(load(file).item('a').initial).toEqual(initial);
});

describe('what is written as a repeat, and with how many entries', () => {
  const occurs = (min, max) => ({ extension: [{ url: FHIR.minOccurs, valueInteger: min }, { url: FHIR.maxOccurs, valueInteger: max }] });
  it.each([[1, 1, '1'], [100, 100, '100'], [0, 0, undefined], [101, 101, undefined], [2, 3, undefined]])('min %i, max %i', (min, max, count) => {
    expect(save(form(names(occurs(min, max)))).row('n_entries').repeat_count).toBe(count);
  });

  it.each([
    ['a computed question', names({ readOnly: true, extension: [expr(FHIR.calculatedExpression, "'x'")] })],
    ['a question hidden the SDC way', names({ extension: [{ url: FHIR.hiddenSdc, valueBoolean: true }] })],
    ['a multiple choice', { linkId: 'n', text: 'N', type: 'choice', repeats: true, answerOption: [{ valueCoding: { code: 'a' } }] }],
  ])('%s is none', (_, item) => {
    expect(save(form(item)).row('n_entries')).toBeUndefined();
  });

  it('a note put in the place of the question makes it a group', () => {
    const { messages } = load(save(form(names())), (s) => { s[1].type = 'note'; });
    expect(messages).toMatch(/"n_entries" held the answers of one question\. It holds something else now/);
  });
});

describe('a second import and export says the same', () => {
  const again = (file, edit) => { const { q } = load(file, edit); return { q, ...save(q) }; };

  it.each([
    "count(${n}[. = 'x']) = 0", "not(count(${n}[. = 'x']) > 0)", "count(${n}[. = 'x']) > 1",
  ])('a condition on the number of answers: %s', (relevant) => {
    const plainly = again(save(form(names(), text('t'))), (s) => { s.at(-1).relevant = relevant; });
    expect(plainly.row('t').relevant).toBe(relevant);
    const inside = again(save(form({ linkId: 'g', text: 'G', type: 'group', repeats: true, item: [names(), text('t')] })), (s) => { s.find(named('t')).relevant = relevant; });
    expect(inside.row('t').relevant).toBe(relevant);
    expect(again(save(form(names(), text('t'))), (s) => { s.at(-1).required = relevant; }).row('t').required).toBe(relevant);
  });

  it.each(['abc', '201'])('limits set in the builder take the place of repeat_count "%s", which was never applied', (count) => {
    const { q } = load(save(form(names())), (s) => { s[0].repeat_count = count; });
    const limits = [{ url: FHIR.minOccurs, valueInteger: 1 }, { url: FHIR.maxOccurs, valueInteger: 5 }];
    expect(save(q).row('n_entries').repeat_count).toBe(count);
    find(q.item, 'n').extension.push(...limits);
    const file = save(q);
    expect(file.row('n_entries').repeat_count).toBeUndefined();
    expect(plain(load(file).q.item)[0].extension).toEqual(limits);
  });

  it.each([['required', ''], ['hint', 'both'], ['appearance', 'minimal']])('the %s cell changed in the unit row, also to what the number says', (column, value) => {
    const file = again(save(form(weight({ required: undefined }))), (s) => { s[0][column] = value; s[1][column] = value; });
    expect(file.row('w_unit')[column] ?? '').toBe(value);
  });
});

it('a quantity copied in the workbook with its unit row is a quantity', () => {
  const { item, messages } = load(save(form(weight())), (s) => { s.push({ ...s[0], name: 'w2' }, { ...s[1], name: 'w2_unit', relevant: "${w2} != ''" }); });
  expect(item('w2')).toMatchObject({ type: 'quantity' });
  expect(item('w2').extension.filter((e) => e.url === FHIR.unitOption)).toEqual(unitOptions);
  expect(item('w2_unit')).toBeUndefined();
  expect(messages).not.toMatch(/w2_unit/);
});

it('translations of a unit list that a question uses too are its translations', () => {
  const { q } = load(save(form(weight())), (s, c) => { s.push({ type: 'select_one w_units', name: 'c', label: 'C' }); c.forEach((r) => { r['label::French (fr)'] = `${r.name} fr`; }); });
  for (const o of find(q.item, 'c').answerOption) delete o._valueCoding;
  expect(save(q).choices.map((r) => r['label::French (fr)'])).toEqual([undefined, undefined]);
});

describe('what the file cannot say in its cells is kept or said', () => {
  const computed = { linkId: 'w', text: 'W', type: 'quantity', readOnly: true, extension: [...unitOptions, expr(FHIR.calculatedExpression, '5')] };

  it('rules ODK cannot check come back while the cell stays empty', () => {
    const rules = { enableWhen: [...when('w', '=', { answerQuantity: { value: 5, code: 'kg', system: UCUM } }).enableWhen, ...when('f', '=', { answerString: 'x' }).enableWhen], enableBehavior: 'all' };
    const file = save(form(text('f'), computed, text('t', rules)));
    expect(file.row('t').relevant).toBeUndefined();
    expect(load(file).item('t')).toMatchObject(rules);
    expect(load(file, (s) => { s.at(-1).relevant = "${f} = 'y'"; }).item('t').enableWhen).toEqual([{ question: 'f', operator: '=', answerString: 'y' }]);
  });

  it('a hidden choice stays hidden when its list is renamed, and the import says it', () => {
    const file = save(form({ linkId: 'c', text: 'C', type: 'choice', extension: [{ url: FHIR.hidden, valueBoolean: true }], answerOption: [{ valueCoding: { code: 'a' } }] }));
    const { item, messages } = load(file, (s, c) => { s[0].type = 'select_one other'; c[0].list_name = 'other'; });
    expect(item('c').extension).toContainEqual({ url: FHIR.hidden, valueBoolean: true });
    expect(messages).toMatch(/ODK shows "c", but it is hidden in the builder and stays hidden here; clear its fhir_item cell to show it/);
    expect((load(file, (s) => { delete s[0].fhir_item; }).item('c').extension ?? []).some((e) => e.url === FHIR.hidden)).toBe(false);
  });

  it('a rule without the system of its unit stays as it is', () => {
    const rule = when('w', '=', { answerQuantity: { value: 5, unit: 'kg' } });
    expect(load(save(form(weight(), text('t', rule)))).item('t').enableWhen).toEqual(rule.enableWhen);
  });

  it.each([
    ['boolean', { answerBoolean: true }, 'text'], ['date', { answerDate: '2020-01-01' }, 'integer'], ['time', { answerTime: '10:00:00' }, 'decimal'],
  ])('a rule on a %s question does not outlive its type', (type, answer, now) => {
    const file = save(form({ linkId: 'a', text: 'A', type }, text('t', { ...when('a', '=', answer), extension: [expr(FHIR.enableWhenExpression, "1 = 1")] })));
    expect(load(file).item('t').enableWhen).toEqual(when('a', '=', answer).enableWhen);
    const { item } = load(file, (s) => { s[0].type = now; delete s[0].fhir_type; });
    expect(JSON.stringify(item('t').enableWhen ?? '')).not.toContain(Object.keys(answer)[0]);
  });
});

describe('a number of entries typed in the file', () => {
  const typed = (count, more = {}) => load(save(form(text('f', { type: 'integer' }), names())), (s) => { Object.assign(s[1], { repeat_count: count }); Object.assign(s[2], more); });
  it.each(['3', '${f}'])('%s makes the question required, which the file does not say back', (count) => {
    const { q, item } = typed(count);
    expect(item('n').required).toBe(true);
    expect(save(q).row('n')).not.toHaveProperty('required');
    expect(save(q).row('n_entries').repeat_count).toBe(count);
  });

  it('is kept but not applied beside a required on a condition', () => {
    const { item, messages, q } = typed('3', { required: '${f} > 1' });
    expect(item('n').extension.some((e) => e.url === FHIR.minOccurs)).toBe(false);
    expect(messages).toMatch(/repeat_count "3" is kept but not applied/);
    expect(save(q).row('n_entries').repeat_count).toBe('3');
  });
});

it('a blank entry and a blank unit are no rule', () => {
  const read = (relevant, ...items) => load(save(form(...items, text('t'))), (s) => { s.at(-1).relevant = relevant; }).item('t');
  for (const blank of ["count(${n}[. = '']) > 0", "count(${n}[not('' != .)]) > 0"]) expect(plain(read(blank, names()))).toEqual(text('t'));
  expect(JSON.stringify(read("count(${n}[not(. = '')]) > 1", names()))).toContain('enableWhenExpression');
  expect(read("${w} = 5 and ${w_unit} = ''", weight()).enableWhen).toBeUndefined();
});

it('a list only a unit uses keeps the translations of the file, also when a question had the same list', () => {
  const file = save(form(weight()));
  const { q } = load(file, (s, c) => { s.push({ type: 'select_one w_units', name: 'c', label: 'C' }); c.forEach((r) => { r['label::French (fr)'] = `${r.name} fr`; }); });
  const { row, choices } = save(q);
  const of = (name) => choices.filter((r) => r.list_name === row(name).type.split(' ')[1]).map((r) => r['label::French (fr)']);
  expect(of('w_unit')).toEqual(['kg fr', '[lb_av] fr']);
  expect(of('c')).toEqual(['kg fr', '[lb_av] fr']);
});

it('a variable whose name XLSForm does not accept is renamed in the file and comes back', () => {
  const variable = (name, expression) => ({ url: FHIR.variable, valueExpression: { name, language: 'text/fhirpath', expression } });
  const extension = [variable('1st', '%patient.name'), variable('2nd', '1 + 1')];
  const file = save({ ...form(text('t')), extension });
  expect(file.survey.slice(0, 2).map((r) => r.name)).toEqual(['q_1st', 'q_2nd']);
  expect(load(file).q.extension.filter((e) => e.url === FHIR.variable)).toEqual(extension);
});

it('the unit row of a locked quantity is taken without a mark too', () => {
  const file = save(form(weight({ readOnly: true, initial: [{ valueQuantity: { value: 5 } }] })));
  const { messages, item } = load(file, (s) => { delete s[1].fhir_item; });
  expect(messages).toBe('');
  expect(item('w_unit')).toBeUndefined();
});
