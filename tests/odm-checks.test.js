// @vitest-environment jsdom
// Rules, patterns and minimum lengths as RangeChecks with formal expressions, and back.
import { describe, it, expect } from 'vitest';
import { parseOdm, toFHIR, fromFHIR, validateOdm } from '../js/fhir/converters/odm/index.js';
import { xpathPattern } from '../js/fhir/converters/odm/pattern.js';
import { FHIR } from '../js/fhir/urls/fhir.js';
import { loadFhirpath } from './helpers/fhirpath-node.js';

const fp = loadFhirpath();
const A = (id) => `%resource.repeat(item).where(linkId='${id}').answer`;
const n = (id) => `${A(id)}.first().valueInteger`;
const translation = (lang, content) => ({ url: FHIR.translation, extension: [{ url: 'lang', valueCode: lang }, { url: 'content', valueString: content }] });
const rule = (expression, { human = 'No.', severity = 'error', fr, more = [] } = {}) => ({ url: FHIR.constraint, extension: [
  { url: 'key', valueId: 'k1' }, { url: 'severity', valueCode: severity }, { url: 'expression', valueString: expression },
  { url: 'human', valueString: human, ...(fr ? { _valueString: { extension: [translation('fr', fr)] } } : {}) }, ...more] });
const pattern = (valueString) => ({ url: FHIR.regex, valueString });
const atLeast = (valueInteger) => ({ url: FHIR.minLength, valueInteger });
const form = (z, extension) => ({ resourceType: 'Questionnaire', status: 'draft', title: 'T', ...(extension ? { extension } : {}), item: [{ linkId: 'g', type: 'group', text: 'G', item: [
  { linkId: 'z', type: 'string', text: 'Z', ...z }, { linkId: 'a', type: 'integer', text: 'A' }, { linkId: 'b', type: 'integer', text: 'B' }, { linkId: 'yn', type: 'boolean', text: 'YN' }, { linkId: 'q', type: 'quantity', text: 'Q' },
] }] });
const write = (q, issues = []) => fromFHIR(q, { issues, fhirpath: fp });
const read = (xml, issues = []) => toFHIR(parseOdm(xml), { issues });
const checksIn = (xml) => parseOdm(xml).items.get('I.z').rangeChecks;
const question = (q) => q.item.flatMap((g) => g.item).find((i) => /^(I\.)?z$/.test(i.linkId));
const ruleOf = (q) => question(q).extension.filter((e) => e.url === FHIR.constraint).map((e) => Object.fromEntries(e.extension.map((x) => [x.url, x.valueString ?? x.valueCode ?? x.valueId])));
const limitsOf = (q) => question(q).extension.filter((e) => [FHIR.regex, FHIR.minLength].includes(e.url));
const FHIRPATH = /\s*<FormalExpression Context="FHIRPath">[^<]*<\/FormalExpression>/g;
const passes = (expression, answers, prefix = '') => {
  const qr = { resourceType: 'QuestionnaireResponse', item: [{ linkId: 'g', item: Object.entries(answers).map(([id, v]) => ({ linkId: prefix + id, answer: [v] })) }] };
  return fp.evaluate(qr, expression, { resource: qr }, globalThis.window?.fhirpath_r4_model)[0] === true;
};
/** An ODM file with one text question I.z and one number I.a. */
const file = (check, type = 'text') => `<ODM xmlns="http://www.cdisc.org/ns/odm/v1.3" ODMVersion="1.3.2" FileOID="x"><Study OID="S"><GlobalVariables><StudyName>s</StudyName></GlobalVariables><MetaDataVersion OID="M" Name="M"><FormDef OID="F" Name="F" Repeating="No"><ItemGroupRef ItemGroupOID="G" Mandatory="No"/></FormDef><ItemGroupDef OID="G" Name="G" Repeating="No"><ItemRef ItemOID="I.z" Mandatory="No"/><ItemRef ItemOID="I.a" Mandatory="No"/></ItemGroupDef><ItemDef OID="I.z" Name="z" DataType="${type}">${check}</ItemDef><ItemDef OID="I.a" Name="a" DataType="integer"/></MetaDataVersion></Study></ODM>`;
const formula = (text, context = 'XPath', hard = 'Hard', rest = '') => `<RangeCheck SoftHard="${hard}"><FormalExpression Context="${context}">${text}</FormalExpression>${rest}</RangeCheck>`;

