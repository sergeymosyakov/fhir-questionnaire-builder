// @vitest-environment jsdom
// Answers one ODM item cannot hold: several options, a free answer, repeated questions, units, references, code systems.
import { describe, it, expect } from 'vitest';
import { parseOdm, validateOdm, toFHIR, fromFHIR } from '../js/fhir/converters/odm/index.js';
import { compareValue } from '../js/eval.js';
import { FHIR } from '../js/fhir/urls/fhir.js';
import { loadFhirpath } from './helpers/fhirpath-node.js';

const fhirpath = loadFhirpath();
const UCUM = 'http://unitsofmeasure.org';
const quest = (...item) => ({ resourceType: 'Questionnaire', status: 'draft', title: 'T', item });
const write = (q, issues = []) => fromFHIR(q, { issues, fhirpath, now: '2026-01-01T00:00:00Z' });
const load = (xml, issues = []) => toFHIR(parseOdm(xml), { issues });
const find = (items, id) => { for (const i of items ?? []) { const hit = i.linkId === id ? i : find(i.item, id); if (hit) return hit; } return null; };
const x = (type, more = {}) => ({ linkId: 'x', type, text: 'X', ...more });
const options = (...codes) => codes.map((code) => ({ valueCoding: { code, display: code.toUpperCase() } }));
const many = (more = {}) => x('choice', { repeats: true, answerOption: options('a', 'b'), ...more });
const open = (more = {}) => x('open-choice', { answerOption: options('a', 'b'), ...more });
const answer = (id, tail = '') => `%resource.repeat(item).where(linkId='${id}').answer${tail}`;
const expr = (url, expression) => ({ url, valueExpression: { language: 'text/fhirpath', expression } });
const formula = (item, url) => item.extension?.find((e) => e.url === url)?.valueExpression?.expression;
const ext = (item, url) => (item.extension ?? []).filter((e) => e.url === url);
const own = (item) => ({ ...item, extension: undefined }); // without what only the export needs
const codes = (item) => item.answerOption.map((o) => o.valueCoding.code);
const labels = (item) => item.answerOption.map((o) => o.valueCoding.display);
const ids = (items) => items.map((i) => i.linkId);
const refs = (xml, group) => parseOdm(xml).itemGroups.get(group).itemRefs.map((r) => r.oid);
const warnings = (issues) => issues.filter((i) => i.severity !== 'info').map((i) => i.message);
const itemDef = (xml, oid) => new RegExp(` *<ItemDef OID="${oid.replace(/\./g, '\\.')}"[^]*?</ItemDef>\n`).exec(xml)[0];
const formal = (xml, tag) => [...xml.matchAll(new RegExp(`<${tag} [^]*?</${tag}>`, 'g'))].flatMap(([d]) => [...d.matchAll(/<FormalExpression Context="([^"]*)">([^<]*)</g)].map((m) => [m[1], m[2]]));

/** Writes, loads and writes again: nothing may be lost or renamed on the second trip. */
function trip(q) {
  const issues = [];
  const xml = write(q, issues);
  expect(validateOdm(parseOdm(xml))).toEqual([]);
  const heard = [];
  const back = load(xml, heard);
  expect(warnings(heard)).toEqual([]);
  expect(write(back)).toBe(xml);
  return { xml, back, issues };
}

describe('several answers of a choice', () => {
  it('are a yes/no item each, and one question again', () => {
    const { xml, back, issues } = trip(quest({ linkId: 'before', type: 'string', text: 'B' }, many(), { linkId: 'after', type: 'string', text: 'A' }));
    expect(refs(xml, 'IG.F.1.main')).toEqual(['I.before', 'I.x.a', 'I.x.b', 'I.after']);
    const { items } = parseOdm(xml);
    expect(['I.x.a', 'I.x.b'].map((o) => [items.get(o).dataType, items.get(o).question[0].text])).toEqual([['boolean', 'X: A'], ['boolean', 'X: B']]);
    expect(ids(back.item[0].item)).toEqual(['I.before', 'I.x', 'I.after']);
    expect(own(find(back.item, 'I.x'))).toMatchObject({ type: 'choice', repeats: true, text: 'X', answerOption: options('a', 'b') });
    expect(issues).toEqual([]);
  });
  it('keep the help text, codes, scores, condition, translations and settings of the question', () => {
    const tr = (text) => ({ extension: [{ url: FHIR.translation, extension: [{ url: 'lang', valueCode: 'fr' }, { url: 'content', valueString: text }] }] });
    const item = many({
      _text: tr('Question'), code: [{ system: 'http://loinc.org', code: '1' }], readOnly: true, enableWhen: [{ question: 'n', operator: '=', answerInteger: 1 }],
      answerOption: [{ valueCoding: { code: 'a', display: 'A', extension: [{ url: FHIR.ordinalValue, valueDecimal: 3 }] }, _valueCoding: { _display: tr('Un') }, initialSelected: true }, { valueCoding: { code: 'b', display: 'B' }, initialSelected: true }],
      item: [{ linkId: 'h', type: 'display', text: 'Help', extension: [{ url: FHIR.itemControl, valueCodeableConcept: { coding: [{ code: 'help' }] } }] }],
    });
    const { xml, back } = trip({ ...quest({ linkId: 'n', type: 'integer', text: 'N' }, item), language: 'en' });
    const q = find(back.item, 'I.x');
    for (const key of ['_text', 'code', 'readOnly', 'answerOption']) expect(q[key]).toEqual(item[key]);
    expect(q.item[0].text).toBe('Help');
    expect(formula(q, FHIR.enableWhenExpression)).toContain("linkId='I.n'");
    expect(parseOdm(xml).items.get('I.x.a').question).toEqual([{ lang: 'en', text: 'X: A' }, { lang: 'fr', text: 'Question: Un' }]);
    expect(parseOdm(xml).itemGroups.get('IG.F.1.main').itemRefs.slice(1).map((r) => r.conditionOid)).toEqual(['CD.x', 'CD.x']);
  });
  it('are required and limited in number by checks on the first item', () => {
    const limits = [{ url: FHIR.minOccurs, valueInteger: 1 }, { url: FHIR.maxOccurs, valueInteger: 2 }];
    const { xml, back } = trip(quest(many({ required: true, extension: limits })));
    const checks = parseOdm(xml).items.get('I.x.a').rangeChecks.map((c) => c.formal[0].text);
    expect(checks).toEqual(["I.x.a = 'true' or I.x.b = 'true'", "if(I.x.a = 'true', 1, 0) + if(I.x.b = 'true', 1, 0) >= 1", "if(I.x.a = 'true', 1, 0) + if(I.x.b = 'true', 1, 0) <= 2"]);
    const q = find(back.item, 'I.x');
    expect(q.required).toBe(true);
    expect([...ext(q, FHIR.minOccurs), ...ext(q, FHIR.maxOccurs), ...ext(q, FHIR.constraint)]).toEqual(limits);
    const box = itemDef(xml, 'I.x.a');
    const edited = find(load(xml.replace(box, box.replace(/ *<RangeCheck SoftHard="Hard">\n *<FormalExpression Context="XPath">I\.x\.a = 'true' or[^]*?<\/RangeCheck>\n/, '').replace('&lt;= 2', '&lt;= 1'))).item, 'I.x');
    expect(edited.required).toBeUndefined();
    expect(ext(edited, FHIR.maxOccurs)[0].valueInteger).toBe(1);
  });
  it('count, contain and filter in XPath, and an edit of it counts', () => {
    const calc = (linkId, type, expression) => ({ linkId, type, text: linkId, readOnly: true, extension: [expr(FHIR.calculatedExpression, expression)] });
    const { xml, back } = trip(quest(many(), calc('c', 'integer', answer('x', '.count()')), calc('t', 'boolean', `'a' in ${answer('x', '.valueCoding.code')}`)));
    expect(formal(xml, 'MethodDef').filter(([c]) => c === 'XPath').map(([, t]) => t)).toEqual(["if(I.x.a = 'true', 1, 0) + if(I.x.b = 'true', 1, 0)", "I.x.a = 'true'"]);
    expect(formula(find(back.item, 'I.c'), FHIR.calculatedExpression)).toBe(answer('I.x', '.count()'));
    const edited = formula(find(load(xml.replace(">I.x.a = 'true'<", ">I.x.b = 'true'<")).item, 'I.t'), FHIR.calculatedExpression);
    const ticked = (...c) => ({ resourceType: 'QuestionnaireResponse', item: [{ linkId: 'I.x', answer: c.map((code) => ({ valueCoding: { code } })) }] });
    expect([ticked('a'), ticked('b'), ticked('a', 'b')].map((r) => fhirpath.evaluate(r, edited, { resource: r })[0])).toEqual([false, true, true]);
  });
  it('take OIDs no other question has', () => {
    const { xml } = trip(quest(many({ answerOption: options('a b', 'a_b') }), { linkId: 'x.a_b', type: 'string', text: 'Y' }));
    const oids = [...parseOdm(xml).items.keys()];
    expect(new Set(oids).size).toBe(4);
  });

  describe('edited in another program', () => {
    const xml = write(quest(many({ extension: [] }), { linkId: 't', type: 'string', text: 'T', enableWhen: [{ question: 'x', operator: '=', answerCoding: { code: 'a' } }] }));
    const after = (edit, issues = []) => load(edit(xml), issues);
    const dropRef = (oid) => (s) => s.replace(new RegExp(` *<ItemRef ItemOID="${oid.replace(/\./g, '\\.')}"[^>]*/>\n`), '');
    it('an option gets a new label', () => {
      const q = find(after((s) => s.replace('>X: B<', '>X: Bee<')).item, 'I.x');
      expect([q.text, labels(q)]).toEqual(['X', ['A', 'Bee']]);
    });
    it('the question gets a new text', () => {
      const q = find(after((s) => s.replace('>X: A<', '>New: A<').replace('>X: B<', '>New: B<')).item, 'I.x');
      expect([q.text, labels(q)]).toEqual(['New', ['A', 'B']]);
    });
    it('an option is taken out', () => {
      expect(codes(find(after(dropRef('I.x.b')).item, 'I.x'))).toEqual(['a']);
    });
    it('the definition of the question itself is taken out', () => {
      const q = find(after((s) => s.replace(itemDef(s, 'I.x'), '')).item, 'I.x');
      expect([q.text, q.repeats, codes(q), labels(q)]).toEqual(['X', true, ['a', 'b'], ['A', 'B']]);
    });
    it.each([
      ['an option is another kind of item', (s) => s.replace(itemDef(s, 'I.x.b'), itemDef(s, 'I.x.b').replace('boolean', 'integer'))],
      ['an option has a condition of its own', (s) => s.replace(/(ItemOID="I\.x\.b"[^/]*)\/>/, '$1 CollectionExceptionConditionOID="CD.t"/>')],
    ])('%s: they stay questions, and formulas read those', (_, edit) => {
      const issues = [];
      const back = after(edit, issues);
      expect(ids(back.item[0].item)).toEqual(['I.x.a', 'I.x.b', 'I.t']);
      expect(warnings(issues)[0]).toMatch(/"I\.x\.a", "I\.x\.b" were parts of the answer of "I\.x"\. Something of it was changed/);
      expect(formula(find(back.item, 'I.t'), FHIR.enableWhenExpression)).toContain("linkId='I.x.a'");
    });
  });
});

describe('a free answer beside the options', () => {
  it('is a text item asked for once "Other" is chosen, and an open choice again', () => {
    const { xml, back, issues } = trip(quest(open({ required: true })));
    const { itemGroups, conditions, codeLists } = parseOdm(xml);
    const [, text] = itemGroups.get('IG.F.1.main').itemRefs;
    expect([text.oid, text.mandatory, conditions.get(text.conditionOid).formal[0].text]).toEqual(['I.x.other', true, "not(I.x = 'other')"]);
    expect([...codeLists.values()][0].items.map((i) => i.coded)).toEqual(['a', 'b', 'other']);
    expect(own(find(back.item, 'I.x'))).toMatchObject({ type: 'open-choice', required: true, answerOption: options('a', 'b') });
    expect(back.item[0].item).toHaveLength(1);
    expect(issues).toEqual([]);
  });
  it('keeps its label, and takes a code no option has', () => {
    const { xml, back } = trip(quest(open({ answerOption: options('a', 'other'), extension: [{ url: FHIR.openLabel, valueString: 'Which?' }] })));
    expect(xml).toContain('CodedValue="other_2"');
    const q = find(back.item, 'I.x');
    expect(ext(q, FHIR.openLabel)[0].valueString).toBe('Which?');
    expect(codes(q)).toEqual(['a', 'other']);
  });
  it('stands beside several chosen options too', () => {
    const { xml, back } = trip(quest(open({ repeats: true })));
    expect(refs(xml, 'IG.F.1.main')).toEqual(['I.x.a', 'I.x.b', 'I.x.other', 'I.x.otherText']);
    expect(own(find(back.item, 'I.x'))).toMatchObject({ type: 'open-choice', repeats: true, answerOption: options('a', 'b') });
  });
  it('has no condition where the options are in a value set', () => {
    const { back } = trip(quest(x('open-choice', { answerValueSet: 'http://vs' })));
    expect(own(find(back.item, 'I.x'))).toMatchObject({ type: 'open-choice', answerValueSet: 'http://vs' });
  });
  it('may be what the question starts with', () => {
    const { back } = trip(quest(open({ initial: [{ valueString: 'typed' }] })));
    expect(find(back.item, 'I.x').initial).toEqual([{ valueString: 'typed' }]);
  });
  it.each([
    ['its condition is another one', (s) => s.replace("not(I.x = 'other')", "not(I.x = 'a')"), /changed, moved or copied/],
    ['its option is taken out', (s) => s.replace(/ *<CodeListItem CodedValue="other">[^]*?<\/CodeListItem>\n/, ''), /option for it is not beside it/],
    ['a formula asks for its option', (s) => s.replace("not((I.x = 'a'))", "not(I.x = 'other')").replace('CD.t"', 'CD.t"'), /A formula asks/],
  ])('stays a question when %s', (_, edit, why) => {
    const issues = [];
    const back = load(edit(write(quest(open(), { linkId: 't', type: 'string', text: 'T', enableWhen: [{ question: 'x', operator: '=', answerCoding: { code: 'a' } }] }))), issues);
    expect(find(back.item, 'I.x').type).toBe('choice');
    expect(find(back.item, 'I.x.other').type).toBe('string');
    expect(warnings(issues).join()).toMatch(why);
  });
});

describe('a question asked again and again', () => {
  const s = (linkId, more = {}) => ({ linkId, type: 'string', text: linkId.toUpperCase(), ...more });
  const g = (linkId, item, more = {}) => ({ linkId, type: 'group', text: linkId.toUpperCase(), item, ...more });
  const shape = (items) => items.map((i) => (i.type === 'group' ? [i.linkId, !!i.repeats, shape(i.item)] : i.repeats ? `${i.linkId}*` : i.linkId));
  it('is a repeating group, and a question at its place again', () => {
    const { xml, back, issues } = trip(quest(g('g', [s('r', { repeats: true }), s('a'), s('b', { repeats: true, required: true }), s('c')])));
    expect(parseOdm(xml).forms[0].itemGroupRefs.map((r) => [r.oid, r.mandatory])).toEqual([['IG.g', false], ['IG.r', false], ['IG.b', true]]);
    expect(parseOdm(xml).itemGroups.get('IG.b').repeating).toBe(true);
    expect(shape(back.item)).toEqual([['IG.g', false, ['I.r*', 'I.a', 'I.b*', 'I.c']]]);
    expect(issues).toEqual([]);
  });
  it('makes its group the repeating one when nothing else is in it', () => {
    const { xml, back } = trip(quest(g('g', [s('a', { repeats: true }), s('b', { repeats: true })]), s('c', { repeats: true })));
    expect(parseOdm(xml).forms[0].itemGroupRefs.map((r) => r.oid)).toEqual(['IG.g', 'IG.b', 'IG.F.1.main']);
    expect(shape(back.item)).toEqual([['IG.g', false, ['I.a*', 'I.b*']], ['IG.F.1.main', false, ['I.c*']]]);
  });
  it('is asked while its group is, and while its own condition holds', () => {
    const when = (n) => ({ enableWhen: [{ question: 'n', operator: '=', answerInteger: n }] });
    const n = { linkId: 'n', type: 'integer', text: 'N' };
    const { xml, back } = trip(quest(n, g('g', [s('a'), s('b', { repeats: true }), s('c', { repeats: true, ...when(2) })], when(1)), g('h', [s('d'), s('e', { repeats: true, ...when(3) })])));
    const [, ...groups] = parseOdm(xml).forms[0].itemGroupRefs;
    expect(groups.map((r) => r.conditionOid)).toEqual(['CD.g', 'CD.g', 'CD.g', undefined, 'CD.e']);
    expect(['I.b', 'I.c', 'I.e'].map((id) => /= (\d)\)/.exec(formula(find(back.item, id), FHIR.enableWhenExpression) ?? '')?.[1])).toEqual([undefined, '2', '3']);
  });
  it('holds a choice from a value set too', () => {
    const { back } = trip(quest(s('a'), x('open-choice', { repeats: true, answerValueSet: 'http://vs' })));
    expect(own(find(back.item, 'I.x'))).toMatchObject({ type: 'open-choice', repeats: true, answerValueSet: 'http://vs' });
  });
  it('inside a repeating group is one answer for other programs, which is said, and comes back', () => {
    const { back, issues } = trip(quest(g('g', [s('a', { repeats: true }), many()], { repeats: true })));
    expect(warnings(issues)).toEqual(['"a" takes several answers inside a repeating group; ODM groups do not nest, so other programs take one answer.']);
    expect(shape(back.item)).toEqual([['IG.g', true, ['I.a*', 'I.x*']]]);
  });
  it('stays a repeating group when its group is gone or another question was put into it', () => {
    const xml = write(quest(g('g', [s('a'), s('b', { repeats: true })])));
    expect(shape(load(xml.replace(/ *<ItemGroupRef ItemGroupOID="IG\.g"[^>]*\/>\n/, '')).item)).toEqual([['IG.b', true, ['I.b']]]);
    const issues = [];
    const more = load(xml.replace(/(<ItemRef ItemOID="I\.b"[^>]*\/>)/, '$1<ItemRef ItemOID="N" OrderNumber="2" Mandatory="No"/>').replace('<ItemDef ', '<ItemDef OID="N" Name="N" DataType="text"/><ItemDef '), issues);
    expect(shape(more.item)).toEqual([['IG.g', false, ['I.a']], ['IG.b', true, ['I.b', 'N']]]);
    expect(warnings(issues)[0]).toMatch(/held the answers of one question/);
  });
});

