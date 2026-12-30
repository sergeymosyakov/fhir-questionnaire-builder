// A translated `relevant` must show the question exactly when the FHIRPath condition does.
import { describe, it, expect } from 'vitest';
import { relevantFromFhirPath } from '../js/fhir/converters/xlsform/relevant.js';
import { parseExpr } from '../js/fhir/converters/formula/parse-xpath.js';
import { toSheets } from '../js/fhir/converters/xlsform/from-fhir.js';
import { FHIR } from '../js/fhir/urls/fhir.js';
import { loadFhirpath } from './helpers/fhirpath-node.js';

const fp = loadFhirpath();
const TYPES = {
  n: { type: 'integer' }, d: { type: 'decimal' }, s: { type: 'string' }, dt: { type: 'date' }, b: { type: 'boolean' },
  c: { type: 'choice', codes: ['a', 'b'] }, k: { type: 'choice', codes: ['1', '02'] }, m: { type: 'choice', repeats: true, codes: ['a', 'b'] },
  t: { type: 'dateTime' }, o: { type: 'open-choice', codes: ['a'] }, g: { type: 'group' },
};
for (const q of Object.values(TYPES)) Object.assign(q, { codes: q.codes ?? [''], parents: [], chain: [] });
TYPES.in = { type: 'integer', codes: [''], parents: ['g'], chain: [] };
TYPES.sub = { type: 'integer', codes: [''], parents: ['s'], chain: [] };
TYPES.u = { type: 'url', codes: [''], parents: [], chain: [] };
TYPES.ack = { type: 'boolean', ack: true, codes: [''], parents: [], chain: [] };
TYPES.vs = { type: 'choice', codes: [], parents: [], chain: [] };
TYPES.x = { type: 'choice', codes: ['1', 'na'], parents: [], chain: [] };
TYPES.rep = { type: 'integer', codes: [''], parents: ['r'], chain: ['r'], inRepeat: true };
const ctx = { typeOf: (id) => TYPES[id], repeatChain: [] };
const made = (e) => relevantFromFhirPath(e, fp, ctx);
const A = (id) => `%resource.repeat(item).where(linkId='${id}').answer`;
const num = (id) => `${A(id)}.first().select(valueDecimal | valueInteger)`;

// XPath as ODK reads it: an unanswered question is '', which is no number
function xpath(ast, values) {
  const go = (x) => {
    if (x.k === 'str') return x.v;
    if (x.k === 'num') return Number(x.v);
    if (x.k === 'ref') return values[x.name] ?? '';
    if (x.k === 'call') {
      if (x.name === 'not') return !go(x.args[0]);
      if (x.name === 'selected') return String(go(x.args[0])).split(' ').includes(go(x.args[1]));
      if (x.name === 'date') return go(x.args[0]);
      if (x.name === 'today') return new Date().toISOString().slice(0, 10);
      throw new Error(x.name);
    }
    if (x.op === 'and') return go(x.l) && go(x.r);
    if (x.op === 'or') return go(x.l) || go(x.r);
    const [l, r] = [go(x.l), go(x.r)];
    const numeric = typeof l === 'number' || typeof r === 'number';
    const read = (v) => (numeric ? (v === '' ? NaN : Number(v)) : v);
    if (x.op === '=') return read(l) === read(r);
    if (x.op === '!=') return read(l) !== read(r);
    if (l === '' || r === '') return false;
    return { '<': l < r, '>': l > r, '<=': l <= r, '>=': l >= r }[x.op];
  };
  return go(ast);
}

const VALUES = {
  n: [3, 5, 7].map((v) => [String(v), { valueInteger: v }]),
  d: [1.5, 5].map((v) => [String(v), { valueDecimal: v }]),
  s: ['x', 'y'].map((v) => [v, { valueString: v }]),
  dt: ['2019-05-05', '2020-01-01', '2999-01-01'].map((v) => [v, { valueDate: v }]),
  b: [['yes', { valueBoolean: true }], ['no', { valueBoolean: false }]],
  c: ['a', 'b'].map((v) => [v, { valueCoding: { code: v } }]),
  k: ['1', '02'].map((v) => [v, { valueCoding: { code: v } }]),
  m: [['a', [{ valueCoding: { code: 'a' } }]], ['a b', [{ valueCoding: { code: 'a' } }, { valueCoding: { code: 'b' } }]], ['b', [{ valueCoding: { code: 'b' } }]]],
};
/** Every combination of answered and unanswered for the named questions. */
const cases = (ids) => ids.reduce((all, id) => all.flatMap((c) => [null, ...VALUES[id]].map((v) => ({ ...c, [id]: v }))), [{}]);
const shown = (expression, c) => {
  const item = Object.entries(c).filter(([, v]) => v).map(([linkId, v]) => ({ linkId, answer: [v[1]].flat() }));
  const qr = { resourceType: 'QuestionnaireResponse', item };
  const out = fp.evaluate(qr, expression, { resource: qr }, window.fhirpath_r4_model);
  return out.length === 1 && out[0] === true;
};