describe('a rule made in the builder', () => {
  const NUMBERS = [{}, { z: { valueInteger: 1 } }, { z: { valueInteger: 9 } }, { z: { valueInteger: 9 }, a: { valueInteger: 3 } }, { z: { valueInteger: 3 }, a: { valueInteger: 9 } }, { z: { valueInteger: 3 }, yn: { valueBoolean: false } }, { z: { valueInteger: 3 }, yn: { valueBoolean: true } }];
  it.each([
    `${A('z')}.empty() or ${n('z')} > 5`, `${A('z')}.empty() or ${n('z')} > ${n('a')}`, `${A('z')}.empty() or ${n('z')} > ${n('a')} + %margin`,
    `${A('z')}.empty() or ${A('yn')}.first().valueBoolean`, `${A('z')}.empty() or (${n('z')} > 2 and ${n('z')} < 8)`,
  ])('%s holds in XPath when it holds here, and comes back as it was', (expression) => {
    const issues = [];
    const xml = write(form({ type: 'integer', extension: [rule(expression)] }, [{ url: FHIR.variable, valueExpression: { name: 'margin', language: 'text/fhirpath', expression: '2' } }]), issues);
    expect(issues.filter((i) => i.nodeId !== 'q')).toEqual([]);
    expect(validateOdm(parseOdm(xml))).toEqual([]);
    expect(checksIn(xml)[0]).toMatchObject({ comparator: '', softHard: 'Hard', values: [], messages: [{ text: 'No.' }] });
    expect(xml).toMatch(/<RangeCheck SoftHard="Hard">/); // ODM allows no Comparator beside a formula
    expect(ruleOf(read(xml))).toEqual([expect.objectContaining({ severity: 'error', human: 'No.', expression: expression.replace(/linkId='/g, "linkId='I.") })]);
    const alone = ruleOf(read(xml.replace(FHIRPATH, '')))[0].expression;
    const here = expression.replace('%margin', '2');
    expect(NUMBERS.map((set) => passes(alone, set, 'I.')), alone).toEqual(NUMBERS.map((set) => passes(here, set)));
  });
  it('may read a question that comes later, and is written back as it was when nothing changed', () => {
    const xml = write(form({ type: 'integer', extension: [rule(`${A('z')}.empty() or ${n('z')} > ${n('b')}`)] }));
    expect(checksIn(xml)[0].formal[0].text).toContain('I.b');
    expect(checksIn(write(read(xml)))).toEqual(checksIn(xml));
  });
  it('that only warns is a soft check, with its message in every language', () => {
    const xml = write(form({ type: 'integer', extension: [rule(`${n('z')} > 5`, { severity: 'warning', fr: 'Non.' })] }));
    expect(checksIn(xml)[0]).toMatchObject({ softHard: 'Soft', messages: [{ text: 'No.' }, { lang: 'fr', text: 'Non.' }] });
    const human = question(read(xml)).extension.find((e) => e.url === FHIR.constraint).extension.find((x) => x.url === 'human');
    expect(human._valueString.extension).toEqual([translation('fr', 'Non.')]);
  });
  it('edited in another program is the edited one', () => {
    const xml = write(form({ type: 'integer', extension: [rule(`${A('z')}.empty() or ${n('z')} > 5`)] })).replace('I.z &gt; 5', 'I.z &gt; 7');
    const back = ruleOf(read(xml))[0].expression;
    expect([6, 8].map((v) => passes(back, { z: { valueInteger: v } }, 'I.'))).toEqual([false, true]);
  });
  it('is written anew when a variable it reads was changed', () => {
    const margin = (expression) => [{ url: FHIR.variable, valueExpression: { name: 'margin', language: 'text/fhirpath', expression } }];
    const back = read(write(form({ type: 'integer', extension: [rule(`${n('z')} > ${n('a')} + %margin`)] }, margin('2'))));
    back.extension.find((e) => e.url === FHIR.variable).valueExpression.expression = '40';
    const text = checksIn(write(back))[0].formal[0].text;
    expect(text).toContain('40');
    expect(checksIn(write(back))).toHaveLength(1);
  });
  it('that neither language can say here is reported, and so is what a check has no place for', () => {
    const issues = [];
    const xml = write(form({ extension: [rule(`${A('q')}.first().valueQuantity.unit = 'mg'`), rule('true', { more: [{ url: 'requirements', valueString: 'Because' }] })] }), issues);
    expect(checksIn(xml)).toHaveLength(1);
    expect(issues.some((i) => i.nodeId === 'z' && /FHIRPath constraint/.test(i.message))).toBe(true);
    expect(issues.some((i) => i.nodeId === 'z' && /requirements/.test(i.message))).toBe(true);
  });
  it('that only FHIRPath can say is written in FHIRPath', () => {
    const expression = `${A('z')}.first().valueString.indexOf('b') = 1`;
    const xml = write(form({ extension: [rule(expression)] }));
    expect(checksIn(xml)[0].formal.map((f) => f.context)).toEqual(['FHIRPath']);
    expect(ruleOf(read(xml))[0].expression).toBe(expression.replace("'z'", "'I.z'"));
  });
  it('with a pattern inside is XPath 2.0', () => {
    const expression = `${A('z')}.empty() or ${A('z')}.first().valueString.matches('^a\\\\d$')`;
    const formal = checksIn(write(form({ extension: [rule(expression)] })))[0].formal;
    expect(formal[0]).toEqual({ context: 'XPath 2.0', text: expect.stringContaining("matches(I.z, '^a[0-9]$')") });
  });
});

describe('a pattern and a minimum length', () => {
  it.each([['string', '^[0-9]{3}$'], ['text', "^it's$"], ['url', '^https:'], ['string', '^\\d\\/\\w+$'], ['string', '(?=a)b'], ['string', '\\bword\\b']])('of a %s, %s, come back as they were', (type, text) => {
    const issues = [];
    const xml = write(form({ type, extension: [pattern(text), atLeast(3)] }), issues);
    expect(issues.filter((i) => i.nodeId !== 'q')).toEqual([]);
    expect(limitsOf(read(xml)).sort((x, y) => (x.url < y.url ? -1 : 1))).toEqual([atLeast(3), pattern(text)].sort((x, y) => (x.url < y.url ? -1 : 1)));
    expect(ruleOf(read(xml))).toEqual([]);
    expect(checksIn(write(read(xml)))).toEqual(checksIn(xml));
  });
  it('say in XPath what they say here', () => {
    const xml = write(form({ extension: [pattern('^\\d+$'), atLeast(3)] }));
    expect(checksIn(xml).map((c) => c.formal[0])).toEqual([
      { context: 'XPath', text: "I.z = '' or string-length(I.z) >= 3" }, { context: 'XPath 2.0', text: "I.z = '' or matches(I.z, '^[0-9]+$')" }]);
    expect(limitsOf(read(xml.replace(FHIRPATH, '')))).toContainEqual(pattern('^[0-9]+$'));
  });
  it('changed or removed in the builder are written as they are now', () => {
    const back = read(write(form({ extension: [pattern('^a$'), atLeast(3)] })));
    const z = question(back);
    z.extension = z.extension.filter((e) => e.url !== FHIR.regex);
    z.extension.find((e) => e.url === FHIR.minLength).valueInteger = 5;
    expect(checksIn(write(back)).map((c) => c.formal[0].text)).toEqual(["I.z = '' or string-length(I.z) >= 5"]);
  });
  it('are reported on a question that has none, and when they are no pattern or length', () => {
    for (const z of [{ type: 'integer', extension: [pattern('a')] }, { extension: [pattern('(')] }]) {
      const issues = [];
      expect(checksIn(write(form(z), issues))).toEqual([]);
      expect(issues.some((i) => i.nodeId === 'z' && /the pattern/.test(i.message))).toBe(true);
    }
  });
});

describe('a check of another program', () => {
  const back = (check, type) => { const issues = []; const q = read(file(check, type), issues); return { q, issues }; };
  it.each(['I.z &gt; I.a', '. &gt; I.a', "I.z = '' or I.z &gt; I.a"])('%s is a rule an empty answer passes', (text) => {
    const { q, issues } = back(formula(text), 'integer');
    expect(issues.filter((i) => i.severity !== 'info')).toEqual([]);
    const [r] = ruleOf(q);
    expect(r).toMatchObject({ severity: 'error', human: 'The value does not pass a check of the form.' });
    expect([{}, { z: { valueInteger: 1 }, a: { valueInteger: 5 } }, { z: { valueInteger: 6 }, a: { valueInteger: 5 } }].map((s) => passes(r.expression, s, 'I.'))).toEqual([true, false, true]);
    expect(r.expression.split('.empty()')).toHaveLength(2);
  });
  it('about the length or the form of the text is that limit; with a message or as a warning it is a rule', () => {
    expect(limitsOf(back(formula('string-length(.) &gt;= 4')).q)).toEqual([atLeast(4)]);
    expect(limitsOf(back(formula("matches(I.z, '^x')", 'XPath 2.0')).q)).toEqual([pattern('^x')]);
    const message = '<ErrorMessage><TranslatedText>Short</TranslatedText></ErrorMessage>';
    for (const check of [formula('string-length(.) &gt;= 4', 'XPath', 'Hard', message), formula('string-length(.) &gt;= 4', 'XPath', 'Soft')]) {
      const { q } = back(check);
      expect(limitsOf(q)).toEqual([]);
      expect(['abc', 'abcd'].map((v) => passes(ruleOf(q)[0].expression, { z: { valueString: v } }, 'I.'))).toEqual([false, true]);
    }
  });
  it('a second one about the same limit stays a rule', () => {
    const { q } = back(formula("matches(I.z, 'a')") + formula("matches(I.z, 'b')"));
    expect(limitsOf(q)).toEqual([pattern('a')]);
    expect(['a', 'ab'].map((v) => passes(ruleOf(q)[0].expression, { z: { valueString: v } }, 'I.'))).toEqual([false, true]);
  });
  it.each([['len(value) > 3'.replace('>', '&gt;'), 'Python', /Python/], ['I.z + 1', 'XPath', /true\/false/], ['I.unknown &gt; 1', 'XPath', /outside/]])('%s (%s) is kept, reported and written back', (text, context, reason) => {
    const { q, issues } = back(formula(text, context));
    expect(ruleOf(q)).toEqual([]);
    expect(issues.find((i) => i.nodeId === 'I.z' && i.severity === 'warning').message).toMatch(reason);
    expect(checksIn(write(q))).toEqual(checksIn(file(formula(text, context))));
  });
  it('of an item used twice judges each copy by its own answer', () => {
    const twice = file(formula('I.z &gt; 5') + formula(`${A('I.z')}.first().valueInteger &lt; 9`, 'FHIRPath'), 'integer').replace('<ItemRef ItemOID="I.a" Mandatory="No"/>', '<ItemRef ItemOID="I.z" Mandatory="No"/>');
    const copy = read(twice).item[0].item[1];
    const rules = copy.extension.filter((e) => e.url === FHIR.constraint).map((e) => e.extension.find((x) => x.url === 'expression').valueString);
    expect(rules).toHaveLength(2);
    for (const r of rules) { expect(r).toContain("'I.z_2'"); expect(r).not.toContain("'I.z'"); }
  });
  it('a formula beside values does not count and is named', () => {
    const both = file('<RangeCheck Comparator="GE" SoftHard="Hard"><CheckValue>1</CheckValue><FormalExpression Context="XPath">I.z = 5</FormalExpression></RangeCheck>', 'integer');
    expect(ruleOf(read(both))[0].expression).toContain('>= 1');
    expect(validateOdm(parseOdm(both)).some((i) => /formula of a range check/.test(i.message))).toBe(true);
    expect(write(read(both))).not.toContain('I.z = 5');
  });
});

describe('a pattern for XPath', () => {
  it.each([['^a-b$', '^a-b$'], ['\\w', '[A-Za-z0-9_]'], ['[\\w.-]+@', '[A-Za-z0-9_.-]+@'], ['\\D', '[^0-9]'], ['(?:a|b)c', '(a|b)c'], ['a\\/b', 'a/b'], ['[a[]', '[a\\[]'], ['\\\\d', '\\\\d'],
    ['[\\D]', null], ['(?!a)', null], ['\\u0041', null], ['a\\b', null], ['(a)\\1', null], ['[^]', null], ['[]', null]])('%s is %s', (js, xpath) => {
    expect(xpathPattern(js)).toBe(xpath);
  });
});