describe('units', () => {
  const unit = (code, display = code) => ({ system: UCUM, code, display });
  it('of a quantity are measurement units with their codes', () => {
    const item = x('quantity', { extension: [unit('kg'), unit('[lb_av]', 'lb')].map((valueCoding) => ({ url: FHIR.unitOption, valueCoding })), initial: [{ valueQuantity: { value: 5, unit: 'kg', system: UCUM, code: 'kg' } }] });
    const { xml, back } = trip(quest(item));
    expect(parseOdm(xml).units.map((u) => [u.name, u.aliases])).toEqual([['kg', [{ context: UCUM, name: 'kg' }]], ['lb', [{ context: UCUM, name: '[lb_av]' }]]]);
    expect(xml).toContain('DataType="float"');
    const q = find(back.item, 'I.x');
    expect([q.type, q.initial, ext(q, FHIR.unitOption)]).toEqual(['quantity', item.initial, item.extension]);
  });
  it('of a number stays with it', () => {
    const { back } = trip(quest(x('decimal', { extension: [{ url: FHIR.unit, valueCoding: unit('kg') }] })));
    expect([find(back.item, 'I.x').type, ext(find(back.item, 'I.x'), FHIR.unit)[0].valueCoding]).toEqual(['decimal', unit('kg')]);
  });
  it('a quantity that names none says what other programs miss', () => {
    const { back, issues } = trip(quest(x('quantity')));
    expect(find(back.item, 'I.x').type).toBe('quantity');
    expect(issues[0]).toMatchObject({ severity: 'info', message: '"x" is a quantity whose units are not listed: other programs record the number only.' });
  });
  it('a fixed quantity is a calculation of its number; an edit of it keeps the unit', () => {
    const q = quest(x('quantity', { readOnly: true, extension: [{ url: FHIR.unitOption, valueCoding: unit('kg') }], initial: [{ valueQuantity: { value: 5, unit: 'kg' } }] }));
    const { xml, back } = trip(q);
    expect(formal(xml, 'MethodDef')).toEqual([['XPath', '5']]);
    expect(find(back.item, 'I.x').initial).toEqual(q.item[0].initial);
    expect(find(load(xml.replace('>5<', '>7<')).item, 'I.x').initial).toEqual([{ valueQuantity: { value: 7, unit: 'kg' } }]);
  });
  it.each([[['kg'], 'decimal', FHIR.unit], [['kg', 'lb'], 'quantity', FHIR.unitOption]])('of a file of another program: %j', (names, type, url) => {
    const file = `<ODM xmlns="http://www.cdisc.org/ns/odm/v1.3" ODMVersion="1.3.2"><Study OID="S"><GlobalVariables><StudyName>S</StudyName></GlobalVariables><BasicDefinitions>${names.map((n) => `<MeasurementUnit OID="U.${n}" Name="${n}"><Symbol><TranslatedText>${n}</TranslatedText></Symbol></MeasurementUnit>`).join('')}</BasicDefinitions><MetaDataVersion OID="M" Name="M"><FormDef OID="F" Name="F" Repeating="No"><ItemGroupRef ItemGroupOID="G" Mandatory="Yes"/></FormDef><ItemGroupDef OID="G" Name="G" Repeating="No"><ItemRef ItemOID="I" Mandatory="No"/></ItemGroupDef><ItemDef OID="I" Name="I" DataType="float">${names.map((n) => `<MeasurementUnitRef MeasurementUnitOID="U.${n}"/>`).join('')}<RangeCheck Comparator="GE" SoftHard="Hard"><CheckValue>1</CheckValue></RangeCheck></ItemDef></MetaDataVersion></Study></ODM>`;
    const q = load(file);
    const item = find(q.item, 'I');
    expect([item.type, ext(item, url).map((e) => e.valueCoding.code)]).toEqual([type, names]);
    const again = parseOdm(write(q));
    expect([again.items.get('I').units, again.items.get('I').rangeChecks[0].values]).toEqual([names.map((n) => `U.${n}`), ['1']]);
    item.extension = item.extension.filter((e) => e.url !== url);
    expect(parseOdm(write(q)).items.get('I').units).toEqual([]);
  });
});

