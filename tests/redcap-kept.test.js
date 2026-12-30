// What REDCap cannot say comes back from the original stored in the dictionary, and an edit made in REDCap wins over it.
import { readFileSync, readdirSync } from 'node:fs';
import { describe, it, expect } from 'vitest';
import { loadFhirpath } from './helpers/fhirpath-node.js';
import { validateCSV } from '../js/fhir/converters/redcap/validate.js';
import { redcap as evaluated } from './helpers/redcap-eval.js';
import { parseCSV } from '../js/fhir/converters/redcap/parse-csv.js';
import { toFHIR } from '../js/fhir/converters/redcap/to-fhir.js';
import { fromFHIR } from '../js/fhir/converters/redcap/from-fhir.js';
import { REDCapCompatValidator } from '../js/fhir/validators/redcap-compat.js';
import { FHIR } from '../js/fhir/urls/fhir.js';
import { APP_URL } from '../js/fhir/urls/app.js';

loadFhirpath();
/** REDCap logic for some answers, the same whether a blank counts as zero or not. */
const redcap = (logic, fields) => { const [zero, none] = ['zero', 'none'].map((blank) => evaluated(logic, fields, { blank, today: '2020-01-01' })); expect(none).toEqual(zero); return zero; };
const E = (url, key, value) => ({ url, [`value${key}`]: value });
const code = (c, display = c, system) => ({ valueCoding: { ...(system ? { system } : {}), code: c, display } });
const quest = (...item) => ({ resourceType: 'Questionnaire', title: 'T', status: 'draft', item });
const text = (linkId, more) => ({ linkId, text: linkId, type: 'string', ...more });
const formula = (url, expression) => ({ url, valueExpression: { language: 'text/fhirpath', expression } });
const A = (id, value = 'value') => `%resource.repeat(item).where(linkId='${id}').answer.${value}`;
const mg = { system: 'http://unitsofmeasure.org', code: 'mg', display: 'mg' };
const g = { system: 'http://unitsofmeasure.org', code: 'g', display: 'gram' };
const rule = (expression, human = 'Too much') => ({ url: FHIR.constraint, extension: [{ url: 'key', valueId: 'k1' }, { url: 'severity', valueCode: 'error' }, { url: 'human', valueString: human }, { url: 'expression', valueString: expression }] });

const all = (items) => (items ?? []).flatMap((i) => [i, ...all(i.item)]);
const find = (q, id) => all(q.item).find((i) => i.linkId === id);
const rowsOf = (q) => parseCSV(fromFHIR(q, { embedOriginal: true }));
const plainRows = (q) => parseCSV(fromFHIR(q));
const rowOf = (rows, name) => rows.find((r) => r.variable === name);
/** Out to REDCap, `edit(rows)` there, and back. */
function trip(q, edit = () => {}) {
  const rows = rowsOf(q);
  const next = edit(rows) ?? rows;
  const issues = [];
  return { q: toFHIR(next, { title: q.title, issues }), issues, rows: next };
}
const same = (q) => { const { q: again, issues } = trip(q); expect(issues).toEqual([]); expect(again).toEqual(q); return again; };

describe('a questionnaire comes back whole', () => {
  it.each([
    ['ids REDCap takes no field name from', quest(text('/29463-7/x'), text('B.1', { enableWhen: [{ question: '/29463-7/x', operator: 'exists', answerBoolean: true }], enableBehavior: 'all' }))],
    ['questions of no group between groups', quest(text('a'), { linkId: 'g', text: 'G', type: 'group', item: [text('b')] }, text('c'), text('d'))],
    ['deep groups, a question after a section', quest({ linkId: 'f', text: 'F', type: 'group', item: [text('a'), { linkId: 's', text: 'S', type: 'group', item: [text('b'), { linkId: 'deep', text: 'D', type: 'group', prefix: '1', item: [text('c'), text('d')] }] }, text('e')] })],
    ['questions below an answer', quest({ linkId: 'f', text: 'F', type: 'group', item: [text('a', { item: [text('b'), { linkId: 'n', text: 'N', type: 'group', item: [text('c')] }] }), text('d')] })],
    ['a group with its own condition, hidden and read-only', quest(text('a'), { linkId: 'g', text: 'G', type: 'group', readOnly: true, enableWhen: [{ question: 'a', operator: '=', answerString: 'x' }], extension: [E(FHIR.hidden, 'Boolean', true)], item: [text('b', { readOnly: true }), text('c', { enableWhen: [{ question: 'b', operator: '=', answerString: 'y' }] })] })],
    ['plain options', quest({ ...text('a'), type: 'choice', answerOption: [{ valueInteger: 1 }, { valueInteger: 2, initialSelected: true }] }, { ...text('b'), type: 'choice', answerOption: [{ valueString: 'yes' }, { valueString: 'no' }] }, { ...text('c'), type: 'choice', answerOption: [{ valueDate: '2020-01-01' }] })],
    ['code systems, scores and translations of options', quest({ ...text('a'), type: 'choice', answerOption: [{ ...code('1', 'One', 'http://s'), extension: [E(FHIR.itemWeight, 'Decimal', 3)] }, { valueCoding: { code: '2', display: 'Two', _display: { extension: [{ url: FHIR.translation, extension: [{ url: 'lang', valueCode: 'de' }, { url: 'content', valueString: 'Zwei' }] }] } } }] })],
    ['a url, a reference, an attachment', quest(text('a', { type: 'url' }), text('b', { type: 'reference' }), text('c', { type: 'attachment' }))],
    ['a repeating text', quest(text('a', { repeats: true }))],
    ['a question without its text', quest({ linkId: 'a', type: 'string' })],
    ['the settings of the questionnaire', { ...quest(text('a')), url: 'http://q', version: '2', publisher: 'P', extension: [E('http://e', 'String', 'x')], code: [{ code: 'c' }] }],
    ['an expression REDCap has no words for', quest(text('a'), { ...text('b'), type: 'decimal', readOnly: true, extension: [formula(FHIR.calculatedExpression, `${A('a')}.matches('x').toInteger()`)] })],
    ['a result that may be typed over', quest({ ...text('a'), type: 'integer' }, { ...text('b'), type: 'integer', extension: [formula(FHIR.calculatedExpression, `${A('a')} + 1`)] })],
    ['free answers with their own label', quest({ ...text('a'), type: 'open-choice', answerOption: [code('1', 'One')], extension: [E(FHIR.openLabel, 'String', 'Something else')] }, text('b', { enableWhen: [{ question: 'a', operator: '=', answerString: 'typed' }], enableBehavior: 'all' }))],
    ['a quantity with several units', quest({ ...text('a'), type: 'quantity', initial: [{ valueQuantity: { value: 5, unit: 'gram', system: g.system, code: 'g' } }], extension: [E(FHIR.unitOption, 'Coding', mg), E(FHIR.unitOption, 'Coding', g)] }, text('b', { enableWhen: [{ question: 'a', operator: '=', answerQuantity: { value: 5, unit: 'gram', system: g.system, code: 'g' } }], enableBehavior: 'all' }))],
    ['a quantity with one unit and a help text', quest({ ...text('a'), type: 'quantity', extension: [E(FHIR.unit, 'Coding', mg)], item: [{ linkId: 'a-help', type: 'display', text: 'Dry weight', extension: [{ url: FHIR.itemControl, valueCodeableConcept: { coding: [{ system: 'http://hl7.org/fhir/questionnaire-item-control', code: 'help' }] } }] }] })],
    ['rules', quest({ ...text('a'), type: 'integer', extension: [rule(`${A('a')} < 10`)] }, text('b', { extension: [E(FHIR.minLength, 'Integer', 3)] }))],
  ])('%s', (name, q) => {
    const again = same(q);
    expect(fromFHIR(again)).toBe(fromFHIR(q));
  });

  const samples = readdirSync('sampledata').filter((f) => f.endsWith('.fhir.json'));
  it.each(samples)('%s comes back as it was, from a valid dictionary', (file) => {
    const q = JSON.parse(readFileSync(`sampledata/${file}`, 'utf8'));
    const rows = rowsOf(q);
    expect(validateCSV(rows).filter((i) => i.severity === 'error')).toEqual([]);
    expect(Math.max(...rows.map((r) => r.annotation.length))).toBeLessThan(32767);
    same(q);
  });
  it.each(samples)('%s can be read without the original too, and gives a valid dictionary again', (file) => {
    const again = toFHIR(plainRows(JSON.parse(readFileSync(`sampledata/${file}`, 'utf8'))));
    expect(validateCSV(plainRows(again)).filter((i) => i.severity === 'error')).toEqual([]);
  });

  it('a form that came from REDCap goes back without anything of ours in it', () => {
    const csv = 'Variable / Field Name,Form Name,Field Type,Field Label,Field Annotation,Branching Logic\na,f,text,A,@HIDDEN,\nb,f,notes,B,,[a] = 1';
    const q = toFHIR(parseCSV(csv), { title: 'x' });
    expect(rowsOf(q).map((r) => r.annotation)).toEqual(['@HIDDEN', '']);
    find(q, 'a').extension.reverse(); // the builder writes extensions in an order of its own,
    delete find(q, 'b').enableBehavior; // and nothing about how one condition is joined
    expect(rowsOf(q).map((r) => r.annotation)).toEqual(['@HIDDEN', '']);
    find(q, 'a').prefix = '1.';
    expect(rowsOf(q)[0].annotation).toContain('@FHIR-ORIGINAL');
  });
  it('is stored on the first field, with a mark on the last one, and on request only', () => {
    const q = quest(text('a'), text('b', { prefix: '1.' }), text('c'));
    expect(rowsOf(q).map((r) => r.annotation.slice(0, 16))).toEqual(['@FHIR-ORIGINAL="', '', '@FHIR-ORIGINAL="']);
    expect(fromFHIR(q)).not.toContain('FHIR-ORIGINAL');
  });
  it('a long one goes on in the next fields; without room for it the report says so', async () => {
    const noise = Array.from({ length: 60000 }, (_, i) => String.fromCharCode(33 + ((i * 7919 + (i * i) % 104729) % 90))).join('');
    const q = (n) => ({ ...quest(...Array.from({ length: n }, (_, i) => text(`f${i}`))), contained: [{ resourceType: 'ValueSet', id: 'v', description: noise }] });
    const report = async (of) => (await new REDCapCompatValidator()._run(of)).map((i) => i.message).join();
    expect(Math.max(...rowsOf(q(9)).map((r) => r.annotation.length))).toBeLessThan(32767);
    same(q(9));
    expect(await report(q(9))).not.toMatch(/too long/);
    expect(rowsOf(q(1))[0].annotation).toBe('');
    expect(await report(q(1))).toMatch(/too long/);
  });
  it.each([
    ['cut', (a) => a.slice(0, 200)],
    ['changed', (a) => a.replace(/:[A-Za-z0-9+/]{40}/, ':')],
    ['cut in the middle of the tag', (a) => a.slice(0, 16)],
  ])('a stored original that was %s is reported, and the fields are read', (_, damage) => {
    const { q: again, issues } = trip(quest(text('a', { type: 'url' }), text('b')), (rows) => { rows[0].annotation = damage(rows[0].annotation); });
    expect([again.item[0].item.map((i) => i.type), issues.map((i) => i.message).join()]).toEqual([['string', 'string'], expect.stringMatching(/damaged/)]);
    expect(JSON.stringify(again)).not.toContain('FHIR-ORIG');
  });
  it('a program that writes line ends, blanks or form names another way has not edited the file', () => {
    const q = quest({ linkId: 'f', text: 'Übung & Sport', type: 'group', item: [text('a', { text: 'one\ntwo', required: true })] });
    expect(trip(q, (rows) => { rows[0].fieldLabel = 'one\r\ntwo'; rows[0].required = '1'; rows[0].form = 'übung_sport'; }).q).toEqual(q);
  });
});