const EQUIVALENT = [
  [['n'], `${num('n')} > 5`],
  [['n'], `5 >= ${num('n')}`],
  [['n'], `${num('n')} = 5`],
  [['n'], `${num('n')} != 5`],
  [['n'], `(${num('n')} < 5).not()`],
  [['n'], `(${num('n')} = 5).not()`],
  [['n'], `iif(${num('n')} < 5, false, true)`],
  [['n'], `iif(${num('n')} = 5, false, true)`],
  [['d'], `${A('d')}.value = 1.5`],
  [['s'], `${A('s')}.first().valueString = 'x'`],
  [['s'], `${A('s')}.first().valueString != 'x'`],
  [['s'], `((${A('s')}.first().valueString).combine('').first()) != 'x'`],
  [['s'], `((${A('s')}.first().valueString).combine('').first()) = ''`],
  [['dt'], `${A('dt')}.first().valueDate.toDate() >= @2020-01-01`],
  [['dt'], `${A('dt')}.value < today()`],
  [['b'], `${A('b')}.value`],
  [['b'], `${A('b')}.value.not()`],
  [['b'], `${A('b')}.first().valueBoolean != true`],
  [['c'], `${A('c')}.first().valueCoding.code = 'a'`],
  [['c'], `'a' in ${A('c')}.valueCoding.code`],
  [['c'], `('a' in ${A('c')}.valueCoding.code).not()`],
  [['m'], `'a' in ${A('m')}.valueCoding.code`],
  [['m'], `('a' in ${A('m')}.valueCoding.code).not()`],
  [['k'], `(${A('k')}.first().valueCoding.code).trim().toDecimal() = 2`],
  [['n'], `${A('n')}.exists()`],
  [['m'], `${A('m')}.empty()`],
  [['s'], `${A('s')}.value.exists().not()`],
  [['c'], `((((${A('c')}.first().valueCoding.code).combine('').first() = 'a')) ~ true).not()`],
  [['n'], `(${num('n')} = 5) ~ true`],
  [['n', 's'], `${num('n')} > 5 and ${A('s')}.value = 'x'`],
  [['n', 's'], `(${num('n')} > 5 or ${A('s')}.value = 'x').not()`],
  [['n', 's'], `(${num('n')} > 5 and ${A('s')}.value = 'x').not()`],
  [['n', 's', 'b'], `(${num('n')} < 5 or ${A('s')}.value != 'x') and ${A('b')}.value`],
  [['n', 's'], `iif(${num('n')} > 5 and ${A('s')}.value = 'x', false, true)`],
];