describe('references and code systems', () => {
  it('a reference is a text that is one again, with what it may name', () => {
    const { xml, back } = trip(quest(x('reference', { extension: ['Patient', 'Device'].map((valueCode) => ({ url: FHIR.referenceResource, valueCode })) })));
    expect(xml).toContain('Name="Patient Device"');
    expect([find(back.item, 'I.x').type, ext(find(back.item, 'I.x'), FHIR.referenceResource).map((e) => e.valueCode)]).toEqual(['reference', ['Patient', 'Device']]);
    expect(find(load(xml.replace('DataType="text"', 'DataType="integer"')).item, 'I.x').type).toBe('integer');
  });
  it('the code system of an option is an alias that repeats its code; other aliases are kept', () => {
    const { xml, back } = trip(quest(x('choice', { answerOption: [{ valueCoding: { system: 'http://s', code: 'a', display: 'A' } }, ...options('b')] })));
    expect(find(back.item, 'I.x').answerOption.map((o) => o.valueCoding.system)).toEqual(['http://s', undefined]);
    const foreign = '<Alias Context="nci:ExtCodeID" Name="C1"/>';
    const q = load(xml.replace('<Alias Context="http://s" Name="a"/>', foreign));
    expect(find(q.item, 'I.x').answerOption[0].valueCoding.system).toBeUndefined();
    expect(write(q)).toContain(foreign);
  });
  it('a system that is no address is said', () => {
    const issues = [];
    write(quest(x('choice', { answerOption: [{ valueCoding: { system: 'local', code: 'a' } }] })), issues);
    expect(warnings(issues)[0]).toMatch(/the code system of the answer options/);
  });
});