describe('fields beside a question work in REDCap', () => {
  it('a free answer is asked for once "Other" is chosen', () => {
    const rows = plainRows(quest({ ...text('a'), type: 'open-choice', required: true, answerOption: [code('1', 'One'), code('other', 'Another')] }, { ...text('k'), type: 'open-choice', repeats: true, answerOption: [code('1', 'One')] }));
    expect(rowOf(rows, 'a').choices).toBe('1, One | other, Another | other_2, Other');
    const other = rowOf(rows, 'a_other');
    expect([other.fieldType, redcap(other.branchingLogic, { a: 'other_2' }), redcap(other.branchingLogic, { a: 'other' }), redcap(other.branchingLogic, {})]).toEqual(['text', true, false, false]);
    const many = rowOf(rows, 'k_other').branchingLogic;
    expect([redcap(many, { 'k(other)': '1' }), redcap(many, { 'k(1)': '1' })]).toEqual([true, false]);
  });
  it('the unit is a dropdown, and a condition on a quantity reads both', () => {
    const q = quest({ ...text('a'), type: 'quantity', extension: [E(FHIR.unitOption, 'Coding', mg), E(FHIR.unitOption, 'Coding', g)] }, text('b', { enableWhen: [{ question: 'a', operator: '=', answerQuantity: { value: 5, code: 'g', system: g.system } }] }));
    const rows = plainRows(q);
    expect([rowOf(rows, 'a').textValidation, rowOf(rows, 'a_unit').fieldType, rowOf(rows, 'a_unit').choices]).toEqual(['number', 'dropdown', 'mg, mg | g, gram']);
    const logic = rowOf(rows, 'b').branchingLogic;
    expect([redcap(logic, { a: '5', a_unit: 'g' }), redcap(logic, { a: '5', a_unit: 'mg' }), redcap(logic, { a: '6', a_unit: 'g' })]).toEqual([true, false, false]);
  });
  it('a broken rule shows its warning', () => {
    const rows = plainRows(quest(text('x'), { ...text('a'), type: 'integer', enableWhen: [{ question: 'x', operator: '=', answerString: 'on' }], extension: [rule(`${A('a')} < 10`)] }, text('b', { extension: [E(FHIR.minLength, 'Integer', 3)] })));
    const [check, short] = ['a_check', 'b_check'].map((n) => rowOf(rows, n));
    expect([check.fieldType, check.fieldLabel]).toEqual(['descriptive', 'Too much']);
    expect([{ x: 'on', a: '12' }, { x: 'on', a: '9' }, { x: 'on' }, { a: '12' }].map((f) => redcap(check.branchingLogic, f))).toEqual([true, false, true, false]); // no result is a broken rule in the builder too
    expect([{ b: 'ab' }, { b: 'abc' }, {}].map((f) => redcap(short.branchingLogic, f))).toEqual([true, false, false]);
  });
  it('rows of a matrix stay together', () => {
    const m = (id) => ({ ...text(id), type: 'choice', answerOption: [code('1', 'One')], extension: [E(`${APP_URL.redcapNs}matrix-group`, 'String', 'm'), rule(`${A(id)}.exists()`)] });
    const rows = plainRows(quest(m('a'), m('b'), text('c')));
    expect(rows.slice(0, 2).map((r) => r.variable)).toEqual(['a', 'b']);
  });
  it('a calculation reads the number of a quantity', () => {
    const rows = plainRows(quest({ ...text('a'), type: 'quantity' }, { ...text('b'), type: 'decimal', readOnly: true, extension: [formula(FHIR.calculatedExpression, `${A('a')}.value * 2`)] }));
    expect(redcap(rowOf(rows, 'b').choices, { a: '4' })).toBe(8);
  });
});

