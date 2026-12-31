// @vitest-environment jsdom
// Formulas made in the builder, as the XPath other programs read and the FHIRPath kept beside it.
import { describe, it, expect } from 'vitest';
import { parseOdm, toFHIR, fromFHIR, validateOdm } from '../js/fhir/converters/odm/index.js';
import { FHIR } from '../js/fhir/urls/fhir.js';
import { loadFhirpath } from './helpers/fhirpath-node.js';

const fp = loadFhirpath();
const A = (id) => `%resource.repeat(item).where(linkId='${id}').answer`;
const n = (id) => `${A(id)}.first().valueInteger`;
const expr = (url, expression) => ({ url, valueExpression: { language: 'text/fhirpath', expression } });
const variable = (name, expression) => ({ url: FHIR.variable, valueExpression: { name, language: 'text/fhirpath', expression } });
const scored = [['x', 1], ['y', 2]].map(([code, valueDecimal]) => ({ valueCoding: { code, display: code, extension: [{ url: FHIR.ordinalValue, valueDecimal }] } }));
const QUESTIONS = [
  { linkId: 'a', type: 'integer', text: 'A' }, { linkId: 'b', type: 'integer', text: 'B' }, { linkId: 'yn', type: 'boolean', text: 'YN' },
  { linkId: 'd', type: 'date', text: 'D' }, { linkId: 's', type: 'string', text: 'S' }, { linkId: 'c', type: 'choice', text: 'C', answerOption: scored },
];
const form = (last, extension = [], questions = QUESTIONS) => ({ resourceType: 'Questionnaire', status: 'draft', title: 'T', extension, item: [{ linkId: 'g', type: 'group', text: 'G', item: [...questions, { linkId: 'z', text: 'Z', type: 'string', ...last }] }] });
const calc = (type, expression) => ({ type, readOnly: true, extension: [expr(FHIR.calculatedExpression, expression)] });
const shownIf = (expression) => ({ extension: [expr(FHIR.enableWhenExpression, expression)] });
const write = (q, issues = []) => fromFHIR(q, { issues, fhirpath: fp });
const read = (xml, issues = []) => toFHIR(parseOdm(xml), { issues });
const FHIRPATH = /\s*<FormalExpression Context="FHIRPath">[^<]*<\/FormalExpression>/g;
const formulaOf = (q, url) => q.item.flatMap((g) => g.item).find((i) => /^(I\.)?z$/.test(i.linkId)).extension?.find((e) => e.url === url)?.valueExpression.expression;

const ANSWERS = [
  {}, { a: { valueInteger: 9 } }, { a: { valueInteger: 9 }, b: { valueInteger: 0 } }, { a: { valueInteger: 1 }, b: { valueInteger: 4 } }, { yn: { valueBoolean: true } }, { yn: { valueBoolean: false } },
  { d: { valueDate: '2020-03-01' } }, { d: { valueDate: '2024-03-01' }, a: { valueInteger: 2 } }, { s: { valueString: 'abc' } }, { s: { valueString: 'zz' }, c: { valueCoding: { code: 'y' } } }, { c: { valueCoding: { code: 'x' } }, a: { valueInteger: 3 } },
];
/** What the formula gives for each set of answers. */
const results = (expression, prefix, env = {}) => ANSWERS.map((set) => {
  const qr = { resourceType: 'QuestionnaireResponse', item: [{ linkId: 'g', item: Object.entries(set).map(([id, v]) => ({ linkId: prefix + id, answer: [v] })) }] };
  return fp.evaluate(qr, expression, { resource: qr, ...env }, globalThis.window?.fhirpath_r4_model).map((v) => (typeof v === 'object' ? String(v) : v));
});