describe('a rule on such an answer', () => {
  const coding = (code) => ({ valueCoding: { code } });
  const kg = (value, unit = 'kg') => ({ valueQuantity: { value, unit, code: unit } });
  const units = (...list) => list.map((code) => ({ url: FHIR.unitOption, valueCoding: { code, display: code } }));
  // the value the builder compares
  const held = (a) => a.valueString ?? a.valueInteger ?? a.valueQuantity ?? a.valueReference ?? a.valueCoding;
  const tick = (codes1, typed) => `${['a', 'b'].map((c) => `<I.x.${c}>${codes1.includes(c)}</I.x.${c}>`).join('')}<I.x.other>${!!typed}</I.x.other><I.x.otherText>${typed ?? ''}</I.x.otherText>`;
  const several = [[[], tick([])], [[coding('a')], tick(['a'])], [[coding('b')], tick(['b'])], [[coding('a'), coding('b')], tick(['a', 'b'])], [[coding('a'), { valueString: 'w' }], tick(['a'], 'w')], [[{ valueString: 'w' }], tick([], 'w')]];
  const typed = [[[], '<I.x/><I.x.other/>'], [[coding('a')], '<I.x>a</I.x><I.x.other/>'], [[{ valueString: 'w' }], '<I.x>other</I.x><I.x.other>w</I.x.other>'], [[{ valueString: 'v' }], '<I.x>other</I.x><I.x.other>v</I.x.other>']];
  const quantities = [[[], '<I.x/>'], [[kg(5)], '<I.x>5</I.x>'], [[kg(6)], '<I.x>6</I.x>'], [[kg(5, 'lb')], null]];
  const texts = [[[], '<I.x/>'], [[{ valueString: 'v' }], '<I.x>v</I.x>'], [[{ valueString: 'v' }, { valueString: 'w' }], '<I.x>v</I.x><I.x>w</I.x>']];
  const patients = [[[], '<I.x/>'], [[{ valueReference: { reference: 'Patient/1' } }], '<I.x>Patient/1</I.x>'], [[{ valueReference: { reference: 'Patient/2' } }], '<I.x>Patient/2</I.x>']];
  const free = open({ repeats: true });
  const weight = x('quantity', { extension: units('kg') });
  const cases = [
    ...['=', '!='].flatMap((operator) => [
      ['several options', free, { operator, answerCoding: { code: 'a' } }, several], ['several options, the free one', free, { operator, answerString: 'w' }, several], ['an open choice', open(), { operator, answerCoding: { code: 'a' } }, typed],
      ['an open choice, the free answer', open(), { operator, answerString: 'w' }, typed], ['a quantity', weight, { operator, answerQuantity: { value: 5, code: 'kg' } }, quantities.slice(0, 3)], // it is answered in kg only
      ['a quantity of several units', x('quantity', { extension: units('kg', 'lb') }), { operator, answerQuantity: { value: 5, code: 'kg' } }, quantities], ['a reference', x('reference'), { operator, answerReference: { reference: 'Patient/1' } }, patients],
      ['a repeated text', x('string', { repeats: true }), { operator, answerString: 'v' }, operator === '=' ? texts : texts.map(([a]) => [a, null])],
    ]),
    ...[true, false].flatMap((answerBoolean) => [['several options', free, { operator: 'exists', answerBoolean }, several], ['an open choice', open(), { operator: 'exists', answerBoolean }, typed], ['a repeated text', x('string', { repeats: true }), { operator: 'exists', answerBoolean }, answerBoolean ? texts : texts.slice(0, 2)]]),
    ['a quantity', weight, { operator: '>', answerQuantity: { value: 5, code: 'kg' } }, quantities],
    ['a quantity of several units', x('quantity', { extension: units('kg', 'lb') }), { operator: '>', answerQuantity: { value: 5, code: 'kg' } }, quantities],
  ];
  it.each(cases.map((c) => [`${c[2].operator}${c[2].answerBoolean ?? ''}`, ...c]))('"%s" on %s means the same in the builder, in the file and after loading it', (_, __, item, rule, probes) => {
    const { xml, back } = trip(quest(item, { linkId: 't', type: 'string', text: 'T', enableWhen: [{ question: 'x', ...rule }] }));
    const { formal: said } = parseOdm(xml).conditions.get('CD.t');
    const xpath = said.find((f) => f.context === 'XPath')?.text;
    const loaded = formula(find(back.item, 'I.t'), FHIR.enableWhenExpression);
    for (const [answers, data] of probes) {
      const shown = answers.length ? answers.some((a) => compareValue(held(a).code !== undefined && a.valueQuantity === undefined ? held(a).code : a.valueQuantity ? { value: a.valueQuantity.value, unit: a.valueQuantity.code } : held(a), rule)) : compareValue(undefined, rule);
      const response = { resourceType: 'QuestionnaireResponse', item: answers.length ? [{ linkId: 'I.x', answer: answers }] : [] };
      expect(fhirpath.evaluate(response, loaded, { resource: response })[0] === true, `loaded: ${JSON.stringify(answers)}`).toBe(shown);
      if (!xpath || data === null) continue;
      const doc = new DOMParser().parseFromString(`<f>${data}</f>`, 'application/xml');
      expect(doc.evaluate(`boolean(${xpath})`, doc.documentElement, null, 3).booleanValue, `XPath: ${JSON.stringify(answers)}`).toBe(!shown);
    }
    if (!/several units/.test(__) || rule.operator === '>') expect(xpath).toBeDefined();
  });
});