describe('what was changed in REDCap wins', () => {
  const edit = (q, name, change) => trip(q, (rows) => { Object.assign(rowOf(rows, name), typeof change === 'function' ? change(rowOf(rows, name)) : change); });
  it('another type of field drops the settings of the old one, and keeps what is true of any', () => {
    const q = quest(text('a', { type: 'url', prefix: '1.', maxLength: 20 }));
    const a = find(edit(q, 'a', { fieldType: 'yesno' }).q, 'a');
    expect([a.type, a.prefix, a.maxLength]).toEqual(['boolean', '1.', undefined]);
  });
  it('a new option is a new option, a renamed one loses its translation and keeps its score', () => {
    const option = { valueCoding: { system: 'http://s', code: '1', display: 'One', _display: { extension: [] } }, extension: [E(FHIR.itemWeight, 'Decimal', 3)] };
    const a = find(edit(quest({ ...text('a'), type: 'choice', answerOption: [option, code('2', 'Two')] }), 'a', { choices: '1, First | 2, Two | 3, Three' }).q, 'a');
    expect(a.answerOption.map((o) => o.valueCoding.display)).toEqual(['First', 'Two', 'Three']);
    expect(a.answerOption[0].valueCoding._display).toBeUndefined();
    expect(a.answerOption[0].extension).toEqual(option.extension);
  });
  it('plain options that got a label of their own are codes', () => {
    const q = quest({ ...text('a'), type: 'choice', answerOption: [{ valueInteger: 1 }, { valueInteger: 2 }] });
    expect(find(edit(q, 'a', { choices: '1, 1 | 2, 2 | 3, 3' }).q, 'a').answerOption).toEqual([{ valueInteger: 1 }, { valueInteger: 2 }, { valueInteger: 3 }]);
    expect(find(edit(q, 'a', { choices: '1, 1 | 2, Two' }).q, 'a').answerOption[1]).toEqual(code('2', 'Two'));
  });
  it('an edited formula or condition is read, not the kept one', () => {
    const q = quest({ ...text('a'), type: 'integer' }, { ...text('b'), type: 'decimal', readOnly: true, extension: [formula(FHIR.calculatedExpression, `${A('a')} + 1.0`), formula(FHIR.enableWhenExpression, `(${A('a')} > 5).not()`)] });
    expect(find(trip(q).q, 'b').extension.find((e) => e.url === FHIR.calculatedExpression).valueExpression.expression).toBe(`${A('a')} + 1.0`);
    const b = find(edit(q, 'b', { choices: '[a] + 7', branchingLogic: '[a] = 3' }).q, 'b');
    expect(b.extension.find((e) => e.url === FHIR.calculatedExpression).valueExpression.expression).toContain('7');
    expect([b.enableWhen, b.extension.some((e) => e.url === FHIR.enableWhenExpression)]).toEqual([[{ question: 'a', operator: '=', answerInteger: 3 }], false]);
  });
  it('the condition of a group stays on its fields once one of them has another', () => {
    const q = quest(text('a'), { linkId: 'grp', text: 'G', type: 'group', enableWhen: [{ question: 'a', operator: '=', answerString: 'x' }], item: [text('b'), text('c')] });
    expect(find(trip(q).q, 'grp').enableWhen).toHaveLength(1);
    const { q: again } = edit(q, 'c', { branchingLogic: '' });
    expect([find(again, 'grp').enableWhen, find(again, 'b').enableWhen?.length, find(again, 'c').enableWhen]).toEqual([undefined, 1, undefined]);
  });
  it('a field that is no longer hidden shows its group', () => {
    const q = quest(text('a'), { linkId: 'grp', text: 'G', type: 'group', extension: [E(FHIR.hidden, 'Boolean', true)], item: [text('b'), text('c')] });
    const { q: again } = edit(q, 'c', (r) => ({ annotation: r.annotation.replace('@HIDDEN', '') }));
    const hidden = (id) => !!find(again, id).extension?.some((e) => e.url === FHIR.hidden);
    expect(['grp', 'b', 'c'].map(hidden)).toEqual([false, true, false]);
  });
  it('a renamed field has its new name everywhere, not the kept id', () => {
    const q = quest(text('B.1'), text('c', { enableWhen: [{ question: 'B.1', operator: '=', answerString: 'x' }] }));
    const { q: again } = trip(q, (rows) => { const name = rows[0].variable; rows[0].variable = 'weight'; for (const r of rows) r.branchingLogic = r.branchingLogic.replace(`[${name}]`, '[weight]'); });
    expect([find(again, 'B.1'), find(again, 'weight')?.type, find(again, 'c').enableWhen[0].question]).toEqual([undefined, 'string', 'weight']);
  });
  it('a field added to a section stays in it, one moved out leaves the deep group', () => {
    const q = quest({ linkId: 'f', text: 'F', type: 'group', item: [{ linkId: 's', text: 'S', type: 'group', item: [text('a'), { linkId: 'deep', text: 'D', type: 'group', item: [text('b'), text('c')] }] }] });
    const added = trip(q, (rows) => { rows.splice(2, 0, { ...rows[2], variable: 'n', fieldLabel: 'n', annotation: '' }); }).q;
    expect(find(added, 'deep').item.map((i) => i.linkId)).toEqual(['b', 'n', 'c']);
    const moved = trip(q, (rows) => [rows[1], rows[0], rows[2]]).q;
    expect(all(moved.item).filter((i) => i.type !== 'group').map((i) => i.linkId).sort()).toEqual(['a', 'b', 'c']);
  });
  it('a companion that was changed is a field of its own', () => {
    const q = quest({ ...text('a'), type: 'open-choice', answerOption: [code('1', 'One')] });
    const { q: again } = edit(q, 'a_other', { fieldType: 'notes' });
    expect([find(again, 'a').type, find(again, 'a').answerOption.length, find(again, 'a_other').type]).toEqual(['choice', 2, 'text']);
    const gone = trip(q, (rows) => rows.filter((r) => r.variable !== 'a_other')).q;
    expect([find(gone, 'a').type, find(gone, 'a').answerOption.length]).toEqual(['choice', 2]);
  });
  it('units edited in the dropdown or the note are the units', () => {
    const q = quest({ ...text('a'), type: 'quantity', extension: [E(FHIR.unitOption, 'Coding', mg), E(FHIR.unitOption, 'Coding', g)] });
    expect(find(edit(q, 'a_unit', { choices: 'mg, mg | kg, kilogram' }).q, 'a').extension.filter((e) => e.url === FHIR.unitOption).map((e) => e.valueCoding.code)).toEqual(['mg', 'kg']);
    const one = quest({ ...text('a'), type: 'quantity', extension: [E(FHIR.unit, 'Coding', mg)] });
    expect(find(edit(one, 'a', { fieldNote: 'in tons' }).q, 'a').extension?.some((e) => e.url === FHIR.unit) ?? false).toBe(false);
  });
  it('a warning with other logic is another rule, one that was deleted is no rule', () => {
    const q = quest({ ...text('a'), type: 'integer', extension: [rule(`${A('a')} < 10`)] });
    const parts = (again) => Object.fromEntries(find(again, 'a').extension.find((e) => e.url === FHIR.constraint).extension.map((e) => [e.url, e.valueString ?? e.valueId ?? e.valueCode]));
    const edited = parts(edit(q, 'a_check', { branchingLogic: '[a] > 50' }).q);
    expect([edited.key, edited.human, edited.expression]).toEqual(['k1', 'Too much', expect.stringContaining('50')]);
    expect(parts(edit(q, 'a_check', { fieldLabel: 'Way too much' }).q)).toMatchObject({ human: 'Way too much', expression: `${A('a')} < 10` });
    const gone = trip(q, (rows) => rows.filter((r) => r.variable !== 'a_check')).q;
    expect(find(gone, 'a').extension?.some((e) => e.url === FHIR.constraint) ?? false).toBe(false);
  });

  // ── one row for each way an edit was lost or a setting of the original dropped ──
  const ext = (item, url) => item.extension?.filter((e) => e.url === url) ?? [];
  const messages = (r) => r.issues.map((i) => i.message).join('\n');
  const choice = (id, options, more) => ({ ...text(id), type: 'choice', answerOption: options, ...more });
  const ruled = (id, more) => ({ ...text(id), type: 'integer', extension: [rule(`${A(id)} < 10`)], ...more });
  it('options written with another code keep their system and score, and an edited condition names the original code', () => {
    const scored = { ...code('1,2', 'One', 'http://s'), extension: [E(FHIR.itemWeight, 'Decimal', 3)] };
    const q = quest(choice('a', [scored, code('3', 'Three', 'http://s')]), text('b'));
    const { q: again } = trip(q, (rows) => { rowOf(rows, 'a').required = 'y'; rowOf(rows, 'b').branchingLogic = "[a] = '1_2'"; });
    expect(find(again, 'a').answerOption).toEqual(q.item[0].answerOption);
    expect(find(again, 'b').enableWhen).toEqual([{ question: 'a', operator: '=', answerCoding: { system: 'http://s', code: '1,2' } }]);
  });
  it('two options with one code of two systems are told apart by their labels', () => {
    const q = quest(choice('a', [code('1', 'Of S', 'http://s'), code('1', 'Of T', 'http://t')]));
    expect(find(edit(q, 'a', { fieldLabel: 'New' }).q, 'a').answerOption).toEqual(q.item[0].answerOption);
  });
  it('a rule whose warning was made into something else is a field, and no rule', () => {
    const r = edit(quest(ruled('a')), 'a_check', { fieldType: 'text' });
    expect([ext(find(r.q, 'a'), FHIR.constraint), find(r.q, 'a_check').type, messages(r)]).toEqual([[], 'string', expect.stringMatching(/warning of a rule/)]);
  });
  it('logic of a warning that cannot be read stays in a field', () => {
    const r = edit(quest(ruled('a')), 'a_check', { branchingLogic: "[event-name] = 'x'" });
    expect(ext(find(r.q, 'a_check'), `${APP_URL.redcapNs}branching-logic`)[0].valueString).toBe("[event-name] = 'x'");
  });
  it.each([['the help text', { fieldNote: 'Dry weight (mg)' }, 'Dry weight', 1], ['the unit', { fieldNote: 'Dry weight' }, 'Dry weight', 0]])('the note of a quantity: %s edited', (_, change, help, units) => {
    const r = edit(quest({ ...text('a'), type: 'quantity', extension: [E(FHIR.unit, 'Coding', mg)] }), 'a', change);
    const a = find(r.q, 'a');
    expect([a.type, a.item[0].text, ext(a, FHIR.unit).length, /unit "mg"/.test(messages(r))]).toEqual(['quantity', help, units, !units]);
  });
  it('an edit of a question does not split it from the fields beside it', () => {
    const q = quest(text('x'), { ...text('a'), type: 'open-choice', answerOption: [code('1', 'One')] }, { ...text('b'), type: 'quantity', extension: [E(FHIR.unitOption, 'Coding', mg), E(FHIR.unitOption, 'Coding', g)] }, ruled('c'));
    const { q: again, issues } = trip(q, (rows) => { for (const n of ['a', 'b', 'c']) Object.assign(rowOf(rows, n), { required: 'y', branchingLogic: "[x] = '1'", fieldLabel: `${n}!` }); });
    expect([issues, ['a', 'b', 'c'].map((n) => find(again, n).type), ext(find(again, 'c'), FHIR.constraint).length, all(again.item).length]).toEqual([[], ['open-choice', 'quantity', 'integer'], 1, 4]);
  });
  it('a renamed question takes the fields beside it along', () => {
    const q = quest({ ...text('a'), type: 'open-choice', answerOption: [code('1', 'One')] }, ruled('c'));
    const { q: again, issues } = trip(q, (rows) => { rowOf(rows, 'a').variable = 'pick'; rowOf(rows, 'a_other').branchingLogic = "[pick] = 'other'"; rowOf(rows, 'c').variable = 'num'; rowOf(rows, 'c_check').branchingLogic = rowOf(rows, 'c_check').branchingLogic.replaceAll('[c]', '[num]'); });
    expect([issues, again.item.map((i) => [i.linkId, i.type]), JSON.stringify(find(again, 'num').extension)]).toEqual([[], [['pick', 'open-choice'], ['num', 'integer']], expect.stringContaining("linkId='num'")]);
  });
  it('titles edited in REDCap are the titles, in any script', () => {
    const q = quest({ linkId: 'f', text: 'Анкета', type: 'group', prefix: 'I', item: [{ linkId: 's', text: 'Раздел', type: 'group', item: [text('a'), text('b')] }] });
    const { q: again } = trip(q, (rows) => { for (const r of rows) r.form = 'Другая'; rows[0].sectionHeader = 'Новый'; });
    expect([find(again, 'f').text, find(again, 'f').prefix, find(again, 's').text]).toEqual(['Другая', 'I', 'Новый']);
  });
  it('two forms of one title stay two', () => {
    const group = (id, item) => ({ linkId: id, text: 'Visit', type: 'group', item: [item] });
    const q = quest(group('g1', text('a')), group('g2', text('b')));
    expect(rowsOf(q).map((r) => r.form)).toEqual(['Visit', 'Visit 2']);
    expect(edit(q, 'a', { fieldLabel: 'New' }).q.item.map((i) => [i.linkId, i.text])).toEqual([['g1', 'Visit'], ['g2', 'Visit']]);
  });
  it('a copied field is a new question, and no group is there twice', () => {
    const q = quest({ linkId: 'f', text: 'F', type: 'group', item: [{ linkId: 's', text: 'S', type: 'group', item: [text('a', { prefix: '1.' }), text('b')] }] });
    const { q: again } = trip(q, (rows) => { rows.splice(1, 0, { ...rows[0], variable: 'a2', sectionHeader: '' }); });
    expect(all(again.item).map((i) => i.linkId)).toEqual(['f', 's', 'a', 'a2', 'b']);
  });
  it('plain options of a checkbox stay plain, and are read as such', () => {
    const q = quest(choice('a', [{ valueString: 'x' }, { valueString: 'y' }], { repeats: true }), text('b'), text('c'));
    const { q: again } = trip(q, (rows) => { rowOf(rows, 'a').choices += ' | z, z'; rowOf(rows, 'b').branchingLogic = "[a(x)] = '1'"; rowOf(rows, 'c').branchingLogic = "[a(x)] = '1' and ([a(y)] = '1' or [b] = '')"; });
    expect([find(again, 'a').answerOption.at(-1), find(again, 'b').enableWhen[0].answerString]).toEqual([{ valueString: 'z' }, 'x']);
    expect(rowOf(plainRows(again), 'c').branchingLogic).toContain('[a(x)]');
    expect(find(again, 'c').extension.map((e) => e.valueExpression?.expression).join()).toContain("answer.valueString");
  });
  it('hidden and read-only are said by the fields once one of them is not, in groups of groups too', () => {
    const q = quest({ linkId: 'o', text: 'O', type: 'group', readOnly: true, item: [{ linkId: 'g', text: 'G', type: 'group', extension: [E(FHIR.hidden, 'Boolean', true)], item: [text('a'), text('b')] }, text('c')] });
    const { q: again } = edit(q, 'a', (r) => ({ annotation: r.annotation.replace(/@(HIDDEN|READONLY)\s*/g, '') }));
    const of = (id) => [!!find(again, id).readOnly, ext(find(again, id), FHIR.hidden).length];
    expect(['o', 'g', 'a', 'b', 'c'].map(of)).toEqual([[false, 0], [false, 0], [false, 0], [true, 1], [true, 0]]);
  });
  it('a question below another says itself what that one says no more', () => {
    const q = quest(text('x'), text('a', { enableWhen: [{ question: 'x', operator: '=', answerString: '1' }], item: [text('b')] }));
    const { q: again } = edit(q, 'a', { branchingLogic: '' });
    expect([find(again, 'a').enableWhen, find(again, 'b').enableWhen]).toEqual([undefined, q.item[1].enableWhen]);
    expect(trip(q, (rows) => rows.filter((r) => r.variable !== 'a')).q.item.map((i) => [i.linkId, !!i.enableWhen])).toEqual([['x', false], ['b', true]]);
  });
  it('a question that REDCap shows always does not stay below one with a condition', () => {
    const q = quest(text('x'), text('a', { item: [text('b')] }));
    const { q: again } = edit(q, 'a', { branchingLogic: "[x] = '1'" });
    expect(again.item.map((i) => [i.linkId, !!i.enableWhen])).toEqual([['x', false], ['a', true], ['b', false]]);
  });
  it('an edit elsewhere leaves a calculation REDCap has no words for', () => {
    const own = formula(FHIR.calculatedExpression, `${A('a')}.matches('x').toInteger()`);
    const q = quest(text('a'), { ...text('b'), type: 'decimal', readOnly: true, extension: [own] });
    expect(find(edit(q, 'b', { fieldLabel: 'New' }).q, 'b').extension).toEqual([own]);
  });
  it('other sections make other groups, and the questions keep what they had', () => {
    const q = quest({ linkId: 'f', text: 'F', type: 'group', prefix: 'I', item: [{ linkId: 's', text: 'S', type: 'group', item: [text('a', { prefix: '1.' }), text('b', { prefix: '2.' })] }] });
    const r = edit(q, 'b', { sectionHeader: 'T' });
    expect(r.q.item[0]).toMatchObject({ linkId: 'f', prefix: 'I', item: [{ text: 'S', item: [{ linkId: 'a', prefix: '1.' }] }, { text: 'T', item: [{ linkId: 'b', prefix: '2.' }] }] });
    expect(messages(r)).toMatch(/sections of the form/);
  });
  it('tags a person wrote with an open quote do not hide ours', () => {
    const q = quest(text('a', { prefix: '1.' }), text('b'));
    const r = edit(q, 'a', (row) => ({ annotation: `@PLACEHOLDER="open ${row.annotation}` }));
    expect([find(r.q, 'a').prefix, messages(r)]).toEqual(['1.', '']);
  });
  it('a variable edited in REDCap has its new value, and the others stay', () => {
    const q = { ...quest({ ...text('a'), type: 'decimal', readOnly: true, extension: [formula(FHIR.calculatedExpression, '%rate * 2')] }), extension: [{ url: FHIR.variable, valueExpression: { name: 'rate', language: 'text/fhirpath', expression: '5' } }, E('http://e', 'String', 'x')] };
    const { q: again } = edit(q, 'rate', (row) => ({ annotation: row.annotation.replace('@DEFAULT="5"', '@DEFAULT="7"') }));
    expect([again.extension[0].valueExpression.expression, again.extension[1]]).toEqual(['7', q.extension[1]]);
  });
});