describe('a calculation', () => {
  it('that reads an undeclared variable of text says nothing of its type', () => {
    const issues = [];
    write(form(calc('string', '%gender')), issues);
    expect(issues).toEqual([]);
  });
  it.each([
    ['integer', `${n('a')} + ${n('b')}`], ['decimal', `${n('a')} / ${n('b')}`], ['integer', `iif(${n('a')} > 5, 1, 2)`], ['integer', `iif(${n('a')} > 5, 1)`],
    ['boolean', `${n('a')} > 5`], ['boolean', `${n('a')} > 5 or ${n('b')} > 3`], ['boolean', `${A('a')}.exists()`], ['boolean', `${A('yn')}.first().valueBoolean`], ['boolean', `${A('yn')}.first().valueBoolean.not()`],
    ['string', `iif(${A('yn')}.first().valueBoolean, 'on', 'off')`], ['string', `'n: ' & ${A('s')}.first().valueString`], ['date', `${A('d')}.first().valueDate + 10 days`],
    ['integer', '%doubled + 1'], ['integer', '%again + %limit'],
  ])('of type %s, %s, gives in XPath what it gives here', (type, expression) => {
    const vars = [variable('doubled', `${n('a')} * 2`), variable('again', `%doubled + 1`), variable('limit', '7')];
    const q = form(calc(type, expression), vars);
    const issues = [];
    const xml = write(q, issues);
    expect(issues).toEqual([]);
    expect(validateOdm(parseOdm(xml))).toEqual([]);
    const spelled = vars.reduceRight((text, v) => text.replaceAll(`%${v.valueExpression.name}`, `(${v.valueExpression.expression})`), expression.replace('%again', '(%doubled + 1)'));
    const alone = formulaOf(read(xml.replace(FHIRPATH, '')), FHIR.calculatedExpression);
    expect(alone, xml).toBeTruthy();
    expect(results(alone, 'I.')).toEqual(results(spelled, ''));
    // with the FHIRPath beside it, the formula is the one made here
    expect(formulaOf(read(xml), FHIR.calculatedExpression)).toBe(expression.replace(/linkId='/g, "linkId='I."));
  });
  it('by option weights and by a variable needs neither in the file', () => {
    const xml = write(form(calc('decimal', `${A('c')}.weight() + %limit`), [variable('limit', '7')])).replace(FHIRPATH, '');
    const back = formulaOf(read(xml), FHIR.calculatedExpression);
    expect(back).toContain("'x'");
    expect(back).toContain('7');
    expect(back).not.toContain('weight');
  });
  it('keeps the FHIRPath alone when XPath cannot say it', () => {
    const xml = write(form(calc('string', `${A('s')}.first().valueString.replaceMatches('a+', 'b')`)));
    expect(xml).not.toContain('Context="XPath"');
    expect(xml).toContain("Context=\"FHIRPath\">%resource.repeat(item).where(linkId='I.s')");
  });
});

describe('a show-when expression', () => {
  it.each([`${n('a')} > ${n('b')}`, `(${n('a')} > 5).not()`, `${A('yn')}.first().valueBoolean`, `${A('d')}.first().valueDate < @2021-01-01`, `${A('s')}.first().valueString.contains('b')`, `%doubled > 10`, `${n('a')} != 9 and ${A('yn')}.empty()`])('%s holds in XPath when it holds here', (expression) => {
    const q = form(shownIf(expression), [variable('doubled', `${n('a')} * 2`)]);
    const xml = write(q);
    const here = results(`(${expression.replace('%doubled', `(${n('a')} * 2)`)}) = true`, '').map((v) => v[0] === true);
    expect(results(formulaOf(read(xml.replace(FHIRPATH, '')), FHIR.enableWhenExpression), 'I.').map((v) => v[0] === true)).toEqual(here);
  });
});

describe('the two languages of one formula', () => {
  const xml = write(form(calc('integer', `${n('a')} + 1`)));
  it('the FHIRPath counts while the XPath is as it was written', () => {
    expect(formulaOf(read(xml), FHIR.calculatedExpression)).toBe(`%resource.repeat(item).where(linkId='I.a').answer.first().valueInteger + 1`);
    expect(formulaOf(read(xml.replace('I.a + 1', 'I.a  +\n 1')), FHIR.calculatedExpression)).toContain('valueInteger + 1');
  });
  it('an XPath edited in another program wins', () => {
    expect(xml).toContain('I.a + 1');
    const back = formulaOf(read(xml.replace('I.a + 1', 'I.a + 2')), FHIR.calculatedExpression);
    expect(results(back, 'I.')[1]).toEqual([11]);
  });
  it('of another program: the XPath, or the FHIRPath when the XPath cannot be read', () => {
    const pair = (xpath) => xml.replace(/Context="XPath">[^<]*/, `Context="XPath">${xpath}`).replace(/\/\* as the XPath \w+ \*\/ /, '');
    expect(results(formulaOf(read(pair('I.a + 5')), FHIR.calculatedExpression), 'I.')[1]).toEqual([14]);
    expect(results(formulaOf(read(pair('sin(I.a)')), FHIR.calculatedExpression), 'I.')[1]).toEqual([10]);
  });
});

describe('variables', () => {
  it('defined in the form come back as they were, and a calculated one follows the questions', () => {
    const back = read(write(form(calc('integer', '%doubled + 1'), [variable('doubled', `${n('a')} * 2`), variable('limit', '7')])));
    const found = back.extension.filter((e) => e.url === FHIR.variable).map((e) => [e.valueExpression.name, e.valueExpression.expression]);
    expect(found).toEqual([['doubled', `${n('I.a')} * 2`], ['limit', '7']]);
  });
  it('only read by the form are asked for in a group of their own, and come back as variables', () => {
    const q = form(shownIf(`%gender = 'female' and ${n('a')} > 5`));
    const xml = write(q);
    expect(xml).toContain('Name="Variables"');
    expect(xml).toContain("V.gender = 'female'");
    for (const text of [xml, xml.replace(FHIRPATH, '')]) {
      const back = read(text);
      expect(back.item.map((g) => g.linkId)).toEqual(['IG.g']);
      const formula = formulaOf(back, FHIR.enableWhenExpression);
      expect(results(formula, 'I.', { gender: 'female' })[1]).toEqual([true]);
      expect(results(formula, 'I.', { gender: 'male' })[1]).toEqual([false]);
    }
  });
  it('a question added to the group of variables is a question', () => {
    const xml = write(form(shownIf(`%gender = 'female'`))).replace('<ItemRef ItemOID="V.gender" OrderNumber="1" Mandatory="No"/>', '$&<ItemRef ItemOID="I.a" OrderNumber="2" Mandatory="No"/>');
    expect(read(xml).item[0].item.map((i) => i.linkId)).toEqual(['I.a']);
  });
});

it('a question whose OID is a word of XPath, or no simple name, is written so that it reads back', () => {
  const imported = read(write(form({})).replaceAll('"I.a"', '"div"').replaceAll('"I.b"', '"B 1"'));
  const z = imported.item[0].item.find((i) => i.linkId === 'I.z');
  Object.assign(z, { type: 'integer', extension: [...z.extension, expr(FHIR.calculatedExpression, `${n('div')} + ${n('B 1')}`)] });
  const xml = write(imported);
  expect(xml).toContain('${div} + ${B 1}');
  const back = formulaOf(read(xml.replace(FHIRPATH, '')), FHIR.calculatedExpression);
  expect(back).toContain("'div'");
  expect(back).toContain("'B 1'");
});

describe('as another program reads the XPath', () => {
  /** The XPath 1.0 of the browser over a file of answers, where every value is text. */
  const collected = (xml, answers) => {
    const text = parseOdm(xml).conditions.values().next().value.formal.find((f) => f.context === 'XPath').text;
    const doc = new DOMParser().parseFromString(`<r>${Object.entries(answers).map(([id, v]) => `<I.${id}>${v}</I.${id}>`).join('')}${['yn', 'yn2', 'a'].filter((id) => !(id in answers)).map((id) => `<I.${id}/>`).join('')}</r>`, 'text/xml');
    return !doc.evaluate(text, doc.documentElement, null, 3, null).booleanValue;
  };
  const YN = `${A('yn')}.first().valueBoolean`;
  const two = [...QUESTIONS, { linkId: 'yn2', type: 'boolean', text: 'YN2' }];
  it.each([
    [YN, [true, false, false]], [`${YN}.not()`, [false, true, false]], [`${YN} = false`, [false, true, false]], [`${YN} != true`, [false, true, false]],
    [`${YN} or false`, [true, false, false]], [`${YN} and %on`, [true, false, false]], [`${YN} and %off`, [false, false, false]],
  ])('%s holds for yes, no and no answer as it does here', (expression, expected) => {
    const xml = write(form(shownIf(expression), [variable('on', 'true'), variable('off', 'false')], two));
    expect([collected(xml, { yn: 'true' }), collected(xml, { yn: 'false' }), collected(xml, {})]).toEqual(expected);
  });
  it('a yes/no answer beside a test is a test', () => {
    const xml = write(form(shownIf(`${YN} = (${A('yn2')}.first().valueBoolean = true)`), [], two));
    expect([['true', 'true'], ['false', 'false'], ['true', 'false']].map(([yn, yn2]) => collected(xml, { yn, yn2 }))).toEqual([true, true, false]);
  });
  it('a yes/no rule reads the text of the answer', () => {
    const xml = write(form({ enableWhen: [{ question: 'yn', operator: '=', answerBoolean: false }] }));
    expect([collected(xml, { yn: 'true' }), collected(xml, { yn: 'false' }), collected(xml, {})]).toEqual([false, true, false]);
  });
  it.each([['time', 'answerTime', '10:30:00'], ['dateTime', 'answerDateTime', '2020-01-01T10:00:00Z']])('the order of a %s is not written in XPath, which has none; "equal" is', (type, key, value) => {
    const rule = (operator) => write(form({ enableWhen: [{ question: 't', operator, [key]: value }] }, [], [...QUESTIONS, { linkId: 't', type, text: 'T' }]));
    expect(rule('>')).not.toContain('Context="XPath"');
    expect(rule('=')).toContain('Context="XPath"');
    const typed = `value${type === 'time' ? 'Time' : 'DateTime'}`;
    expect(write(form(shownIf(`${A('t')}.first().${typed} > ${A('u')}.first().${typed}`), [], [...QUESTIONS, { linkId: 't', type, text: 'T' }, { linkId: 'u', type, text: 'U' }]))).not.toContain('Context="XPath"');
  });
  it('a yes/no answer beside a choice of values', () => {
    const xml = write(form(shownIf(`${YN} = iif(${n('a')} > 1, ${A('yn2')}.first().valueBoolean, false)`), [], two));
    const text = /Context="XPath">([^<]*)/.exec(xml)[1];
    expect(text).not.toMatch(/'yes'|'no'/);
    const back = formulaOf(read(xml.replace(FHIRPATH, '')), FHIR.enableWhenExpression);
    expect(results(back, 'I.').map((v) => v[0] === true)).toEqual(ANSWERS.map((s) => s.yn?.valueBoolean === false));
  });
  it('a date chosen between two is in order as a date', () => {
    const xml = write(form(shownIf(`iif(${n('a')} > 1, ${A('d')}.first().valueDate, ${A('e')}.first().valueDate) < today()`), [], [...QUESTIONS, { linkId: 'e', type: 'date', text: 'E' }]));
    expect(xml).toContain('date(I.d), date(I.e)');
  });
  it('two dates are put in order as dates', () => {
    const xml = write(form(shownIf(`${A('d')}.first().valueDate < ${A('e')}.first().valueDate`), [], [...QUESTIONS, { linkId: 'e', type: 'date', text: 'E' }]));
    expect(xml).toContain('date(I.d) &lt; date(I.e)');
    expect(formulaOf(read(xml.replace(FHIRPATH, '')), FHIR.enableWhenExpression)).toBeTruthy();
  });
});

describe('a formula that has to come back', () => {
  const back = (q, url = FHIR.calculatedExpression) => { const issues = []; return [formulaOf(read(write(q, issues)), url), issues.map((i) => i.message).join(' ')]; };
  const D = `${A('d')}.first().valueDate`;
  it.each([
    ['a comment naming an item', `${D} + 1 month // next visit item`, []],
    ['a question of another type in the file', `iif(${A('p')}.first().valueString = 'u', ${D} + 1 month, ${D})`, [{ linkId: 'p', type: 'choice', text: 'P', answerOption: [{ valueString: 'u' }] }]],
  ])('keeps its FHIRPath when its XPath cannot be read here: %s', (_, expression, more) => {
    const [formula] = back(form(calc('date', expression), [], [...QUESTIONS, ...more]));
    expect(formula).toContain('+ 1 month');
  });
  it('a show-when expression comes back as it was written, trip after trip', () => {
    let q = form(shownIf(`${n('a')} > 5`));
    for (let i = 0; i < 3; i++) q = read(write(q));
    expect(formulaOf(q, FHIR.enableWhenExpression)).toBe(`${n('I.a')} > 5`);
  });
  it('rules and the expression beside them come back together, a date some years ago in it too', () => {
    const w = { linkId: 'w', type: 'choice', text: 'W', answerOption: [{ valueString: 'u' }] }; // a code in the file, so the FHIRPath as written would not hold there
    const q = form({ ...shownIf(`${A('w')}.valueString = 'u' and ${D} > today() - 1 year`), enableWhen: [{ question: 'a', operator: '>', answerInteger: 5 }] }, [], [...QUESTIONS, w]);
    const [formula, said] = back(q, FHIR.enableWhenExpression);
    expect(formula).toContain('(today() - 1 years)');
    expect(formula).toContain('> 5');
    expect(said).toBe('');
  });
  it('names a group as the file does', () => {
    const [formula, said] = back(form(calc('integer', `%resource.repeat(item).where(linkId='g').count()`)));
    expect(formula).toContain("linkId='IG.g'");
    expect(said).toBe('');
  });
  it('names its questions as a list too, in a variable as well', () => {
    const both = `%resource.repeat(item).where(linkId in ('a' | 'b')).answer.count()`;
    const q = read(write(form(calc('integer', `${both} + %cnt`), [variable('cnt', both)])));
    expect(formulaOf(q, FHIR.calculatedExpression)).toContain("linkId in ('I.a' | 'I.b')");
    expect(q.extension.find((e) => e.url === FHIR.variable).valueExpression.expression).toContain("linkId in ('I.a' | 'I.b')");
  });
});

describe('scores', () => {
  it('are the Rank of the options, read back, and a score formula returns whole', () => {
    const q = form(calc('decimal', `${A('c')}.weight()`));
    const xml = write(q);
    expect(xml).toContain('CodedValue="y" Rank="2"');
    const back = read(xml);
    expect(back.item[0].item.find((i) => i.linkId === 'I.c').answerOption.map((o) => o.valueCoding.extension)).toEqual([1, 2].map((valueDecimal) => [{ url: FHIR.ordinalValue, valueDecimal }]));
    expect(formulaOf(back, FHIR.calculatedExpression)).toBe(`${A('I.c')}.weight()`);
    expect(write(back)).toContain('CodedValue="y" Rank="2"');
  });
  it('of a bare code list, and not a Rank that is no number', () => {
    const xml = write(form({})).replace(/<CodeListItem CodedValue="(.)" Rank="(.)">[^]*?<\/CodeListItem>/g, (_, code, rank) => `<EnumeratedItem CodedValue="${code}" Rank="${rank === '1' ? 'high' : rank}"/>`);
    const options = read(xml).item[0].item.find((i) => i.linkId === 'I.c').answerOption;
    expect(options.map((o) => o.valueCoding.extension?.[0].valueDecimal)).toEqual([undefined, 2]);
    const issues = [];
    expect(read(xml.replace('Rank="2"', 'Rank="1e-7"'), issues).item[0].item.find((i) => i.linkId === 'I.c').answerOption[1].valueCoding.extension[0].valueDecimal).toBe(1e-7);
    expect(issues.map((i) => i.message).join(' ')).toContain('The Rank "high" of "x" is not a number');
    expect(write(read(xml))).toContain('<EnumeratedItem CodedValue="y" Rank="2"/>');
  });
  it('another setting of an option is still reported', () => {
    const issues = [];
    const q = form({});
    q.item[0].item.find((i) => i.linkId === 'c').answerOption[0].valueCoding.extension.push({ url: 'http://x.example/y', valueString: 'z' });
    write(q, issues);
    expect(issues.map((i) => i.message).join(' ')).toContain('the extra settings of the answer options');
  });
});

describe('variables that change or have no value', () => {
  const xpathIn = (xml) => /Context="XPath">([^<]*)/.exec(xml)[1];
  it.each([['calculation', calc('integer', `${n('a')} + %limit`)], ['condition', shownIf(`${n('a')} > %limit`)]])('a new value reaches the XPath of a %s that was imported', (_, last) => {
    const imported = read(write(form(last, [variable('limit', '7')])));
    imported.extension.find((e) => e.url === FHIR.variable).valueExpression.expression = '100';
    const xml = write(imported);
    expect(xpathIn(xml)).toContain('100');
    expect(xpathIn(xml)).not.toContain('7');
    expect(xml).toMatch(/<(MethodDef OID="M|ConditionDef OID="CD)\.z"/);
  });
  it('declared without a value is asked for, and stays declared', () => {
    const xml = write(form(shownIf(`${n('a')} > %limit`), [variable('limit', '{}')]));
    expect(xpathIn(xml)).toContain('V.limit');
    expect(read(xml).extension.filter((e) => e.url === FHIR.variable)).toHaveLength(1);
  });
  const P = { linkId: 'p', type: 'choice', text: 'P', answerOption: [{ valueString: 'u' }] };
  it('written out in XPath alone, because of the type of a question, is said', () => {
    const issues = [];
    write(form(calc('integer', `iif(${A('p')}.first().valueString = 'u', 1, 0) + %limit`), [variable('limit', '5')], [...QUESTIONS, P]), issues);
    expect(issues.map((i) => i.message).join(' ')).toContain('with the variable "limit" written out');
  });
  it('that did not change leave an imported definition as it was, in every language', () => {
    const xml = write(form({ ...shownIf(`${n('a')} > %limit`), enableWhen: [{ question: 't', operator: '=', answerTime: '10:00:00' }] }, [variable('limit', '1')], [...QUESTIONS, { linkId: 't', type: 'time', text: 'T' }]))
      .replace('</ConditionDef>', '<FormalExpression Context="SAS">a &gt; 1</FormalExpression></ConditionDef>');
    const imported = read(xml);
    const formals = (text) => parseOdm(text).conditions.values().next().value.formal;
    expect(formals(write(imported))).toEqual(formals(xml));
    imported.extension.find((e) => e.url === FHIR.variable).valueExpression.expression = '2';
    const issues = [];
    expect(formals(write(imported, issues)).some((f) => f.context === 'SAS')).toBe(false);
    expect(issues.map((i) => i.message).join(' ')).toContain('what the file said of it in SAS is not exported');
  });
  it('in backticks', () => {
    const imported = read(write(form(calc('integer', `${n('a')} + %\`max-n\``), [variable('max-n', '7')])));
    imported.extension.find((e) => e.url === FHIR.variable).valueExpression.expression = '100';
    expect(xpathIn(write(imported))).toContain('100');
  });
  it('one that is added to is a number, one shifted by days a date, one compared with a text a text', () => {
    const typeOf = (expression) => /OID="V\.ext"[^>]*DataType="(\w+)"/.exec(write(form(shownIf(expression))))[1];
    expect(typeOf(`%ext + ${n('a')} > 3`)).toBe('float');
    expect(typeOf(`%ext + 3 days > today()`)).toBe('date');
    expect(typeOf(`${n('a')} > 5 or %ext = 'q'`)).toBe('text');
    expect(typeOf(`${n('a')} > 5 or %ext`)).toBe('boolean');
    expect(typeOf(`${n('a')} > 5 and %ext in ('m' | 'f')`)).toBe('text');
    expect(typeOf(`%ext + ${A('s')}.first().valueString = 'ab'`)).toBe('text');
    expect(typeOf(`%ext + %last = 'ab'`)).toBe('text');
    expect(typeOf('(%ext).not()')).toBe('boolean');
  });
  it('of the question itself hides that of the form', () => {
    const last = calc('integer', '%lim + 1');
    last.extension.push(variable('lim', '100'));
    const xml = write(form(last, [variable('lim', '7')]));
    expect(results(formulaOf(read(xml), FHIR.calculatedExpression), 'I.')[0]).toEqual([101]);
    expect(results(formulaOf(read(xml.replace(FHIRPATH, '')), FHIR.calculatedExpression), 'I.')[0]).toEqual([101]);
  });
  it('that reads a repeating group is not written out inside its entries', () => {
    const q = form({}, [variable('all', `${A('r')}.valueInteger.sum()`)]);
    q.item.push({ linkId: 'rep', type: 'group', repeats: true, text: 'R', item: [{ linkId: 'r', type: 'integer', text: 'r' }, { linkId: 'share', text: 'share', ...calc('decimal', `${n('r')} * 100 / %all`) }] });
    expect(write(q)).not.toMatch(/Context="XPath">[^<]*sum/);
  });
  it('keep the OID and text another program gave them, also for a formula that is only kept', () => {
    const xml = write(form(shownIf(`%gender = 'female'`))).replace(FHIRPATH, '').replaceAll('V.gender', 'SEX').replace('>gender<', '>Sex of the patient<');
    for (const file of [xml, xml.replace(/Context="XPath">[^<]*/, `Context="XPath">sin(SEX) = 1`)]) {
      const again = write(read(file));
      expect(again).toContain('<ItemDef OID="SEX"');
      expect(again).toContain('Sex of the patient');
      expect(xpathIn(again)).toContain('SEX');
    }
  });
  it('a condition on their group is reported', () => {
    const issues = [];
    read(write(form(shownIf(`%gender = 'f'`))).replace('ItemGroupOID="IG.Variables"', '$& CollectionExceptionConditionOID="CD.z"'), issues);
    expect(issues.map((i) => i.message).join(' ')).toContain('stands for the variables of the form');
  });
});

it('an edit of the spaces inside a text of the XPath counts', () => {
  const xml = write(form(shownIf(`${A('s')}.first().valueString = 'a  b'`)));
  expect(xml).toContain("'a  b'");
  const back = formulaOf(read(xml.replace(/(XPath">[^<]*)'a {2}b'/, "$1'a b'")), FHIR.enableWhenExpression);
  expect(back).toContain("'a b'");
});

it('the lines of a text inside a formula stay as they were', () => {
  const back = formulaOf(read(write(form(shownIf(`${A('s')}.first().valueString = 'x\ny'`)))), FHIR.enableWhenExpression);
  expect(back).toContain("'x\ny'");
});

it('a condition of another program keeps its meaning when it only looks like one of ours', () => {
  const text = "((%resource.repeat(item).where(linkId='I.a').answer.exists()) ~ true).not() or ((%resource.repeat(item).where(linkId='I.b').answer.exists()) ~ true).not()";
  const xml = write(form(shownIf(`${n('a')} > 5`))).replace(FHIRPATH, '').replace(/Context="XPath">[^<]*/, `Context="FHIRPath">${text}`);
  expect(results(formulaOf(read(xml), FHIR.enableWhenExpression), 'I.').slice(0, 3)).toEqual([[false], [false], [true]]);
});

it('rules made beside an imported condition nobody here can read still work after loading', () => {
  const imported = read(write(form(shownIf(`${n('a')} > 5`))).replace(FHIRPATH, '').replace(/Context="XPath">[^<]*/, 'Context="XPath">weird(I.a)'));
  imported.item[0].item.find((i) => i.linkId === 'I.z').enableWhen = [{ question: 'I.a', operator: '>', answerInteger: 3 }];
  const xml = write(imported);
  expect(xml).toContain('(weird(I.a)) or not((I.a &gt; 3))');
  expect(results(formulaOf(read(xml), FHIR.enableWhenExpression), 'I.').slice(0, 4).map((v) => v[0] === true)).toEqual([false, true, true, false]);
});

describe('a count of the elements that meet a condition', () => {
  it.each(['repeat(item)', 'descendants().where(linkId.exists())'])('comes back as it was written with %s', (items) => {
    const expression = `%resource.${items}.where(answer.where(valueInteger > 1).exists()).count()`;
    expect(formulaOf(read(write(form(calc('integer', expression)))), FHIR.calculatedExpression)).toBe(expression);
  });
});