// Every part of an answer says something the one question can hold, or it stays apart: nothing an editor of the file did is dropped in silence.
describe('an edit of the parts in another program', () => {
  const T = { linkId: 't', type: 'string', text: 'T' };
  const inDef = (oid, edit) => (s) => { const d = itemDef(s, oid); const now = edit(d); if (now === d) throw new Error(`nothing edited in ${oid}`); return s.replace(d, now); };
  const swap = (from, to) => (s) => { const now = s.replace(from, to); if (now === s) throw new Error(`no ${from}`); return now; };
  const dropRef = (oid) => swap(new RegExp(` *<ItemRef ItemOID="${oid.replace(/\./g, '\\.')}"[^>]*/>\n`), '');
  const mandatory = (oid) => swap(new RegExp(`(ItemOID="${oid.replace(/\./g, '\\.')}"[^>]*Mandatory=)"No"`), '$1"Yes"');
  const alias = (d) => d.replace('</ItemDef>', '<Alias Context="SDTM" Name="S"/></ItemDef>');
  const help = [{ linkId: 'h', type: 'display', text: 'Help', extension: [{ url: FHIR.itemControl, valueCodeableConcept: { coding: [{ code: 'help' }] } }] }];
  const of = (q, edit) => { const issues = []; const back = load(edit(write(q)), issues); return { back, issues, q: find(back.item, 'I.x'), said: issues.map((i) => i.message).join('\n') }; };
  const three = (more = {}) => many({ answerOption: options('a', 'b', 'c'), ...more });
  const check = (text, message = 'M') => inDef('I.x.a', swap('      <Alias', `      <RangeCheck SoftHard="Hard"><FormalExpression Context="XPath">${text}</FormalExpression><ErrorMessage><TranslatedText>${message}</TranslatedText></ErrorMessage></RangeCheck>\n      <Alias`));

  it('an option added to the code list is an option of the question', () => {
    const { q } = of(quest(three()), swap(/(<CodeListItem CodedValue="b">)/, '<CodeListItem CodedValue="n"><Decode><TranslatedText>New</TranslatedText></Decode></CodeListItem>$1'));
    expect([codes(q), labels(q)]).toEqual([['a', 'n', 'b', 'c'], ['A', 'New', 'B', 'C']]);
  });
  it('a label edited in the code list, and the text of the question edited in its own definition, count', () => {
    const { q } = of(quest(many()), (s) => inDef('I.x', swap('>X<', '>Symptoms<'))(swap('>B<', '>Banana<')(s)));
    expect([q.text, labels(q)]).toEqual(['Symptoms', ['A', 'Banana']]);
    const both = of(quest(many()), (s) => inDef('I.x', swap('>X<', '>Symptoms<'))(inDef('I.x.b', swap('>X: B<', '>X: Bee<'))(s))).q;
    expect([both.text, labels(both)]).toEqual(['Symptoms', ['A', 'Bee']]);
  });
  it('a question renamed before options with a colon of their own keeps them whole', () => {
    const colon = many({ answerOption: [{ valueCoding: { code: 'a', display: '1: low' } }, { valueCoding: { code: 'b', display: '1: high' } }] });
    const { q } = of(quest(colon), (s) => s.replaceAll('>X: 1', '>Dose: 1'));
    expect([q.text, labels(q)]).toEqual(['Dose', ['1: low', '1: high']]);
  });
  it('an option taken out, the first or the last, leaves the help text, the required flag, the limits and the rules', () => {
    const rule = { url: FHIR.constraint, extension: [{ url: 'key', valueId: 'k' }, { url: 'severity', valueCode: 'error' }, { url: 'expression', valueString: `'b' in ${answer('x', '.valueCoding.code')}` }, { url: 'human', valueString: 'B, please' }] };
    const limited = three({ required: true, item: help, extension: [{ url: FHIR.minOccurs, valueInteger: 1 }, { url: FHIR.maxOccurs, valueInteger: 2 }, rule] });
    for (const [oid, left] of [['I.x.a', ['b', 'c']], ['I.x.c', ['a', 'b']]]) {
      const { q, issues, said } = of(quest(limited), dropRef(oid));
      expect([codes(q), q.required, q.item[0].text, ext(q, FHIR.minOccurs)[0].valueInteger, ext(q, FHIR.maxOccurs)[0].valueInteger, ext(q, FHIR.constraint).length]).toEqual([left, true, 'Help', 1, 2, 1]);
      expect(warnings(issues)).toEqual([]);
      expect(said).toMatch(/has no item in the file any more, so it is no option of "I\.x"/);
    }
  });
  it('options in another order are in that order, with the settings of the question', () => {
    const { q } = of(quest(many({ required: true, item: help })), (s) => { const [a] = /^ *<ItemRef ItemOID="I\.x\.a".*\n/m.exec(s); return s.replace(a, '').replace(/(^ *<ItemRef ItemOID="I\.x\.b".*\n)/m, `$1${a.replace(/OrderNumber="\d"/, 'OrderNumber="9"')}`); });
    expect([codes(q), q.required, q.item[0].text]).toEqual([['b', 'a'], true, 'Help']);
  });
  it.each([
    ['names some of the options', "I.x.a = 'true' or I.x.b = 'true'"],
    ['wants one option', "I.x.a = 'true'"],
    ['counts some of the options', "if(I.x.a = 'true', 1, 0) + if(I.x.b = 'true', 1, 0) &lt;= 1"],
  ])('a check that %s is a rule with its message, not a required flag or a limit', (_, text) => {
    const { q } = of(quest(three()), check(text));
    expect([q.required, ext(q, FHIR.maxOccurs)]).toEqual([undefined, []]);
    expect(ext(q, FHIR.constraint)[0].extension.find((e) => e.url === 'human').valueString).toBe('M');
  });
  it('the words of "choose at least one" changed or translated: it is still required, and says them', () => {
    const { q, back } = of(quest(three({ required: true })), inDef('I.x.a', swap('Choose at least one answer.</TranslatedText>', 'Pick one!</TranslatedText><TranslatedText xml:lang="fr">Une !</TranslatedText>')));
    expect([q.required, ext(q, FHIR.constraint).length]).toEqual([true, 1]);
    const again = find(load(write(back)).item, 'I.x');
    expect([again.required, ext(again, FHIR.constraint).length]).toEqual([true, 1]);
  });
  it('the entries of the code list in another order put the options in that order', () => {
    const { q } = of(quest(three()), (s) => { const [b] = / *<CodeListItem CodedValue="b">[^]*?<\/CodeListItem>\n/.exec(s); return s.replace(b, '').replace(/( *<CodeListItem CodedValue="a">)/, `${b}$1`); });
    expect(codes(q)).toEqual(['b', 'a', 'c']);
  });
  it('a help text edited in the definition of the question counts beside a renamed option', () => {
    const { q } = of(quest(many({ item: help })), (s) => inDef('I.x', swap('>Help<', '>New help<'))(inDef('I.x.a', swap('>X: A<', '>X: Apple<'))(s)));
    expect([q.item[0].text, labels(q)]).toEqual(['New help', ['Apple', 'B']]);
  });
  it('the definition of a calculated question taken out leaves its options with their calculations', () => {
    const { q, back, said } = of(quest(T, many({ readOnly: true, extension: [expr(FHIR.calculatedExpression, answer('t', '.value'))] })), (s) => s.replace(itemDef(s, 'I.x'), ''));
    expect(q).toBeNull();
    expect(formula(find(back.item, 'I.x.a'), FHIR.calculatedExpression)).toContain("'a'");
    expect(said).toMatch(/definition of "I\.x" with its calculation is not in the file any more/);
  });
  it.each([
    ['another description', swap('Is &quot;A&quot; one', 'Was &quot;A&quot; one')],
    ['a formula in another language', swap(/(<MethodDef OID="M\.I\.x\.a"[^]*?)(<\/MethodDef>)/, '$1<FormalExpression Context="SAS">x = 1;</FormalExpression>$2')],
  ])('the calculation of an option with %s: they stay questions', (_, edit) => {
    const { back, issues } = of(quest(many({ readOnly: true, answerOption: options('a', 'b').map((o) => ({ ...o, initialSelected: true })) })), edit);
    expect(ids(back.item[0].item)).toEqual(['I.x.a', 'I.x.b']);
    expect(warnings(issues)[0]).toMatch(/Something of it was changed/);
  });
  it('a check edited in both places counts as in the item, which is said', () => {
    expect(of(quest(three()), check("I.x.a = 'true'")).said).toMatch(/The checks of "I\.x" and "I\.x\.a" are not the same in the file: those of "I\.x\.a" are used/);
  });
  it.each([
    ['an option has to be answered', mandatory('I.x.b')],
    ['an option has a description', inDef('I.x.b', swap('      <Question>', '<Description><TranslatedText>D</TranslatedText></Description><Question>'))],
    ['an option has an alias', inDef('I.x.b', alias)],
    ['an option has a check of its value', inDef('I.x.a', swap('      <Alias', '<RangeCheck Comparator="EQ" SoftHard="Hard"><CheckValue>true</CheckValue></RangeCheck><Alias'))],
    ['an option has another code in the list', swap('CodedValue="b"', 'CodedValue="z"')],
    ['the list is a dictionary now', swap(/(<CodeList [^>]*>)[^]*?<\/CodeList>/, '$1<ExternalCodeList Dictionary="MedDRA"/></CodeList>')],
    ['an option has a list of its own', inDef('I.x.b', swap('      <Alias', '<CodeListRef CodeListOID="CL.x"/><Alias'))],
    ['an option has a unit', inDef('I.x.b', swap('      <Alias', '<MeasurementUnitRef MeasurementUnitOID="U"/><Alias'))],
    ['an option has a check that is not on the first one', inDef('I.x.b', swap('      <Alias', '<RangeCheck SoftHard="Hard"><FormalExpression Context="XPath">I.x.b = \'true\'</FormalExpression></RangeCheck><Alias'))],
    ['an option is calculated', (s) => swap(/(ItemOID="I\.x\.b"[^/]*)\/>/, '$1 MethodOID="M"/>')(swap('</MetaDataVersion>', '<MethodDef OID="M" Name="M" Type="Computation"><Description><TranslatedText>M</TranslatedText></Description><FormalExpression Context="XPath">true()</FormalExpression></MethodDef></MetaDataVersion>')(s))],
  ])('%s: they stay questions, with a warning', (_, edit) => {
    const { back, issues } = of(quest(many(), T), edit);
    expect(ids(back.item[0].item)).toEqual(['I.x.a', 'I.x.b', 'I.t']);
    expect(warnings(issues)[0]).toMatch(/Something of it was changed, moved or copied in the file/);
  });
  it.each([
    ['of another type', inDef('I.x.other', swap('"text"', '"datetime"'))],
    ['with a list', inDef('I.x.other', swap('      <Alias', '<CodeListRef CodeListOID="CL.x"/><Alias'))],
    ['with a check', inDef('I.x.other', swap('      <Alias', '<RangeCheck Comparator="EQ" SoftHard="Hard"><CheckValue>v</CheckValue></RangeCheck><Alias'))],
    ['with a calculation', swap(/(ItemOID="I\.x\.other"[^>]*?)( Collection)/, '$1 MethodOID="M"$2')],
    ['with a length', inDef('I.x.other', swap('"text"', '"text" Length="9"'))],
    ['with an alias', inDef('I.x.other', alias)],
    ['with a description', inDef('I.x.other', swap('      <Question>', '<Description><TranslatedText>D</TranslatedText></Description><Question>'))],
    ['with an alias of its option', swap(/(CodedValue="other">[^]*?)(<\/CodeListItem>)/, '$1<Alias Context="S" Name="N"/>$2')],
  ])('a free answer %s stays a question, with a warning', (_, edit) => {
    const { back, issues } = of(quest(open(), T), edit);
    expect(ids(back.item[0].item)).toEqual(['I.x', 'I.x.other', 'I.t']);
    expect(warnings(issues)[0]).toMatch(/"I\.x\.other" was a part of the answer of "I\.x"\. Something of it was changed/);
  });
  it('the names of the items are kept', () => {
    const { back } = of(quest(open({ repeats: true })), (s) => swap('Name="x_a"', 'Name="COUGH"')(swap('Name="x_otherText"', 'Name="OTHTXT"')(s)));
    expect(write(back)).toMatch(/OID="I\.x\.a" Name="COUGH"[^]*OID="I\.x\.otherText" Name="OTHTXT"/);
  });
  const G2 = (refs) => (s) => s.replace(/( *<ItemGroupRef [^>]*\/>\n)/, '$1<ItemGroupRef ItemGroupOID="G2" OrderNumber="2" Mandatory="No"/>').replace(/( *<ItemDef )/, `<ItemGroupDef OID="G2" Name="G2" Repeating="No">${refs}</ItemGroupDef>$1`);
  const refOf = (s, oid) => new RegExp(` *<ItemRef ItemOID="${oid.replace(/\./g, '\\.')}"[^>]*/>\n`).exec(s)[0];
  it.each([
    ['an option used twice', many(), (s) => G2(refOf(s, 'I.x.b'))(s), ['I.x.a', 'I.x.b', 'I.t']],
    ['an option moved to another group', many(), (s) => { const b = refOf(s, 'I.x.b'); return G2(b)(s.replace(b, '')); }, ['I.x.a', 'I.t']],
    ['the question itself put into the group', many(), (s) => { const a = refOf(s, 'I.x.a'); return s.replace(a, a + a.replace('I.x.a', 'I.x')); }, ['I.x.a', 'I.x', 'I.x.b', 'I.t']],
    ['the free answer used twice', open(), (s) => G2(refOf(s, 'I.x.other'))(s), ['I.x', 'I.x.other', 'I.t']],
    ['the free answer moved to another group', open(), (s) => { const o = refOf(s, 'I.x.other'); return G2(o)(s.replace(o, '')); }, ['I.x', 'I.t']],
    ['the question of a free answer taken out', open(), (s) => s.replace(refOf(s, 'I.x'), '').replace(itemDef(s, 'I.x'), ''), ['I.x.other', 'I.t']],
    ['the options apart: the free answer too', open({ repeats: true }), mandatory('I.x.b'), ['I.x.a', 'I.x.b', 'I.x.other', 'I.x.otherText', 'I.t']],
  ])('%s', (_, item, edit, left) => {
    const { back, issues } = of(quest(item, T), edit);
    expect(ids(find(back.item, 'IG.F.1.main').item)).toEqual(left);
    expect(warnings(issues).join()).toMatch(/of the answer of "I\.x"/);
  });
  it('of two limits of one kind the tighter one counts', () => {
    const { q } = of(quest(many({ extension: [{ url: FHIR.minOccurs, valueInteger: 2 }, { url: FHIR.maxOccurs, valueInteger: 2 }] })), inDef('I.x.a', (d) => {
      const [min, max] = [...d.matchAll(/ *<RangeCheck[^]*?<\/RangeCheck>\n/g)].map(([c]) => c);
      return d.replace(max, max + min.replace('&gt;= 2', '&gt;= 1') + max.replace('&lt;= 2', '&lt;= 3'));
    }));
    expect([FHIR.minOccurs, FHIR.maxOccurs].map((url) => ext(q, url).map((e) => e.valueInteger))).toEqual([[2], [2]]);
  });
  it.each([
    ['a soft one', swap('SoftHard="Hard"', 'SoftHard="Soft"')],
    ['one with a formula in another language', swap('</FormalExpression>', '</FormalExpression><FormalExpression Context="SAS">x</FormalExpression>')],
  ])('"choose at least one" as %s is a rule', (_, edit) => {
    const { q } = of(quest(many({ required: true })), inDef('I.x.a', edit));
    expect([q.required, ext(q, FHIR.constraint).length]).toEqual([undefined, 1]);
  });
  it('a copy of the free answer leaves both', () => {
    const { back } = of(quest(open(), T), (s) => { const [ref] = /^ *<ItemRef ItemOID="I\.x\.other".*\n/m.exec(s); const d = itemDef(s, 'I.x.other'); return s.replace(ref, ref + ref.replace('I.x.other', 'I.copy')).replace(d, d + d.replace('I.x.other', 'I.copy')); });
    expect(ids(back.item[0].item)).toEqual(['I.x', 'I.x.other', 'I.copy', 'I.t']);
  });
  it('the free answer renamed in the list or in its item gets that label', () => {
    const label = (edit) => ext(of(quest(open()), edit).q, FHIR.openLabel)[0].valueString;
    expect(label(swap(/(CodedValue="other">[^]*?)>Other</, '$1>Else<'))).toBe('Else');
    expect(label(inDef('I.x.other', swap('>Other<', '>What?<')))).toBe('What?');
  });
  it('the free answer of a value set the question has no more stays a question', () => {
    const vs = quest(x('open-choice', { answerValueSet: 'http://vs' }), T);
    for (const edit of [swap(/ *<CodeListRef [^>]*\/>\n/, ''), swap(' href="http://vs"', ' Dictionary="D"')]) expect(ids(of(vs, edit).back.item[0].item)).toEqual(['I.x', 'I.x.other', 'I.t']);
  });
  it('a free answer that has to be given is said to be the one of a question that has not', () => {
    expect(of(quest(open()), mandatory('I.x.other')).said).toMatch(/"I\.x\.other" has to be answered in the file/);
  });

  describe('of the group of a repeated question', () => {
    const g = (item, more = {}) => ({ linkId: 'g', type: 'group', text: 'G', item, ...more });
    const r = { linkId: 'x', type: 'string', text: 'X', repeats: true };
    const when = { enableWhen: [{ question: 't', operator: '=', answerString: '1' }] };
    const groupRef = /^ *<ItemGroupRef ItemGroupOID="IG\.x".*\n/m;
    it('a name and a required flag are kept', () => {
      const { back, q } = of(quest(g([T, r])), (s) => swap('OID="IG.x" Name="x"', 'OID="IG.x" Name="Drugs"')(swap(/(ItemGroupOID="IG\.x"[^>]*Mandatory=)"No"/, '$1"Yes"')(s)));
      expect([q.repeats, q.required]).toEqual([true, true]);
      expect(write(back)).toContain('OID="IG.x" Name="Drugs"');
    });
    it('a required flag taken off in either place is off', () => {
      for (const ref of ['ItemOID="I\\.x"', 'ItemGroupOID="IG\\.x"']) {
        expect(of(quest(g([T, { ...r, required: true }])), swap(new RegExp(`(${ref}[^>]*Mandatory=)"Yes"`), '$1"No"')).q.required).toBeUndefined();
      }
    });
    it('another place in the form does not matter', () => {
      const { q, issues } = of(quest(g([T, r])), (s) => { const [ref] = groupRef.exec(s); return s.replace(ref, '').replace(/(^ *<ItemGroupRef ItemGroupOID="IG\.g")/m, `${ref.replace(/OrderNumber="\d"/, 'OrderNumber="0"')}$1`); });
      expect([q.repeats, warnings(issues)]).toEqual([true, []]);
      expect(issues.map((i) => i.message).join()).toMatch(/The group "IG\.x" was moved in the file: its question stays at its place in "IG\.g"/);
    });
    it.each([
      ['no repetition any more', quest(g([T, r])), swap(/(OID="IG\.x"[^>]*Repeating=)"Yes"/, '$1"No"'), false],
      ['a condition beside the one of its question', quest(T, g([{ linkId: 'u', type: 'string', text: 'U' }, r])), (s) => swap('</MetaDataVersion>', '<ConditionDef OID="C" Name="C"><Description><TranslatedText>C</TranslatedText></Description><FormalExpression Context="XPath">I.t = \'1\'</FormalExpression></ConditionDef></MetaDataVersion>')(s.replace(/(Item(?:Group)?OID="I(?:G)?\.x"[^/]*)\/>/g, '$1 CollectionExceptionConditionOID="C"/>'))],
      ['a description', quest(g([T, r])), swap(/(<ItemGroupDef OID="IG\.x"[^>]*>)/, '$1<Description><TranslatedText>D</TranslatedText></Description>')],
      ['an alias', quest(g([T, r])), swap(/(<ItemGroupDef OID="IG\.x"[^]*?)(<\/ItemGroupDef>)/, '$1<Alias Context="S" Name="N"/>$2')],
      ['no condition any more', quest(T, g([{ linkId: 'u', type: 'string', text: 'U' }, r], when)), swap(/(ItemGroupOID="IG\.x"[^>]*?) CollectionExceptionConditionOID="[^"]*"/, '$1')],
    ])('%s: it stays a group, with a warning', (_, q, edit, repeats = true) => {
      const { back, issues } = of(q, edit);
      expect(find(back.item, 'IG.x')).toMatchObject({ type: 'group', ...(repeats ? { repeats } : {}) });
      expect(warnings(issues).join()).toMatch(/The group "IG\.x" held the answers of one question\. It or the group beside it was changed/);
    });
  });
});

describe('what a form of this builder says', () => {
  const T = (more) => ({ linkId: 't', type: 'string', text: 'T', ...more });
  it('stays an open choice when a formula has the word of its free option for something else', () => {
    trip(quest(open(), T({ readOnly: true, extension: [expr(FHIR.calculatedExpression, `iif(${answer('x', '.valueCoding.code')} = 'a', 'first', 'other')`)] })));
    trip(quest(open(), { linkId: 'y', type: 'string', text: 'Y' }, T({ enableBehavior: 'any', enableWhen: [{ question: 'x', operator: '=', answerCoding: { code: 'a' } }, { question: 'y', operator: '=', answerString: 'other' }] })));
  });
  it('a rule on one of the options stays that rule, and a count with words of its own a rule too', () => {
    const rule = (expression) => ({ url: FHIR.constraint, extension: [{ url: 'key', valueId: 'k' }, { url: 'severity', valueCode: 'error' }, { url: 'expression', valueString: expression }, { url: 'human', valueString: 'MSG' }] });
    for (const e of [`'a' in ${answer('x', '.value')}`, `${answer('x', '.count()')} <= 2`]) {
      const q = find(trip(quest(many({ answerOption: ['a', 'b', 'c'].map((valueString) => ({ valueString })), extension: [rule(e)] }))).back.item, 'I.x');
      expect([q.required, ext(q, FHIR.maxOccurs).length, ext(q, FHIR.constraint).length]).toEqual([undefined, 0, 1]);
    }
  });
  it('two options with one code are entries of a group, so both stay', () => {
    const twice = [{ valueCoding: { system: 'http://a', code: '1', display: 'one' } }, { valueCoding: { system: 'http://b', code: '1', display: 'uno' } }];
    const { back } = trip(quest(T(), many({ answerOption: twice })));
    expect(find(back.item, 'I.x')).toMatchObject({ repeats: true, answerOption: twice });
  });
  it('a question without a text stays without one, whatever its options are called', () => {
    const { xml, back } = trip(quest(many({ text: undefined, answerOption: [{ valueCoding: { code: 'a', display: 'k: a' } }, { valueCoding: { code: 'b', display: 'k: b' } }] })));
    expect(parseOdm(xml).items.get('I.x.a').question[0].text).toBe('k: a');
    expect(labels(find(back.item, 'I.x'))).toEqual(['k: a', 'k: b']);
  });
  it('the free answer beside a value set is asked while its question is', () => {
    for (const more of [{}, { repeats: true }]) {
      const { xml, back } = trip(quest(T(), x('open-choice', { ...more, answerValueSet: 'http://vs', enableWhen: [{ question: 't', operator: '=', answerString: '1' }] })));
      const { itemGroups, forms } = parseOdm(xml);
      const at = more.repeats ? forms[0].itemGroupRefs[1] : itemGroups.get('IG.F.1.main').itemRefs[2];
      expect(at.conditionOid).toBe('CD.x');
      expect(find(back.item, 'I.x')).toMatchObject({ type: 'open-choice', answerValueSet: 'http://vs' });
    }
  });
  it('an answer typed instead of picked is compared with the text, a picked one with the code', () => {
    const rule = (answerOf) => T({ enableWhen: [{ question: 'x', operator: '=', ...answerOf }] });
    const said = (answerOf) => formal(write(quest(open(), rule(answerOf))), 'ConditionDef').find(([, t]) => !t.includes("= 'other'"))[1];
    expect([said({ answerString: 'typed' }), said({ answerString: 'a' })]).toEqual(["not((I.x.other = 'typed'))", "not((I.x = 'a'))"]);
  });
  it('a free answer without options or a web address of them is the text itself', () => {
    for (const more of [{}, { answerValueSet: '#in' }]) expect([...parseOdm(write(quest(x('open-choice', more)))).items.keys()]).toEqual(['I.x']);
  });
  it('codes that are words of the language are codes', () => {
    trip(quest(many({ answerOption: options('constructor', 'toString') })));
    const first = load(write(quest(x('choice', { answerOption: options('a') }))).replace('</CodeListItem>', '<Alias Context="S" Name="N"/></CodeListItem>'));
    first.item[0].item[0].answerOption.push(...options('constructor'));
    expect(write(first)).toContain('CodedValue="constructor"');
  });
  it('a limit that is worked out is said to be left out', () => {
    const issues = [];
    write(quest(T({ repeats: true, extension: [{ url: FHIR.maxOccurs, _valueInteger: { extension: [] } }] }), many({ extension: [{ url: FHIR.minOccurs, _valueInteger: { extension: [] } }] })), issues);
    expect(warnings(issues)).toEqual(['t', 'x'].map((n) => expect.stringContaining(`For "${n}": no ODM form here for the limits on the number of entries`)));
  });
  it('a calculation gives each option its own test; an edit of one sets the options apart', () => {
    const calc = (expression) => many({ readOnly: true, extension: [expr(FHIR.calculatedExpression, expression)] });
    const { xml, back } = trip(quest(T(), calc(answer('t', '.value'))));
    expect(formal(xml, 'MethodDef').map(([, t]) => t)).toEqual(["if(I.t = '', '', I.t = 'a')", "if(I.t = '', '', I.t = 'b')"]);
    expect(parseOdm(xml).itemGroups.get('IG.F.1.main').itemRefs.map((r) => r.methodOid)).toEqual([undefined, 'M.I.x.a', 'M.I.x.b']);
    expect([formula(find(back.item, 'I.x'), FHIR.calculatedExpression), find(back.item, 'I.x').readOnly]).toEqual([answer('I.t', '.value'), true]);
    const apart = load(xml.replace("I.t = 'b'", "I.t = 'z'"));
    expect(formula(find(apart.item, 'I.x.b'), FHIR.calculatedExpression)).toContain("'z'");
    const cut = load(xml.replace(' MethodOID="M.I.x.b"', ''));
    expect(ids(cut.item[0].item)).toEqual(['I.t', 'I.x.a', 'I.x.b']);
  });
  it('a calculation in another language is kept', () => {
    const cql = { url: FHIR.calculatedExpression, valueExpression: { language: 'text/cql', expression: 'Codes' } };
    const { back, issues } = trip(quest(many({ readOnly: true, extension: [cql] })));
    expect([ext(find(back.item, 'I.x'), FHIR.calculatedExpression), find(back.item, 'I.x').readOnly]).toEqual([[cql], true]);
    expect(issues.map((i) => i.message)).toEqual([expect.stringMatching(/for "x" they are written as aliases/)]);
  });
  it('a hidden calculation is still worked out by other programs; one they cannot read is not asked for', () => {
    const hidden = (expression) => quest(T(), many({ readOnly: true, extension: [{ url: FHIR.hidden, valueBoolean: true }, expr(FHIR.calculatedExpression, expression)] }));
    const box = (xml) => { const { methodOid, conditionOid } = parseOdm(xml).itemGroups.get('IG.F.1.main').itemRefs[1]; return [!!methodOid, !!conditionOid]; };
    const [said, unsaid] = [answer('t', '.value'), "('a' | 'b').where($this != 'c')"].map((e) => trip(hidden(e)));
    expect([box(said.xml), box(unsaid.xml)]).toEqual([[true, false], [false, true]]);
    for (const { back } of [said, unsaid]) expect(ext(find(back.item, 'I.x'), FHIR.hidden)).toEqual([{ url: FHIR.hidden, valueBoolean: true }]);
  });
  it('a long list of options loads again', () => {
    const { back } = trip(quest(many({ answerOption: Array.from({ length: 1700 }, (_, i) => ({ valueCoding: { code: `c${i}`, display: `Option ${i}` } })) })));
    expect(codes(find(back.item, 'I.x'))).toHaveLength(1700);
  });
  it('a code with a line break or a tab, a text with a control character and a blank translation are no edits', () => {
    for (const more of [{ repeats: true }, {}]) {
      const { back } = trip(quest(x('choice', { ...more, answerOption: options('Yes\nplease', 'a\tb', 'c') })));
      expect(codes(find(back.item, 'I.x'))).toEqual(['Yes\nplease', 'a\tb', 'c']);
    }
    trip(quest(many({ text: 'X\u000by' })));
    const fr = (text) => ({ extension: [{ url: FHIR.translation, extension: [{ url: 'lang', valueCode: 'fr' }, { url: 'content', valueString: text }] }] });
    expect(write(quest(many({ _text: fr(' '), answerOption: [{ valueCoding: { code: 'a', display: 'Yes' }, _valueCoding: { _display: fr('Oui') } }] })))).toContain('>X: Oui<');
  });
  it('a calculation XPath cannot say is only kept, which is said once', () => {
    const { xml, back, issues } = trip(quest(many({ readOnly: true, extension: [expr(FHIR.calculatedExpression, "('a' | 'b').where($this != 'c')")] })));
    expect(xml).not.toContain('MethodDef');
    expect(formula(find(back.item, 'I.x'), FHIR.calculatedExpression)).toBe("('a' | 'b').where($this != 'c')");
    expect(issues.map((i) => i.message)).toEqual([expect.stringMatching(/for "x" they are written as aliases/)]);
  });
  it('options nobody can change are filled in by other programs', () => {
    const fixed = many({ readOnly: true, answerOption: options('a', 'b').map((o, i) => (i ? o : { ...o, initialSelected: true })) });
    const { xml, back, issues } = trip(quest(fixed));
    expect(formal(xml, 'MethodDef').map(([, t]) => t)).toEqual(['true()', 'false()']);
    expect(find(back.item, 'I.x')).toMatchObject({ readOnly: true, answerOption: fixed.answerOption });
    expect(issues).toEqual([]);
  });
  it.each([
    ['a code without a system', { code: '[lb_av]', display: 'lb' }],
    ['a system that is no web address', { system: 'local', code: 'k1', display: 'kilo' }],
    ['a name only', { display: 'drops' }],
  ])('a unit with %s stays as it is', (_, coding) => {
    for (const [type, url] of [['quantity', FHIR.unitOption], ['decimal', FHIR.unit]]) expect(ext(find(trip(quest(x(type, { extension: [{ url, valueCoding: coding }] }))).back.item, 'I.x'), url)[0].valueCoding).toEqual(coding);
  });
});