describe('what a file can meet on its way', () => {
  const messages = (r) => r.issues.map((i) => i.message).join('\n');
  const ext = (item, url) => item.extension?.filter((e) => e.url === url) ?? [];
  const edit = (q, name, change) => trip(q, (rows) => { Object.assign(rowOf(rows, name), typeof change === 'function' ? change(rowOf(rows, name)) : change); });
  const group = (linkId, item, more) => ({ linkId, text: linkId, type: 'group', item, ...more });
  const hidden = E(FHIR.hidden, 'Boolean', true);
  const isHidden = (q, id) => ext(find(q, id), FHIR.hidden).length > 0;
  const shown = (q) => q.item.map(function walk(i) { return i.item ? [i.linkId, ...i.item.map(walk)] : i.linkId; });
  const when = (question, value = 'y') => ({ enableWhen: [{ question, operator: '=', answerString: value }] });
  const units = { type: 'quantity', extension: [E(FHIR.unitOption, 'Coding', mg), E(FHIR.unitOption, 'Coding', { system: g.system, code: '[lb_av]', display: 'lb' })] };
  const open = { type: 'open-choice', answerOption: [code('1', 'One'), code('2', 'Two')] };

  // ── the stored original ──
  it('an original that went with its field is reported', () => {
    const r = trip(quest(text('a'), text('b', { prefix: '1.' })), (rows) => rows.slice(1));
    expect([r.q.item[0].item[0].linkId, messages(r)]).toEqual(['b', expect.stringMatching(/deleted with the field/)]);
  });
  it('of two dictionaries joined the bigger one has its original, and the other is reported', () => {
    const [one, two] = [quest(text('a', { prefix: '1.' })), { ...quest(text('b', { prefix: '2.' }), text('c')), title: 'Two' }];
    const issues = [];
    const q = toFHIR([...rowsOf(one), ...rowsOf(two)], { issues });
    expect([q.title, find(q, 'b').prefix, find(q, 'a').prefix, issues.map((i) => i.message).join()]).toEqual(['Two', '2.', undefined, expect.stringMatching(/joined.*"Two"/)]);
  });
  it.each(['1/500000000:AAAA', 'x:1/500000000:AAAA', 'x:0/0:', 'x:2/2:AAAA'])('a crafted note "%s" is a damaged one', (note) => {
    const r = trip(quest(text('a', { prefix: '1.' }), text('b')), (rows) => { rows[0].annotation = `@FHIR-ORIGINAL="${note}"`; });
    expect(messages(r)).toMatch(/damaged/);
  }, 5000);
  it('a note cut in its head leaves nothing behind', () => {
    const r = trip(quest(text('a', { prefix: '1.' }), text('b')), (rows) => { rows[0].annotation = '@HIDDEN @FHIR-ORIGINAL="abc:1/'; });
    expect([ext(r.q.item[0].item[0], `${APP_URL.redcapNs}annotation`)[0].valueString, messages(r)]).toEqual(['@HIDDEN', expect.stringMatching(/damaged/)]);
  });
  it('blanks before the note are read at once', () => {
    expect(trip(quest(text('a', { prefix: '1.' })), (rows) => { rows[0].annotation = `x${' '.repeat(300000)}y ${rows[0].annotation}`; }).q.item[0].prefix).toBe('1.');
  }, 5000);
  it('the note leaves room for a long annotation', () => {
    const long = E(`${APP_URL.redcapNs}annotation`, 'String', 'x'.repeat(20000));
    const noise = Array.from({ length: 30000 }, (_, i) => String.fromCharCode(33 + ((i * 7919 + (i * i) % 104729) % 90))).join('');
    const q = { ...quest(text('a', { extension: [long] }), text('b'), text('c')), description: noise };
    expect(Math.max(...rowsOf(q).map((r) => r.annotation.length))).toBeLessThan(32767);
    same(q);
  });
  it.each([['id', 'x'], ['meta', { tag: [{ code: 't' }] }], ['text', { status: 'additional', div: '<div>n</div>' }]])('%s given to a form from REDCap comes back', (key, value) => {
    const q = { ...toFHIR(parseCSV('Variable / Field Name,Form Name,Field Type,Field Label\na,f,text,A'), { title: 'x' }), [key]: value };
    expect(trip(q).q[key]).toEqual(value);
  });
  it('what every export of the builder writes asks for no note', () => {
    const q = { ...toFHIR(parseCSV('Variable / Field Name,Form Name,Field Type,Field Label\na,f,text,A'), { title: 'x' }), text: { status: 'generated', div: '<div/>' }, date: '2020-01-01', id: 'logic-builder-export' };
    expect(rowsOf(q)[0].annotation).toBe('');
  });
  it('a blank form name is that of the field, or of the row before', () => {
    const q = { ...quest(group('f', [text('a'), text('b', { prefix: '1.' })])), url: 'http://q' };
    const r = trip(q, (rows) => { rows[1].form = ''; rows.push({ ...rows[1], variable: 'n', annotation: '' }); });
    expect([r.issues, r.q.url, shown(r.q)]).toEqual([[], 'http://q', [['f', 'a', 'b', 'n']]]);
  });

  // ── cells ──
  it.each(['y', 'Y', '1', 'yes'])('"%s" is a yes', (v) => {
    expect([edit(quest(text('a'), text('b')), 'b', { required: v }).q.item[1].required, toFHIR([{ ...rowsOf(quest(text('a')))[0], required: v, annotation: '' }]).item[0].item[0].required]).toEqual([true, true]);
  });
  it.each(['n', '0', 'No', ''])('"%s" is a no', (v) => { expect(edit(quest(text('a'), text('b')), 'b', { required: v, identifier: v }).q.item[1]).toEqual(text('b')); });
  it('blanks inside a cell are a part of it', () => {
    const q = quest(text('a'), text('b', { initial: [{ valueString: 'x  y' }] }));
    expect(edit(q, 'b', (r) => ({ annotation: r.annotation.replace('x  y', 'x y') })).q.item[1].initial).toEqual([{ valueString: 'x y' }]);
  });
  it.each([['Visit 1.5', 'Visit 15', 'Visit 15'], ['BMI > 30', 'BMI < 30', 'BMI < 30'], ['Visit 1.5', 'visit_15', 'Visit 1.5'], ['Étude A', 'tude_a', 'Étude A'], ['Анкета 1', 'анкета_1', 'Анкета 1']])('the form "%s" named "%s" is "%s"', (was, now, title) => {
    expect(trip(quest(group('f', [text('a')], { text: was })), (rows) => { rows[0].form = now; }).q.item[0].text).toBe(title);
  });
  it('forms that REDCap would name alike get names of their own', () => {
    expect(plainRows(quest(group('f', [text('a')], { text: 'Visit' }), group('h', [text('b')], { text: 'visit' }))).map((r) => r.form)).toEqual(['Visit', 'visit 2']);
  });
  it.each([['g', 'kg'], ['m', 'mm'], ['mg', 'mg/dL'], ['mol/L', 'mmol/L']])('the unit "%s" is not in the note "%s"', (unit, note) => {
    const r = edit(quest(text('x'), { ...text('a'), type: 'quantity', extension: [E(FHIR.unit, 'Coding', { code: unit })] }), 'a', { fieldNote: note });
    expect([ext(find(r.q, 'a'), FHIR.unit), messages(r)]).toEqual([[], expect.stringContaining(`the unit "${unit}"`)]);
  });
  it('a unit in words of the note, or with blanks around it, is still the unit', () => {
    const q = (display) => quest(text('x'), { ...text('a'), type: 'quantity', extension: [E(FHIR.unit, 'Coding', { code: 'kg', display })] });
    expect([['kg', 'Weight in kg, dry'], ['kg ', 'kg']].map(([d, note]) => ext(find(edit(q(d), 'a', { fieldNote: note, fieldLabel: 'New' }).q, 'a'), FHIR.unit).length)).toEqual([1, 1]);
  });

  // ── names ──
  it('one of two like fields under another name is not taken for either', () => {
    const date = (id) => text(id, { text: 'Date', code: [{ code: id }] });
    const r = trip(quest(text('a'), date('d1'), date('d2')), (rows) => { rows.splice(1, 1); rows[1].variable = 'last'; });
    expect([find(r.q, 'last').code, messages(r)]).toEqual([undefined, expect.stringMatching(/may be any of "d1", "d2"/)]);
  });
  it('a field renamed and moved in its form keeps its settings; with another label too it is a new one, and that is said', () => {
    const q = quest(text('a', { prefix: '1.' }), text('b'), text('c'), text('d', { prefix: '4.' }));
    const moved = trip(q, (rows) => { const [d] = rows.splice(3, 1); d.variable = 'dd'; rows.splice(1, 0, d); });
    expect([find(moved.q, 'dd').prefix, messages(moved)]).toEqual(['4.', expect.stringMatching(/read as the same question under another name/)]);
    const other = trip(q, (rows) => { Object.assign(rows[3], { variable: 'dd', fieldLabel: 'Other' }); });
    expect([find(other.q, 'dd').prefix, messages(other)]).toEqual([undefined, expect.stringMatching(/stands where "d" was/)]);
  });
  it('texts that name a renamed field are what REDCap has', () => {
    const note = E(`${APP_URL.redcapNs}annotation`, 'String', "@PLACEHOLDER='[a]'");
    const q = quest(text('a'), text('b', { text: 'Hello [a]' }), text('c', { text: 'Bye [a]', extension: [note] }));
    const { q: again } = trip(q, (rows) => { rows[0].variable = 'first'; rows[1].fieldLabel = 'Hello [first]'; rows[2].annotation = rows[2].annotation.replace('[a]', '[first]'); });
    expect([find(again, 'b').text, find(again, 'c').text, find(again, 'c').extension[0].valueString]).toEqual(['Hello [first]', 'Bye [a]', "@PLACEHOLDER='[first]'"]);
  });
  it('a new field named as a help text has its name', () => {
    const help = { linkId: 'a_help', type: 'display', text: 'Help', extension: [{ url: FHIR.itemControl, valueCodeableConcept: { coding: [{ code: 'help' }] } }] };
    const { q } = trip(quest(text('a', { item: [help] })), (rows) => { rows.push({ ...rows[0], variable: 'a_help', fieldNote: '', annotation: '' }); });
    expect(all(q.item).map((i) => [i.linkId, i.type])).toEqual([['a', 'string'], ['a_help-2', 'display'], ['a_help', 'string']]);
  });

  // ── fields beside a question ──
  it.each([
    ['a unit in any of', { ...units }, [{ question: 'q', operator: '=', answerQuantity: { value: 5, code: 'mg' } }, { question: 'x', operator: '=', answerString: '1' }], 'any'],
    ['a free answer beside a checkbox', { ...open }, [{ question: 'q', operator: '=', answerString: 'typed' }, { question: 'k', operator: '!=', answerCoding: { code: '1' } }], 'all'],
    ['another unit', { ...units }, [{ question: 'q', operator: '!=', answerQuantity: { value: 5, code: 'mg' } }, { question: 'x', operator: '=', answerString: '1' }], 'all'],
  ])('a condition on %s leaves the field beside its question, with the original and without', (_, more, enableWhen, enableBehavior) => {
    const q = quest(text('q', more), { ...text('k'), type: 'choice', repeats: true, answerOption: [code('1'), code('2')] }, text('x'), text('z', { enableWhen, enableBehavior }));
    const { q: kept, issues } = edit(q, 'z', { fieldLabel: 'New' });
    expect([issues, find(kept, 'q').type, find(kept, 'z').enableWhen]).toEqual([[], q.item[0].type, enableWhen]);
    const told = [];
    const plain = toFHIR(plainRows(q), { issues: told });
    expect([told, find(plain, 'q').type, all(plain.item).length]).toEqual([[], q.item[0].type, 5]);
    const { branchingLogic } = rowOf(plainRows(q), 'z');
    expect(rowOf(plainRows(plain), 'z').branchingLogic).toBe(branchingLogic);
    find(plain, 'z').extension = find(plain, 'z').extension.filter((e) => !e.url.endsWith('branching-logic')); // written from the expression alone
    const own = rowOf(plainRows(plain), 'z').branchingLogic;
    for (const f of [{}, { q: '5', q_unit: 'mg' }, { q: '5', q_unit: 'g', x: '1' }, { q: '6', q_unit: 'mg', x: '1' }, { q: 'other', q_other: 'typed', 'k(2)': '1' }, { q: 'other', q_other: 'typed', 'k(1)': '1' }]) expect([f, redcap(own, f)]).toEqual([f, redcap(branchingLogic, f)]);
  });
  it('"Other" chosen is a free answer given', () => {
    const q = quest(text('q', open), text('m', { ...open, repeats: true }), text('z'), text('y'));
    const { q: again, issues } = trip(q, (rows) => { rowOf(rows, 'z').branchingLogic = "[q] = 'other'"; rowOf(rows, 'y').branchingLogic = "[m(other)] = '1' and ([q] <> '' or [z] = '1')"; });
    expect([issues, find(again, 'q').type, find(again, 'm').type, ext(find(again, 'z'), FHIR.enableWhenExpression)[0].valueExpression.expression]).toEqual([[], 'open-choice', 'open-choice', expect.stringMatching(/linkId='q'.*valueString/)]);
  });
  it('an answered checkbox with "Other" counts it', () => {
    const on = (operator, more) => ({ enableWhen: [{ question: 'm', operator, ...more }] });
    const rows = plainRows(quest(text('m', { ...open, repeats: true }), text('any', on('exists', { answerBoolean: true })), text('none', on('exists', { answerBoolean: false })), text('ne', on('!=', { answerCoding: { code: '1' } }))));
    const of = (f) => ['any', 'none', 'ne'].map((n) => redcap(rowOf(rows, n).branchingLogic, f));
    expect([of({ 'm(other)': '1' }), of({}), of({ 'm(1)': '1', 'm(other)': '1' }), of({ 'm(1)': '1' })]).toEqual([[true, false, true], [false, true, true], [true, false, true], [true, false, false]]);
  });
  it('an edited condition names the unit as the original does', () => {
    const { q } = trip(quest(text('q', units), text('z')), (rows) => { rowOf(rows, 'z').branchingLogic = "[q] = 5 and [q_unit] = '_lb_av_'"; });
    expect(find(q, 'z').enableWhen).toEqual([{ question: 'q', operator: '=', answerQuantity: { value: 5, unit: 'lb', system: g.system, code: '[lb_av]' } }]);
  });
  it.each([['required flag', { required: 'y' }], ['identifier flag', { identifier: 'y' }], ['@HIDDEN', { annotation: '@HIDDEN @FHIR-UNIT="q"' }], ['@READONLY', { annotation: '@READONLY @FHIR-UNIT="q"' }], ['place in the form', { form: 'other' }], ['label "Dose unit"', { fieldLabel: 'Dose unit' }]])('%s given to the field of a unit is reported', (what, change) => {
    const r = edit(quest(text('q', units), text('z')), 'q_unit', change);
    expect([find(r.q, 'q').type, messages(r)]).toEqual(['quantity', expect.stringContaining(`not kept: ${what}.`)]);
  });
  it('a section that starts at the field beside a question starts at the next one', () => {
    const { q, issues } = edit(quest(group('f', [text('q', units), text('z')])), 'q_unit', { sectionHeader: 'Next' });
    expect([issues, find(q, 'q').type, q.item[0].item[1]]).toEqual([[expect.objectContaining({ severity: 'warning' })].slice(1), 'quantity', expect.objectContaining({ text: 'Next', item: [text('z')] })]);
  });
  it('a field whose question was deleted says so', () => {
    expect(messages(trip(quest(text('a'), text('q', units)), (rows) => rows.filter((r) => r.variable !== 'q')))).toMatch(/unit of "q", which is not in the file any more/);
  });
  it('a question copied with its warning has the rule', () => {
    const { q } = trip(quest(text('a'), text('t', { extension: [E(FHIR.minLength, 'Integer', 3)] })), (rows) => {
      const [t, check] = ['t', 't_check'].map((n) => rowOf(rows, n));
      rows.push({ ...t, variable: 't2', fieldLabel: 'copy' }, { ...check, variable: 't2_check', branchingLogic: check.branchingLogic.replaceAll('[t]', '[t2]'), annotation: '@FHIR-CHECK="t2"' });
    });
    expect([ext(find(q, 't'), FHIR.minLength).length, ext(find(q, 't2'), FHIR.constraint).length, all(q.item).length]).toEqual([1, 1, 3]);
  });
  it.each([[FHIR.minLength, 'string', 3, '< 3', '< 5'], [FHIR.maxDecimalPlaces, 'decimal', 2, ', 2)', ', 5)']])('the warning of a setting keeps the setting: %s', (url, type, was, from, to) => {
    const q = quest(text('x'), text('c'), text('a', { type, ...when('x'), extension: [E(url, 'Integer', was)] }));
    const label = edit(q, 'a_check', { fieldLabel: 'Mine' });
    expect([find(label.q, 'a').extension, messages(label)]).toEqual([[E(url, 'Integer', was)], expect.stringMatching(/"Mine" of its warning is not kept/)]);
    const limit = edit(q, 'a_check', (r) => ({ branchingLogic: r.branchingLogic.replace(from, to) }));
    expect([find(limit.q, 'a').extension, limit.issues]).toEqual([[E(url, 'Integer', 5)], []]);
    const other = edit(q, 'a_check', { branchingLogic: "[a] = '7'" }).q;
    expect([ext(find(other, 'a'), url).length, ext(find(other, 'a'), FHIR.constraint).length]).toEqual([0, 1]);
  });

  // ── order, groups, what one question decides for another ──
  it.each([['hidden', { extension: [hidden] }], ['repeating', { repeats: true }], ['conditional', when('x')]])('a new field after a %s question does not get into it', (_, more) => {
    const q = quest(text('x'), text('p', { ...more, item: [text('c1'), text('c2')] }), text('z'));
    const add = (at) => trip(q, (rows) => { rows.splice(at, 0, { ...rowOf(rows, 'z'), variable: 'n', annotation: '' }); }).q;
    expect([shown(add(2)), shown(add(3))]).toEqual([['x', 'p', 'n', 'c1', 'c2', 'z'], ['x', ['p', 'c1'], 'n', 'c2', 'z']]);
    const rows = plainRows(q);
    expect(['c1', 'c2'].map((id) => { const r = rowOf(plainRows(add(2)), id); return [r.branchingLogic, r.annotation]; })).toEqual(['c1', 'c2'].map((id) => [rowOf(rows, id).branchingLogic, rowOf(rows, id).annotation]));
  });
  it('questions in a hidden one are hidden as REDCap says', () => {
    const q = quest(text('a'), text('p', { extension: [hidden], item: [text('c')] }), text('z'));
    const gone = trip(q, (rows) => rows.filter((r) => r.variable !== 'p')).q;
    expect(isHidden(gone, 'c')).toBe(true);
    const seen = edit(q, 'c', { annotation: '' }).q;
    expect([shown(seen), isHidden(seen, 'p'), isHidden(seen, 'c')]).toEqual([['a', 'p', 'c', 'z'], true, false]);
    const hide = edit(quest(text('a'), text('p', { item: [text('c')] }), text('z')), 'p', { annotation: '@HIDDEN' }).q;
    expect([shown(hide), isHidden(hide, 'c')]).toEqual([['a', 'p', 'c', 'z'], false]);
  });
  it('a new section leaves the other groups as they are', () => {
    const q = quest(group('f', [text('a'), group('meds', [text('m1'), text('m2')], { repeats: true, code: [{ code: 'M' }] })]));
    const { q: again, issues } = trip(q, (rows) => { rows.push({ ...rows[1], variable: 'n', sectionHeader: 'New', annotation: '' }); });
    expect([issues, shown(again), find(again, 'meds')]).toEqual([[], [['f', 'a', ['meds', 'm1', 'm2'], ['f__section__new', 'n']]], q.item[0].item[1]]);
  });
  it('a new section among questions of no group keeps the form one form', () => {
    const { q } = trip(quest(text('a'), text('b')), (rows) => { rows.push({ ...rows[1], variable: 'n', sectionHeader: 'New', annotation: '' }); });
    expect(shown(q)).toEqual([['my_form', 'a', 'b', ['my_form__section__new', 'n']]]);
    expect(plainRows(q).map((r) => [r.form, r.sectionHeader])).toEqual([['my_form', ''], ['my_form', ''], ['my_form', 'New']]);
  });
  it('a question that leaves the group of its variable takes it along', () => {
    const variable = { url: FHIR.variable, valueExpression: { name: 'gl', language: 'text/fhirpath', expression: '5' } };
    const q = quest(group('f', [text('a')]), group('h', [text('b'), { ...text('n'), type: 'integer', extension: [formula(FHIR.calculatedExpression, '%gl + 1')] }], { extension: [variable] }));
    const { q: again } = trip(q, (rows) => { const [n] = rows.splice(2, 1); rows.splice(1, 0, { ...n, form: 'f' }); });
    expect([shown(again), find(again, 'n').extension]).toEqual([[['f', 'a', 'n'], ['h', 'b']], [variable, ...q.item[1].item[1].extension]]);
  });

  it('a new field named as a section, hidden, hides nothing but itself', () => {
    const { q } = trip(quest(group('f', [text('x'), group('vitals', [text('a')])])), (rows) => { rows.push({ ...rows[0], variable: 'vitals', annotation: '@HIDDEN' }); });
    expect(all(q.item).filter((i) => isHidden({ item: [i] }, i.linkId)).map((i) => [i.linkId, i.type])).toEqual([['vitals', 'string']]);
  });
  it('a field between a repeating question and the ones in it is reported', () => {
    const r = trip(quest(text('x'), text('p', { repeats: true, item: [text('c1')] })), (rows) => { rows.splice(2, 0, { ...rows[0], variable: 'n', annotation: '' }); });
    expect(messages(r)).toMatch(/"n" stands between "p" and questions inside it.*: "c1"\. They are asked once/);
  });
  it.each([['changed', "[x] = 'n'"], ['deleted', '']])('the rule of a question keeps itself when the condition of the question is %s', (_, branchingLogic) => {
    const rule = { url: FHIR.constraint, extension: [{ url: 'key', valueId: 'k' }, { url: 'severity', valueCode: 'error' }, { url: 'human', valueString: 'Not b' }, { url: 'expression', valueString: "%resource.repeat(item).where(linkId='a').answer.first().valueString != 'b'" }] };
    const q = quest(text('x'), text('a', { ...when('x'), extension: [E(FHIR.minLength, 'Integer', 3), rule] }));
    const r = edit(q, 'a', { branchingLogic });
    expect([r.issues, find(r.q, 'a').extension.filter((e) => !e.url.startsWith(APP_URL.redcapNs))]).toEqual([[], q.item[1].extension]);
  });
  it('a renamed question found in another place of the form is reported', () => {
    const r = trip(quest(text('a', { text: 'Comments', prefix: '1.' }), text('b'), text('c')), (rows) => { const [a] = rows.splice(0, 1); rows.push({ ...a, variable: 'z', annotation: '' }); rows[1].annotation += ` ${a.annotation}`; });
    expect([find(r.q, 'z').prefix, messages(r)]).toEqual(['1.', expect.stringMatching(/"z" stands elsewhere, but has the type and label of "a"/)]);
  });
  it('a calculation renamed with the field it reads keeps its settings', () => {
    const q = quest({ ...text('a'), type: 'decimal' }, { ...text('t'), type: 'decimal', prefix: '2.', extension: [formula(FHIR.calculatedExpression, '%resource.repeat(item).where(linkId=\'a\').answer.first().valueDecimal * 2')] });
    const r = trip(q, (rows) => { rows[0].variable = 'a2'; rows[1].variable = 't2'; rows[1].choices = rows[1].choices.replaceAll('[a]', '[a2]'); });
    expect([r.issues, find(r.q, 't2').prefix]).toEqual([[], '2.']);
  });
  it('of two dictionaries joined the damaged original is reported', () => {
    const issues = [];
    const two = rowsOf({ ...quest(text('b', { prefix: '2.' }), text('c')), title: 'Two' });
    toFHIR([...rowsOf(quest(text('a', { prefix: '1.' }))), ...two.slice(1)], { issues });
    expect(issues.map((i) => i.message)).toEqual([expect.stringMatching(/original questionnaire of one of them is damaged/)]);
  });
  it('a limit a spreadsheet wrote its own way is read, or reported', () => {
    const q = quest(text('t', { type: 'time', extension: [E(FHIR.minValue, 'Time', '09:00:00')] }), text('d', { type: 'date', extension: [E(FHIR.minValue, 'Date', '2020-01-01')] }));
    expect(edit(q, 't', { textValidationMin: '9:00' }).q.item[0]).toEqual(q.item[0]);
    const rows = rowsOf(q);
    expect(validateCSV(rows)).toEqual([]);
    expect(validateCSV([{ ...rows[0], fieldType: 'slider', textValidation: 'number', textValidationMin: '1,5' }]).map((i) => i.message)).toEqual([expect.stringMatching(/the minimum "1,5" of "t" is not a number/)]);
    rows[1].textValidationMin = '1/1/2020';
    expect(validateCSV(rows).map((i) => i.message)).toEqual([expect.stringMatching(/the minimum "1\/1\/2020" of "d" is not a date like/)]);
  });
  it.each([['kg', 'Range 40-200kg'], ['%', '0-100%'], ['°C', 'normal 36-38°C']])('the unit "%s" is in the note "%s"', (unit, note) => {
    const { q, issues } = edit(quest(text('x'), { ...text('a'), type: 'quantity', extension: [E(FHIR.unit, 'Coding', { code: unit })] }), 'a', { fieldNote: note });
    expect([issues, ext(find(q, 'a'), FHIR.unit).length]).toEqual([[], 1]);
  });
  it('logic on the unit without a code among coded ones reads its text', () => {
    const q = quest({ ...text('w'), type: 'quantity', extension: [E(FHIR.unitOption, 'Coding', mg), E(FHIR.unitOption, 'Coding', { display: 'gram' })] }, text('b'));
    const said = (logic) => ext(find(edit(q, 'b', { branchingLogic: logic }).q, 'b'), FHIR.enableWhenExpression)[0].valueExpression.expression;
    expect([said("[w_unit] = 'gram'"), said("[w_unit] = 'mg'")]).toEqual([expect.stringContaining('valueQuantity.unit'), expect.stringContaining('valueQuantity.code')]);
  });
  it('logic on a unit without a code reads its text', () => {
    const q = quest({ ...text('w'), type: 'quantity', extension: [E(FHIR.unitOption, 'Coding', { display: 'tablets' }), E(FHIR.unitOption, 'Coding', { display: 'drops' })] }, text('b'));
    expect(rowOf(rowsOf(q), 'w_unit').annotation).not.toContain('@DEFAULT');
    expect(ext(find(edit(q, 'b', { branchingLogic: "[w_unit] = 'tablets'" }).q, 'b'), FHIR.enableWhenExpression)[0].valueExpression.expression).toMatch(/valueQuantity\.unit.*'tablets'/);
  });

  // ── what is deleted ──
  it('a deleted question is not said to be read by a warning that only had it from the condition of its question', () => {
    const q = quest(text('z'), text('a'), text('b', { ...when('a'), extension: [E(FHIR.minLength, 'Integer', 3)] }));
    expect(trip(q, (rows) => { rows.splice(1, 1); rowOf(rows, 'b').branchingLogic = ''; }).issues).toEqual([]);
    expect(messages(trip(q, (rows) => rows.filter((r) => !['a', 'b'].includes(r.variable))))).not.toMatch(/still reads/);
  });
  it('a deleted question that only a rule reads is reported', () => {
    const rule = { url: FHIR.constraint, extension: [{ url: 'key', valueId: 'k' }, { url: 'severity', valueCode: 'error' }, { url: 'human', valueString: 'Same' }, { url: 'expression', valueString: "%resource.repeat(item).where(linkId='b').answer.first().valueString != 'b'" }] };
    expect(messages(trip(quest(text('a'), text('b'), text('c', { extension: [rule] })), (rows) => rows.filter((r) => r.variable !== 'b')))).toMatch(/"b" was deleted in REDCap, but the logic, formula or rule of "c"/);
  });
  const limit = (name, expression) => ({ url: FHIR.variable, valueExpression: { name, language: 'text/fhirpath', expression } });
  it('a deleted variable is gone, unless something reads it', () => {
    const q = { ...quest(text('a'), { ...text('n'), type: 'decimal', readOnly: true, extension: [formula(FHIR.calculatedExpression, '%read + 1')] }, { ...text('m'), type: 'string', extension: [formula(FHIR.calculatedExpression, "%own.toString().matches('x').toString()")] }), extension: [limit('read', '5'), limit('own', '6'), limit('free', '7')] };
    const r = trip(q, (rows) => rows.filter((x) => !['read', 'own', 'free'].includes(x.variable)));
    expect([r.q.extension, find(r.q, 'n').extension]).toEqual([q.extension.filter((e) => ['read', ...(rowOf(rowsOf(q), 'own') ? ['own'] : [])].includes(e.valueExpression.name) || !rowOf(rowsOf(q), e.valueExpression.name)), q.item[1].extension]);
    expect(messages(r)).toMatch(/"read" was deleted in REDCap, but the logic or formula of "n" still reads it, so it stays/);
  });
  it('a deleted question that others still read is reported', () => {
    expect(messages(trip(quest(text('a'), text('b'), text('c', when('b'))), (rows) => rows.filter((r) => r.variable !== 'b')))).toMatch(/"b" was deleted in REDCap, but the logic, formula or rule of "c" still reads it/);
  });

  // ── what is dropped is said ──
  it('options with other codes keep their scores by their labels', () => {
    const score = E(FHIR.itemWeight, 'Decimal', 3);
    const r = edit(quest(text('x'), { ...text('a'), type: 'choice', answerOption: [{ ...code('a', 'A', 'http://s'), extension: [score] }, { valueString: 'B' }, code('c', 'C')] }), 'a', { choices: '1, A | 2, B | c, C' });
    expect([find(r.q, 'a').answerOption, messages(r)]).toEqual([[{ ...code('1', 'A'), extension: [score] }, code('2', 'B'), code('c', 'C')], expect.stringMatching(/code system of the option "A"/)]);
  });
  it.each([
    ['1, Maybe | 2, Yes | 3, No', [undefined, 10, 20], ['2', '3']],
    ['1, No | 2, Yes', [20, 10], ['1', '2']],
    ['1, No', [20], ['1']],
  ])('options numbered anew keep their scores: %s', (choices, scores) => {
    const option = (c, label, n) => ({ ...code(c, label, 'http://s'), extension: [E(FHIR.itemWeight, 'Decimal', n)] });
    const r = edit(quest(text('x'), { ...text('a'), type: 'choice', answerOption: [option('1', 'Yes', 10), option('2', 'No', 20)] }), 'a', { choices });
    expect([find(r.q, 'a').answerOption.map((o) => o.extension?.[0].valueDecimal), find(r.q, 'a').answerOption.some((o) => o.valueCoding.system), messages(r)]).toEqual([scores, false, expect.stringMatching(/the code system of the option "No"/)]);
  });
  it('labels edited on the same codes leave the scores with the codes, and what is with another option is said', () => {
    const option = (c, label, n) => ({ ...code(c, label, 'http://s'), extension: [E(FHIR.itemWeight, 'Decimal', n)] });
    const q = quest(text('x'), { ...text('a'), type: 'choice', answerOption: [option('1', 'None', 0), option('2', 'Mild', 10), option('3', 'Severe', 30)] });
    const r = edit(q, 'a', { choices: '1, Mild | 2, Moderate | 3, Severe' });
    expect([find(r.q, 'a').answerOption, messages(r)]).toEqual([[option('1', 'Mild', 0), option('2', 'Moderate', 10), option('3', 'Severe', 30)], expect.stringMatching(/the settings of the option "Mild" with the code "2", whose label is on the code "1" now/)]);
    expect(edit(q, 'a', { choices: '1, No | 2, Slight | 3, Severe' }).issues).toEqual([]);
  });
  it('a reference with another code is reported', () => {
    const q = quest(text('x'), { ...text('a'), type: 'choice', answerOption: [{ valueReference: { reference: 'Patient/1', display: 'Ann' } }] });
    expect(messages(edit(q, 'a', { choices: 'ann, Ann' }))).toMatch(/the reference "Patient\/1" of the option "Ann"/);
  });
  const translated = { extension: [{ url: FHIR.translation, extension: [{ url: 'lang', valueCode: 'de' }, { url: 'content', valueString: 'Alter' }] }] };
  it.each([
    ['a translated text', text('a', { _text: translated }), { fieldLabel: 'Age' }, /translations or formatting of its former text/],
    ['a rule of a question of another type', text('a', { extension: [{ url: FHIR.constraint, extension: [{ url: 'key', valueId: 'k' }, { url: 'severity', valueCode: 'warning' }, { url: 'human', valueString: 'h' }, { url: 'expression', valueString: 'true' }] }] }), { fieldType: 'yesno' }, /settings of its former type/],
    ['a translated option', { ...text('a'), type: 'choice', answerOption: [{ valueCoding: { code: '1', display: 'One', _display: translated } }] }, { choices: '1, First' }, /translations of the option "One"/],
  ])('%s', (_, item, change, message) => { expect(messages(edit(quest(text('x'), item), 'a', change))).toMatch(message); });
  it('the translated title of a form', () => {
    expect(messages(trip(quest(group('f', [text('a')], { _text: translated })), (rows) => { rows[0].form = 'New one'; }))).toMatch(/title of "f"/);
  });
});

