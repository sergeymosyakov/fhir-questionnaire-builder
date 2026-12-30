// @vitest-environment jsdom
// Rules, patterns and minimum lengths as RangeChecks with formal expressions, and back.
import { describe, it, expect } from 'vitest';
import { parseOdm, toFHIR, fromFHIR, validateOdm } from '../js/fhir/converters/odm/index.js';
import { patternFromXPath, xpathPattern } from '../js/fhir/converters/odm/pattern.js';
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
  it('of an item used twice still judges each copy after an export, a limit too', () => {
    const twice = file(formula('I.z &gt;= 1') + formula('string-length(I.z) &gt;= 3') + formula('len(v)', 'Python')).replace('<ItemRef ItemOID="I.a" Mandatory="No"/>', '<ItemRef ItemOID="I.z" Mandatory="No"/>');
    const issues = [];
    const xml = write(read(twice), issues);
    expect(parseOdm(xml).items.get('I.z').rangeChecks).toEqual(checksIn(twice));
    const copy = read(xml).item[0].item[1];
    expect(copy.extension).toContainEqual(atLeast(3));
    const text = JSON.stringify(copy.extension.filter((e) => e.url === FHIR.constraint));
    expect(text).toContain("'I.z_2'");
    expect(text).not.toContain("'I.z'");
    expect(parseOdm(xml).items.get('I.z_2').rangeChecks.map((c) => c.formal[0].context)).toContain('Python');
  });
  it('with a pattern this builder cannot use as one is a rule, or kept; either way it is written back', () => {
    const long = `^(${'a|'.repeat(300)}b)$`;
    for (const [text, valid, invalid] of [["matches(., '^\\p{L}+$')", 'Анна', 'a1'], [`matches(., '${long}')`, 'b', 'c']]) {
      const { q } = back(formula(text, 'XPath 2.0'));
      expect(limitsOf(q)).toEqual([]);
      expect([valid, invalid].map((v) => passes(ruleOf(q)[0].expression, { z: { valueString: v } }, 'I.'))).toEqual([true, false]);
      expect(checksIn(write(q))).toEqual(checksIn(file(formula(text, 'XPath 2.0'))));
    }
    const { q, issues } = back(formula("matches(., '^\\i\\c*$')", 'XPath 2.0'));
    expect([ruleOf(q), limitsOf(q)]).toEqual([[], []]);
    expect(issues.some((i) => i.nodeId === 'I.z' && /kept but not checked/.test(i.message))).toBe(true);
    expect(checksIn(write(q))).toHaveLength(1);
  });
  it.each([["matches(., concat('^', I.a, '$'))", true], ["matches(., 'abc', 'i')", false], ["matches(., '[a-z-[aeiou]]')", false]])('%s is read: %s, and the reason is true', (text, readable) => {
    const { q, issues } = back(formula(text, 'XPath 2.0'));
    expect(ruleOf(q)).toHaveLength(readable ? 1 : 0);
    if (!readable) expect(issues.find((i) => i.nodeId === 'I.z' && i.severity === 'warning').message).toMatch(/outside what can be translated/);
  });
  it('gets a translation of the sentence the import made up, beside that sentence', () => {
    const q = read(file(`<Question><TranslatedText xml:lang="en">Q</TranslatedText></Question>${formula('I.z &gt; 5')}`, 'integer'));
    question(q).extension.find((e) => e.url === FHIR.constraint).extension.find((x) => x.url === 'human')._valueString = { extension: [translation('fr', 'Trop petit')] };
    expect(checksIn(write(q))[0].messages).toEqual([{ lang: 'en', text: 'The value does not pass a check of the form.' }, { lang: 'fr', text: 'Trop petit' }]);
  });
  it('on a copy names the copy in every language that can be told, and the report names the rest', () => {
    const xpath = "matches(I.z, '^\\p{L}+$') and I.z != 'I.z'";
    const twice = file(`<RangeCheck SoftHard="Hard"><FormalExpression Context="XPath 2.0">${xpath}</FormalExpression><FormalExpression Context="Python">len(value)</FormalExpression><FormalExpression Context="SAS">I.z ne ' '</FormalExpression></RangeCheck>`).replace('<ItemRef ItemOID="I.a" Mandatory="No"/>', '<ItemRef ItemOID="I.z" Mandatory="No"/>');
    const issues = [];
    const items = parseOdm(write(read(twice), issues)).items;
    expect(items.get('I.z').rangeChecks[0].formal).toHaveLength(3);
    expect(items.get('I.z_2').rangeChecks[0].formal).toEqual([{ context: 'XPath 2.0', text: "matches(I.z_2, '^\\p{L}+$') and I.z_2 != 'I.z'" }, { context: 'Python', text: 'len(value)' }]);
    expect(issues.map((i) => i.message).filter((m) => /SAS/.test(m))).toEqual(['A check of "I.z_2" names the question it was made for, so what the file said of it in SAS is not exported.']);
  });
  it('made here keeps its FHIRPath on a copy', () => {
    const expression = `${A('z')}.empty() or ${n('z')} > 5`;
    const xml = write(form({ type: 'integer', extension: [rule(expression)] }));
    const twice = xml.replace(/(<ItemRef ItemOID="I.z"[^>]*>)/, '$1$1');
    const copy = read(write(read(twice))).item[0].item[1];
    expect(copy.extension.find((e) => e.url === FHIR.constraint).extension.find((x) => x.url === 'expression').valueString).toBe(expression.replace(/'z'/g, "'I.z_2'"));
  });
  it('with a pattern and a message judges what the pattern says', () => {
    const { q } = back(formula("matches(., '^\\d{3}\\-\\d{4}$')", 'XPath 2.0', 'Hard', '<ErrorMessage><TranslatedText>Bad</TranslatedText></ErrorMessage>'));
    expect(['555-1234', '5551234'].map((v) => passes(ruleOf(q)[0].expression, { z: { valueString: v } }, 'I.'))).toEqual([true, false]);
  });
  it('in FHIRPath passes an empty answer as well', () => {
    const { q } = back(formula(`${A('I.z')}.first().valueString.length() &lt; 5 // short`, 'FHIRPath'));
    expect([{}, { z: { valueString: 'abc' } }, { z: { valueString: 'abcdef' } }].map((s) => passes(ruleOf(q)[0].expression, s, 'I.'))).toEqual([true, true, false]);
  });
  const text = (lang, t) => `<TranslatedText${lang ? ` xml:lang="${lang}"` : ''}>${t}</TranslatedText>`;
  const spoken = (...texts) => file(`<Question>${text('en', 'Q')}</Question><RangeCheck Comparator="GE" SoftHard="Hard"><CheckValue>1</CheckValue><ErrorMessage>${texts.map((t) => text(...t)).join('')}</ErrorMessage></RangeCheck>`, 'integer');
  it.each([
    [[['en', 'Min 1'], ['de', 'Min 1'], ['fr', 'Au moins 1']]], [[['', 'Min 1'], ['en', 'Min one'], ['fr', 'Au moins 1']]], [[['en', 'Min 1'], ['x-klingon', 'wa'], ['de', 'Mindestens 1']]], [[['fr', 'Au moins 1']]],
  ])('keeps every text of its message: %j', (texts) => {
    const xml = spoken(...texts);
    expect(checksIn(write(read(xml)))[0].messages).toEqual(checksIn(xml)[0].messages);
    const q = read(xml);
    question(q).extension.find((e) => e.url === FHIR.constraint).extension.find((x) => x.url === 'human').valueString = 'New';
    const messages = checksIn(write(q))[0].messages;
    expect(messages[0]).toEqual({ lang: 'en', text: 'New' });
    for (const [lang, t] of texts) if (!['en', ''].includes(lang) && t !== 'Au moins 1') expect(messages).toContainEqual({ lang, text: t });
  });
  it('loses the translation taken out in the builder and no other', () => {
    const q = read(spoken(['en', 'Min 1'], ['de', 'Min 1'], ['fr', 'Au moins 1']));
    delete question(q).extension.find((e) => e.url === FHIR.constraint).extension.find((x) => x.url === 'human')._valueString;
    expect(checksIn(write(q))[0].messages).toEqual([{ lang: 'en', text: 'Min 1' }, { lang: 'de', text: 'Min 1' }]);
  });
  it('is written back whole on a type FHIR does not have', () => {
    const xml = file(`<RangeCheck SoftHard="Hard"><FormalExpression Context="Python">len(v)</FormalExpression><FormalExpression Context="XPath">string-length(.) &lt; 5</FormalExpression></RangeCheck>`, 'hexBinary');
    const issues = [];
    expect(checksIn(write(read(xml), issues))).toEqual(checksIn(xml));
    expect(issues.filter((i) => i.nodeId === 'I.z')).toEqual([]);
  });
  it('changed here loses its other languages with a message, and the sentence that is not true any more', () => {
    const q = read(file(`<RangeCheck SoftHard="Hard"><FormalExpression Context="XPath">I.z &gt; 5</FormalExpression><FormalExpression Context="SAS">z gt 5</FormalExpression></RangeCheck>`, 'integer'));
    const part = question(q).extension.find((e) => e.url === FHIR.constraint).extension.find((x) => x.url === 'expression');
    part.valueString = part.valueString.replace('> 5', '> 7');
    const issues = [];
    const [c] = checksIn(write(q, issues));
    expect(c.formal[0].text).toContain('I.z > 7');
    expect(c.messages).toEqual([]);
    expect(issues.find((i) => i.nodeId === 'I.z').message).toBe('A check of "I.z" was changed, so what the file said of it in SAS is not exported.');
  });
  it('that reads a question taken out of the form says so', () => {
    const q = read(file(formula('I.z &gt; I.a'), 'integer'));
    q.item[0].item.pop();
    const issues = [];
    write(q, issues);
    expect(issues.some((i) => i.nodeId === 'I.z' && /"I.a", which is not exported/.test(i.message))).toBe(true);
  });
  it('reading a variable another formula could not be told of is not out of date', () => {
    const xml = file(formula('I.z &gt; V.m') + formula('V.m', 'Python'), 'integer').replace('<ItemRef ItemOID="I.a"', '<ItemRef ItemOID="V.m" Mandatory="No"/><ItemRef ItemOID="I.a"')
      .replace('<ItemDef OID="I.a"', '<ItemDef OID="V.m" Name="m" DataType="integer"><Alias Context="fhir.variable" Name="margin"/></ItemDef><ItemDef OID="I.a"');
    const issues = [];
    expect(checksIn(write(read(xml), issues))).toEqual(checksIn(xml));
    expect(issues.filter((i) => i.nodeId === 'I.z')).toEqual([]);
  });
  it('on a rule whose message is formatted says that the formatting is lost', () => {
    const q = form({ extension: [rule('true')] });
    question(q).extension[0].extension[3]._valueString = { extension: [{ url: 'http://hl7.org/fhir/StructureDefinition/rendering-xhtml', valueString: '<b>No.</b>' }] };
    const issues = [];
    write(q, issues);
    expect(issues.some((i) => i.nodeId === 'z' && /formatting of a rule's message/.test(i.message))).toBe(true);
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
    ['^[\\w-.]+@[\\w-]+$', '^[A-Za-z0-9_\\-.]+@[A-Za-z0-9_-]+$'], ['[+-\\w]', '[+\\-A-Za-z0-9_]'], ['[\\d-z]', '[0-9\\-z]'], ['[^-a]', '[^-a]'], ['a{,3}', 'a\\{,3\\}'], ['a{2,}]', 'a{2,}\\]'], ['[a-c-e]', '[a-c\\-e]'],
    ['[\\D]', null], ['[ab', null], ['a\\', null], ['(?!a)', null], ['\\u0041', null], ['a\\b', null], ['(a)\\1', null], ['[^]', null], ['[]', null]])('%s is %s', (js, xpath) => {
    expect(xpathPattern(js)).toBe(xpath);
  });
  it.each(['^[\\w-.]+@([\\w-]+\\.)+[\\w-]{2,4}$', '^[\\w-_]+$', '^[+-\\w]+$', '^[\\d-z]+$', '^[^\\w-.]+$', '^a{,3}$', '^x]$', '^[--/]+$', '^\\(?\\d{3}\\)?[- ]\\d{4}$'])('%s accepts the same texts there', (js) => {
    const there = new RegExp(xpathPattern(js), 'su'); // the strict mode refuses what XPath does
    for (const text of ['a-b', 'a,b', 'a.b', 'me@x-y.org', 'a_b', '5-z', '-', '/', '%', '`', 'a{,3}', 'aaa', 'x]', '555-1234', '(555) 1234', '']) expect(there.test(text), text).toBe(new RegExp(js).test(text));
  });
  it.each([['^\\p{L}+$', ['Анна', 'Anna'], ['a1']], ['^\\w+$', ['é', 'a_1'], ['a-b']], ['^\\W$', ['-'], ['é']], ['^\\d{3}\\-\\d{4}$', ['555-1234'], ['5551234']], ['^[\\w.-]+$', ['a-é.'], ['a b']], ['^\\d{2}\\/\\d{4}\\_$', ['12/2026_'], ['12-2026_']], ['^(?:ab)+\\b(?!c)', ['abab'], ['abc']]])('%s of another program accepts what it means', (xpath, good, bad) => {
    const re = new RegExp(patternFromXPath(xpath).text, 'su');
    expect([...good, ...bad].map((t) => re.test(t))).toEqual([...good.map(() => true), ...bad.map(() => false)]);
  });
  it.each(['^\\i\\c*$', '[a-z-[aeiou]]', '(?i)abc', '(?<a>b)', '\\p{IsGreek}', '\\x41', '[\\W]', '(a'])('%s cannot be read', (xpath) => { expect(patternFromXPath(xpath)).toBeNull(); });
});