describe('relevantFromFhirPath', () => {
  it.each(EQUIVALENT)('%j %s', (ids, expression) => {
    const out = made(expression);
    expect(out).toBeTruthy();
    const ast = parseExpr(out);
    for (const c of cases(ids)) {
      const values = Object.fromEntries(Object.entries(c).map(([k, v]) => [k, v?.[0]]));
      expect(xpath(ast, values), `${out} with ${JSON.stringify(values)}`).toBe(shown(expression, c));
    }
  });

  it('writes plain text for the common shapes', () => {
    expect(made(`${num('n')} > 5`)).toBe('${n} > 5');
    expect(made(`(${num('n')} > 5 or ${num('n')} < 1) and ${A('b')}.value`)).toBe("(${n} > 5 or ${n} < 1) and ${b} = 'yes'");
    expect(made(`%resource.item.where(linkId='g').item.where(linkId='in').answer.value = 1`)).toBe('${in} = 1');
    expect(made(`${A('s')}.value = 'it\\'s'`)).toBe('${s} = "it\'s"');
    expect(made(`${A('u')}.value = 'http://a'`)).toBe("${u} = 'http://a'");
    expect(made(`%resource.item.where(linkId='s').answer.item.where(linkId='sub').answer.value = 1`)).toBe('${sub} = 1');
  });

  it.each([
    '%patient.age > 5', 'true', `${num('n')} + 1 > 5`, `${num('n')} > 5 xor ${A('b')}.value`, `${A('n')}.count() > 1`,
    `${A('gone')}.exists()`, `${A('g')}.exists()`, `${A('n')}.value = 'x'`, `${A('n')}.first().valueDecimal = 1`,
    `${A('s')}.value > 'a'`, `${A('s')}.value = ''`, `${A('m')}.value = 'a'`, `${A('m')}.first().valueCoding.code = 'a'`,
    `${A('c')}.value = 'a'`, `${A('o')}.first().valueCoding.code = 'a'`, `${A('t')}.value > @2020-01-01`,
    `${A('s')}.value = 'a\\nb'`, `${A('s')}.value = 'a\\'b"c'`, `item.where(linkId='n').answer.exists()`,
    `%resource.item.where(linkId='in').answer.value = 1`, `${A('rep')}.value = 1`, `${num('n')} ~ 5`, '((',
    `(${A('n')}.value.combine('').first() > 5).not()`, `${A('s')}.value.trim() = 'x'`, `${A('s')}.value.toDecimal() = 5`,
    `${A('s')}.value.code = 'x'`, `${A('b')}.value.toDecimal() = true`, `${A('vs')}.value = 'a'`, `${A('vs')}.first().valueString = 'a'`,
    `${A('u')}.first().valueString = 'x'`, `${A('u')}.first().valueString.exists()`, `'b' in ${A('m')}.first().valueCoding.code`,
    `'b' in ${A('m')}.valueCoding.code.combine('').first()`, `${A('x')}.valueCoding.code.toDecimal() != 1`, `${A('sub')}.value = 5`,
    `%resource.item.where(linkId='g').answer.item.where(linkId='in').answer.value = 5`, `%resource.item.where(linkId='s').item.where(linkId='sub').answer.value = 1`,
    `%resource.repeat(item).where(linkId.substring(1) = 'n').answer.value = 5`, `%resource.repeat(item.where(false)).where(linkId = 'n').answer.value = 5`,
    `${A('ack')}.exists()`, `${A('dt')}.toDate().exists()`, `${A('dt')}.first().toDate().value.exists()`, `${A('s')}.combine('').first().value != 'x'`, `${A('c')}.valueCoding.combine('').first().code != 'a'`,
    `${A('c')}.valueCoding.code.code = 'a'`, `${A('k')}.valueCoding.code.toDecimal().trim() = 2`, `${A('d')}.select(valueDecimal.where(false) | valueInteger) = 1.5`,
  ])('leaves %s alone', (expression) => {
    expect(made(expression)).toBeNull();
  });
});

describe('export of a hand-written enableWhenExpression', () => {
  const ewe = (expression) => ({ url: FHIR.enableWhenExpression, valueExpression: { language: 'text/fhirpath', expression } });
  const form = (extra) => ({ resourceType: 'Questionnaire', status: 'draft', item: [{ linkId: 'n', type: 'integer', text: 'N' }, { linkId: 'z', type: 'string', text: 'Z', ...extra }] });
  const run = (extra) => {
    const issues = [];
    const [head, ...rows] = toSheets(form(extra), { issues, fhirpath: fp }).survey;
    const cells = rows.find((r) => r[head.indexOf('name')] === 'z');
    return { row: Object.fromEntries(head.map((h, i) => [h, cells[i]])), issues };
  };
  const rule = { question: 'n', operator: '<', answerInteger: 9 };

  it('writes it as relevant', () => {
    const { row, issues } = run({ extension: [ewe(`${num('n')} > 5`)] });
    expect(row.relevant).toBe('${n} > 5');
    expect(issues).toEqual([]);
  });
  it('joins the enableWhen rules and the expression when both are there, as the builder does', () => {
    const { row, issues } = run({ enableWhen: [rule], extension: [ewe(`${num('n')} > 5`)] });
    expect(row.relevant).toBe('(${n} > 5) and (${n} < 9)');
    expect(issues).toEqual([]);
  });
  it('writes the rules alone and says so when the expression beside them has no XLSForm form', () => {
    const { row, issues } = run({ enableWhen: [rule], extension: [ewe('%patient.age > 5')] });
    expect(row.relevant).toBe('${n} < 9');
    expect(issues.map((i) => i.message).join()).toMatch(/only its enableWhen rules are exported/);
  });
  it('warns when it has no XLSForm form', () => {
    const { row, issues } = run({ extension: [ewe('%patient.age > 5')] });
    expect(row.relevant).toBeFalsy();
    expect(issues.map((i) => i.message).join()).toMatch(/cannot express/);
  });
});

describe('a rule on the unit of a quantity', () => {
  it.each(["$this.value.unit = 'kg'", '$this.value.unit.exists()'])('%s is not written: the field holds the number', (expression) => {
    const extension = [{ url: FHIR.constraint, extension: [{ url: 'key', valueId: 'k' }, { url: 'severity', valueCode: 'error' }, { url: 'human', valueString: 'Unit' }, { url: 'expression', valueString: expression }] }];
    const sheets = toSheets({ resourceType: 'Questionnaire', status: 'draft', item: [{ linkId: 'w', text: 'W', type: 'quantity', extension }] });
    expect(JSON.stringify(sheets)).not.toMatch(/\. = 'kg'|\. != ''/);
  });
});