describe('without the original', () => {
  it('limits of a date-time and a time are written as REDCap has them, and read back', () => {
    const limits = (kind, a, b) => [E(FHIR.minValue, kind, a), E(FHIR.maxValue, kind, b)];
    const q = quest(text('a', { type: 'dateTime', extension: limits('DateTime', '2020-01-01T10:00:00', '2020-02-01T10:00:00') }), text('b', { type: 'time', extension: limits('Time', '08:00:00', '17:30:00') }));
    const rows = plainRows(q);
    expect(rows.map((r) => [r.textValidationMin, r.textValidationMax])).toEqual([['2020-01-01 10:00', '2020-02-01 10:00'], ['08:00', '17:30']]);
    expect(['a', 'b'].map((id) => find(toFHIR(rows), id).extension)).toEqual(q.item.map((i) => i.extension));
  });
  it('a limit that is a year, a month or a day is the first or last moment of it', () => {
    const q = quest(text('a', { type: 'date', extension: [E(FHIR.minValue, 'Date', '2020'), E(FHIR.maxValue, 'Date', '2020-02')] }), text('b', { type: 'dateTime', extension: [E(FHIR.minValue, 'DateTime', '2020-01-01'), E(FHIR.maxValue, 'DateTime', '2020-01-31')] }));
    expect(plainRows(q).map((r) => [r.textValidationMin, r.textValidationMax])).toEqual([['2020-01-01', '2020-02-29'], ['2020-01-01 00:00', '2020-01-31 23:59']]);
    expect(validateCSV(rowsOf(q))).toEqual([]);
    same(q);
  });
  it('a section titled as its form is a section', () => {
    const q = quest({ linkId: 'f', text: 'Visit', type: 'group', item: [text('a'), { linkId: 's', text: 'Visit', type: 'group', item: [text('b')] }] });
    expect(toFHIR(plainRows(q)).item[0].item.map((i) => i.type)).toEqual(['string', 'group']);
  });
  it('free answers, units and rules are still read from the fields beside a question', () => {
    const q = quest({ ...text('a'), type: 'open-choice', answerOption: [code('1', 'One')] }, { ...text('b'), type: 'quantity', extension: [E(FHIR.unitOption, 'Coding', { code: 'mg', display: 'mg' }), E(FHIR.unitOption, 'Coding', { code: 'g', display: 'gram' })] }, { ...text('c'), type: 'integer', extension: [rule(`${A('c')} < 10`)] });
    const again = toFHIR(plainRows(q), { title: 'T' });
    expect(['a', 'b', 'c'].map((id) => find(again, id).type)).toEqual(['open-choice', 'quantity', 'integer']);
    expect(find(again, 'c').extension.filter((e) => e.url === FHIR.constraint)).toHaveLength(1);
    expect(all(again.item).filter((i) => i.type !== 'group')).toHaveLength(3);
  });
});
