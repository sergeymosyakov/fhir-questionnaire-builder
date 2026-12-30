// Starting values, read-only and hidden in ODM: what the file says, what comes back, and what an edit in another program does.
import { describe, it, expect } from 'vitest';
import { parseOdm, validateOdm, toFHIR, fromFHIR } from '../js/fhir/converters/odm/index.js';
import { FHIR } from '../js/fhir/urls/fhir.js';
import { loadFhirpath } from './helpers/fhirpath-node.js';

const fhirpath = loadFhirpath();

const quest = (...item) => ({ resourceType: 'Questionnaire', status: 'draft', title: 'T', item });
const write = (q, issues = []) => fromFHIR(q, { issues, fhirpath, now: '2026-01-01T00:00:00Z' });
const load = (xml, issues = []) => toFHIR(parseOdm(xml), { issues });
const find = (items, id) => { for (const i of items ?? []) { const hit = i.linkId === id ? i : find(i.item, id); if (hit) return hit; } return null; };
const trip = (q, edit = (x) => x) => load(edit(write(q)));
const hidden = { url: FHIR.hidden, valueBoolean: true };
const isHidden = (item) => (item.extension ?? []).some((e) => e.url === FHIR.hidden && e.valueBoolean);
const expr = (url, expression) => ({ url, valueExpression: { language: 'text/fhirpath', expression } });
const formula = (item, url) => item.extension?.find((e) => e.url === url)?.valueExpression?.expression;
const formals = (xml, tag) => [...xml.matchAll(new RegExp(`<${tag}[^]*?</${tag}>`, 'g'))].flatMap(([d]) => [...d.matchAll(/<FormalExpression Context="([^"]*)">([^<]*)</g)].map((m) => [m[1], m[2]]));
const x = (type, more = {}) => ({ linkId: 'x', type, text: 'X', ...more });
const options = (...codes) => codes.map((code) => ({ valueCoding: { code, display: code.toUpperCase() } }));
const calculated = (expression = '1 + 2') => expr(FHIR.calculatedExpression, expression);
const answer = (id) => `%resource.repeat(item).where(linkId='${id}').answer.value`;

describe('a starting value', () => {
  it.each([
    ['string', { valueString: 'it\'s "x" <&>\nline 2' }], ['text', { valueString: ' y ' }], ['integer', { valueInteger: -7 }], ['integer', { valueInteger: 0 }],
    ['decimal', { valueDecimal: 1.5 }], ['boolean', { valueBoolean: false }], ['date', { valueDate: '2020-01' }], ['time', { valueTime: '10:00:00' }],
    ['dateTime', { valueDateTime: '2020-01-01T10:00:00Z' }], ['url', { valueUri: 'http://a.example' }],
  ])('of a %s is an alias and comes back: %j', (type, start) => {
    const issues = [];
    const xml = write(quest(x(type, { initial: [start] })), issues);
    expect(xml).toContain('<Alias Context="fhir.initial"');
    expect(xml).not.toContain('MethodDef');
    const back = find(load(xml).item, 'I.x');
    expect(back.initial).toEqual([start]);
    expect(back.readOnly).toBeUndefined();
    expect(issues.map((i) => i.severity)).toEqual(['info']);
    expect(issues[0].message).toMatch(/for "x" they are written as aliases/);
  });
  it('of a choice marks the option, whichever way it was said', () => {
    const marked = options('a', 'b').map((o, i) => (i ? { ...o, initialSelected: true } : o));
    for (const more of [{ answerOption: marked }, { answerOption: options('a', 'b'), initial: [{ valueCoding: { code: 'b' } }] }]) {
      const back = find(trip(quest(x('choice', more))).item, 'I.x');
      expect(back.answerOption.map((o) => !!o.initialSelected)).toEqual([false, true]);
      expect(back.initial).toBeUndefined();
    }
  });
  it('from a value set keeps its whole coding, also when read-only', () => {
    const coding = { system: 'http://s', code: 'b', display: 'B' };
    for (const readOnly of [undefined, true]) {
      const back = find(trip(quest(x('choice', { answerValueSet: 'http://vs', initial: [{ valueCoding: coding }], ...(readOnly ? { readOnly } : {}) }))).item, 'I.x');
      expect(back.initial).toEqual([{ valueCoding: coding }]);
      expect(back.readOnly).toBe(readOnly);
    }
  });
  it.each([
    ['several values', x('string', { repeats: true, initial: [{ valueString: 'a' }, { valueString: 'b' }] })],
    ['a value that is not an option', x('open-choice', { answerOption: options('a'), initial: [{ valueString: 'other' }] })],
    ['a value of another type', x('integer', { initial: [{ valueString: 'a' }] })],
    ['a quantity', x('quantity', { initial: [{ valueQuantity: { value: 5 } }] })],
    ['a very long text', x('text', { initial: [{ valueString: 'a'.repeat(9000) }] })],
  ])('that cannot be written is reported: %s', (_, item) => {
    const issues = [];
    expect(write(quest(item), issues)).not.toContain('fhir.initial');
    expect(issues.some((i) => i.severity === 'warning' && /the initial value/.test(i.message))).toBe(true);
  });
  it('that no longer fits after an edit in another program is left out and said', () => {
    const issues = [];
    const back = load(write(quest(x('string', { initial: [{ valueString: 'a' }] }))).replace('DataType="text"', 'DataType="integer"'), issues);
    expect(find(back.item, 'I.x').initial).toBeUndefined();
    expect(issues.find((i) => i.severity === 'warning').message).toBe('The alias "fhir.initial" of "I.x" (the initial value) does not fit the question and is left out.');
  });
  it('whose option was removed in another program is left out', () => {
    const xml = write(quest(x('choice', { answerOption: [...options('a'), { ...options('b')[0], initialSelected: true }] }))).replace(/<CodeListItem CodedValue="b">[^]*?<\/CodeListItem>/, '');
    expect(find(load(xml).item, 'I.x').answerOption.some((o) => o.initialSelected)).toBe(false);
  });
  it('by expression names the questions as the file does', () => {
    const xml = write(quest({ linkId: 'a', type: 'integer', text: 'A' }, x('integer', { extension: [expr(FHIR.initialExpression, `${answer('a')} + 1`)] })));
    expect(formula(find(load(xml).item, 'I.x'), FHIR.initialExpression)).toBe(`${answer('I.a')} + 1`);
  });
  it('is not written again once it was cleared in the builder', () => {
    const q = trip(quest(x('string', { initial: [{ valueString: 'a' }] })));
    delete find(q.item, 'I.x').initial;
    expect(write(q)).not.toContain('fhir.initial');
  });
});

describe('a read-only question', () => {
  it.each([
    ['string', { valueString: "it's" }, '"it\'s"'.replaceAll('"', '&quot;')], ['integer', { valueInteger: -7 }, '-7'], ['decimal', { valueDecimal: 1.5 }, '1.5'],
    ['boolean', { valueBoolean: false }, 'false()'], ['date', { valueDate: '2020-01-01' }, "date('2020-01-01')"], ['time', { valueTime: '10:00:00' }, "'10:00:00'"],
    ['dateTime', { valueDateTime: '2020-01-01T10:00:00Z' }, "'2020-01-01T10:00:00Z'"], ['url', { valueUri: 'http://a' }, "'http://a'"],
  ])('with a %s value is a calculation that gives it', (type, start, text) => {
    const issues = [];
    const xml = write(quest(x(type, { readOnly: true, initial: [start] })), issues);
    expect(formals(xml, 'MethodDef')).toEqual([['XPath', text]]);
    expect(xml).not.toMatch(/fhir\.(initial|readOnly)/);
    expect(issues).toEqual([]);
    const back = find(load(xml).item, 'I.x');
    expect(back).toMatchObject({ readOnly: true, initial: [start] });
    expect(formula(back, FHIR.calculatedExpression)).toBeUndefined();
    expect(formals(write(load(xml)), 'MethodDef')).toEqual([['XPath', text]]);
  });
  it('with a chosen option gives its code', () => {
    const xml = write(quest(x('choice', { readOnly: true, answerOption: [...options('a'), { ...options('b')[0], initialSelected: true }] })));
    expect(formals(xml, 'MethodDef')).toEqual([['XPath', "'b'"]]);
    const back = find(load(xml).item, 'I.x');
    expect(back.readOnly).toBe(true);
    expect(back.answerOption.map((o) => !!o.initialSelected)).toEqual([false, true]);
  });
  it('with a value XPath cannot say keeps both as aliases', () => {
    const start = { valueString: 'both \' and "' };
    const xml = write(quest(x('string', { readOnly: true, initial: [start] })));
    expect(xml).not.toContain('MethodDef');
    expect(find(load(xml).item, 'I.x')).toMatchObject({ readOnly: true, initial: [start] });
  });
  it('without a value is an alias, and so is a read-only condition', () => {
    const cqf = { extension: [{ url: FHIR.cqfExpression, valueExpression: { language: 'text/fhirpath', expression: `${answer('a')} = 1` } }] };
    const back = trip(quest({ linkId: 'a', type: 'integer', text: 'A', readOnly: true }, x('string', { _readOnly: cqf })));
    expect(find(back.item, 'I.a').readOnly).toBe(true);
    expect(find(back.item, 'I.x').readOnly).toBeUndefined();
    expect(find(back.item, 'I.x')._readOnly.extension[0].valueExpression.expression).toBe(`${answer('I.a')} = 1`);
  });
  it('changed in another program takes the new value', () => {
    const q = quest(x('choice', { readOnly: true, answerValueSet: 'http://vs', initial: [{ valueCoding: { system: 'http://s', code: 'b' } }] }));
    expect(find(trip(q, (xml) => xml.replace(">'b'<", ">'c'<")).item, 'I.x').initial).toEqual([{ valueCoding: { code: 'c' } }]);
  });
  it('changed in the builder is written with the new value, or none', () => {
    const q = trip(quest(x('integer', { readOnly: true, initial: [{ valueInteger: 1 }] })));
    const item = find(q.item, 'I.x');
    item.initial = [{ valueInteger: 2 }];
    expect(formals(write(q), 'MethodDef')).toEqual([['XPath', '2']]);
    item.readOnly = false;
    expect(write(q)).not.toContain('MethodDef');
    expect(find(trip(q).item, 'I.x')).toMatchObject({ initial: [{ valueInteger: 2 }] });
  });
  it('that starts with an expression is computed in other programs, and still only starts with it here', () => {
    const q = quest({ linkId: 'a', type: 'integer', text: 'A' }, x('integer', { readOnly: true, extension: [expr(FHIR.initialExpression, '%age + 1')] }));
    const xml = write(q);
    expect(formals(xml, 'MethodDef')[0]).toEqual(['XPath', expect.stringContaining('V.age + 1')]);
    const first = load(xml);
    const back = find(first.item, 'I.x');
    expect(back.readOnly).toBe(true);
    expect(formula(back, FHIR.initialExpression)).toBe('%age + 1');
    expect(formula(back, FHIR.calculatedExpression)).toBeUndefined();
    expect(formals(write(first), 'MethodDef')).toEqual(formals(xml, 'MethodDef'));
    const edited = find(load(xml.replace(/V\.age \+ 1/g, 'V.age + 2')).item, 'I.x');
    expect(formula(edited, FHIR.calculatedExpression)).toContain('2');
    back.readOnly = false;
    expect(write(first)).not.toContain('MethodDef');
    expect(formula(find(trip(first).item, 'I.x'), FHIR.initialExpression)).toBe('%age + 1');
  });
  it('that starts with an expression in another language keeps it as an alias', () => {
    const xml = write(quest(x('integer', { readOnly: true, extension: [{ url: FHIR.initialExpression, valueExpression: { language: 'text/cql', expression: 'Age' } }] })));
    expect(xml).not.toContain('MethodDef');
    const back = find(load(xml).item, 'I.x');
    expect(back.readOnly).toBe(true);
    expect(back.extension.find((e) => e.url === FHIR.initialExpression).valueExpression).toEqual({ language: 'text/cql', expression: 'Age' });
  });
  it('a calculation that is a fixed value stays a calculation, and one that can be edited stays so', () => {
    const fixed = find(trip(quest(x('integer', { readOnly: true, extension: [calculated('5')] }))).item, 'I.x');
    expect(formula(fixed, FHIR.calculatedExpression)).toBe('5');
    expect(fixed.initial).toBeUndefined();
    const open = find(trip(quest(x('integer', { extension: [calculated()] }))).item, 'I.x');
    expect(formula(open, FHIR.calculatedExpression)).toBeTruthy();
    expect(open.readOnly).toBeUndefined();
  });
  it('a group keeps it, and passes it to the groups inside, which stand alone in ODM', () => {
    const back = trip(quest({ linkId: 'g', type: 'group', text: 'G', readOnly: true, item: [x('string'), { linkId: 'n', type: 'group', text: 'N', item: [{ linkId: 'y', type: 'string', text: 'Y' }] }] }));
    expect([find(back.item, 'IG.g').readOnly, find(back.item, 'IG.n').readOnly]).toEqual([true, true]);
  });
});

describe('a hidden question', () => {
  const when = { enableWhen: [{ question: 'a', operator: '=', answerInteger: 1 }] };
  const a = { linkId: 'a', type: 'integer', text: 'A' };
  it('is never collected, one definition for all, and comes back hidden', () => {
    const issues = [];
    const xml = write(quest(x('string', { extension: [hidden] }), { linkId: 'y', type: 'string', text: 'Y', extension: [{ ...hidden, url: FHIR.hiddenSdc }] }), issues);
    expect(formals(xml, 'ConditionDef')).toEqual([['XPath', 'true()']]);
    expect(xml.match(/CollectionExceptionConditionOID="CD.HIDDEN"/g)).toHaveLength(2);
    expect(issues).toEqual([]);
    const q = load(xml);
    expect([isHidden(find(q.item, 'I.x')), isHidden(find(q.item, 'I.y'))]).toEqual([true, true]);
    expect(formula(find(q.item, 'I.x'), FHIR.enableWhenExpression)).toBeUndefined();
    expect(formals(write(q), 'ConditionDef')).toEqual([['XPath', 'true()']]);
    find(q.item, 'I.x').extension = find(q.item, 'I.x').extension.filter((e) => e.url !== FHIR.hidden);
    expect(write(q).match(/CollectionExceptionConditionOID/g)).toHaveLength(1);
  });
  it('with a condition says both, twice around', () => {
    const xml = write(quest(a, x('string', { ...when, extension: [hidden] })));
    expect(formals(xml, 'ConditionDef')).toEqual([['XPath', 'true() or (not((I.a = 1)))']]);
    const q = load(xml);
    const back = find(q.item, 'I.x');
    expect(isHidden(back)).toBe(true);
    expect(formula(back, FHIR.enableWhenExpression)).toBe(formula(find(trip(quest(a, x('string', when))).item, 'I.x'), FHIR.enableWhenExpression));
    expect(formals(write(q), 'ConditionDef')).toEqual([['XPath', 'true() or (not((I.a = 1)))']]);
    back.extension = back.extension.filter((e) => e.url !== FHIR.hidden);
    expect(formals(write(q), 'ConditionDef')).toEqual([['XPath', 'not((I.a = 1))']]);
  });
  it.each([
    ['an expression with a text of brackets and a comment', `${answer('s')} = ')(' // why`],
    ['a pattern only FHIRPath can say', `${answer('s')}.matches('a(?=b)')`],
  ])('with %s gets the same expression back', (_, expression) => {
    const s = { linkId: 's', type: 'string', text: 'S' };
    const plain = find(trip(quest(s, x('string', { extension: [expr(FHIR.enableWhenExpression, expression)] }))).item, 'I.x');
    const both = write(quest(s, x('string', { extension: [hidden, expr(FHIR.enableWhenExpression, expression)] })));
    const back = find(load(both).item, 'I.x');
    expect(formals(both, 'ConditionDef')[0][1]).toMatch(/^true\(\)/);
    expect(isHidden(back)).toBe(true);
    expect(formula(back, FHIR.enableWhenExpression)).toBe(formula(plain, FHIR.enableWhenExpression));
    expect(formula(back, FHIR.enableWhenExpression)).toBeTruthy();
    expect(formals(write(load(both)), 'ConditionDef')).toEqual(formals(both, 'ConditionDef'));
  });
  it('shown again in another program is not hidden, and the edited condition counts', () => {
    const q = quest(a, x('string', { ...when, extension: [hidden] }));
    const back = find(trip(q, (xml) => xml.replace('true() or (not((I.a = 1)))', 'I.a = 2')).item, 'I.x');
    expect(isHidden(back)).toBe(false);
    expect(formula(back, FHIR.enableWhenExpression)).toContain('2');
  });
  it('with a calculation is an alias, so that other programs still compute it', () => {
    for (const more of [{ extension: [hidden, calculated()] }, { extension: [hidden], initial: [{ valueInteger: 3 }] }]) {
      const xml = write(quest(x('integer', { readOnly: true, ...more })));
      expect(xml).not.toContain('ConditionDef');
      expect(xml).toContain('<Alias Context="fhir.hidden" Name="true"/>');
      expect(isHidden(find(load(xml).item, 'I.x'))).toBe(true);
    }
  });
  it('a hidden group is never collected, unless something in it is computed', () => {
    const group = (...item) => quest({ linkId: 'g', type: 'group', text: 'G', extension: [hidden], item });
    const plain = write(group(x('string')));
    expect(plain).toMatch(/<ItemGroupRef [^>]*CollectionExceptionConditionOID="CD.HIDDEN"/);
    const computed = write(group(x('integer', { readOnly: true, extension: [calculated()] })));
    expect(computed).not.toContain('ConditionDef');
    for (const xml of [plain, computed]) expect(isHidden(find(load(xml).item, 'IG.g'))).toBe(true);
  });
  it('the groups inside a hidden group are hidden too', () => {
    const back = trip(quest({ linkId: 'g', type: 'group', text: 'G', extension: [hidden], item: [{ linkId: 'n', type: 'group', text: 'N', item: [x('string')] }] }));
    expect(isHidden(find(back.item, 'IG.n'))).toBe(true);
  });
});

describe('a file of another program', () => {
  const file = ({ condition = '', method = '', type = 'text', aliases = '' }) => `<ODM xmlns="http://www.cdisc.org/ns/odm/v1.3" ODMVersion="1.3.2" FileOID="F" FileType="Snapshot"><Study OID="S"><GlobalVariables><StudyName>T</StudyName></GlobalVariables><MetaDataVersion OID="M" Name="N"><FormDef OID="F" Name="F"><ItemGroupRef ItemGroupOID="G" OrderNumber="1"/></FormDef><ItemGroupDef OID="G" Name="G"><ItemRef ItemOID="I.x" OrderNumber="1"${condition ? ' CollectionExceptionConditionOID="C"' : ''}${method ? ' MethodOID="M"' : ''}/><Alias Context="fhir.readOnly" Name="true"/></ItemGroupDef><ItemDef OID="I.x" Name="X" DataType="${type}">${aliases}</ItemDef>${condition ? `<ConditionDef OID="C" Name="Never">${condition}</ConditionDef>` : ''}${method ? `<MethodDef OID="M" Name="Fixed" Type="Imputation">${method}</MethodDef>` : ''}</MetaDataVersion></Study></ODM>`;
  const formal = (context, text) => `<FormalExpression Context="${context}">${text}</FormalExpression>`;
  it('a condition that always holds hides the question, and goes back as it came', () => {
    const both = formal('XPath', ' true( ) ') + formal('SAS', '1');
    for (const condition of [both, formal('FHIRPath', 'true')]) {
      const issues = [];
      const q = load(file({ condition }), issues);
      expect(isHidden(find(q.item, 'I.x'))).toBe(true);
      expect(issues.some((i) => i.message === 'The collection condition "C" always holds, so "I.x" is hidden.')).toBe(true);
      expect(formals(write(q), 'ConditionDef').map(([c]) => c)).toEqual(condition === both ? ['XPath', 'SAS'] : ['FHIRPath']);
    }
  });
  it('a condition in another language of a question hidden here is said to be left out', () => {
    const q = load(file({ condition: formal('SAS', 'a < 1'.replace('<', '&lt;')) }));
    find(q.item, 'I.x').extension.push(hidden);
    const issues = [];
    expect(formals(write(q, issues), 'ConditionDef')).toEqual([['XPath', 'true()']]);
    expect(issues.map((i) => i.message)).toContain('"I.x" was hidden in the builder, so what the file said of it in SAS is not exported.');
  });
  it('a formula that is one value is a read-only starting value, and goes back as it came', () => {
    const q = load(file({ method: formal('XPath', '"US"') + formal('SAS', "'US'") }));
    expect(find(q.item, 'I.x')).toMatchObject({ readOnly: true, initial: [{ valueString: 'US' }] });
    const xml = write(q);
    expect(xml).toContain('Type="Imputation"');
    expect(formals(xml, 'MethodDef')).toEqual([['XPath', '&quot;US&quot;'], ['SAS', "'US'"]]);
    find(q.item, 'I.x').initial = [{ valueString: 'CA' }];
    const issues = [];
    expect(formals(write(q, issues), 'MethodDef')).toEqual([['XPath', "'CA'"]]);
    expect(issues.map((i) => i.message)).toContain('The value of "I.x" was changed, so what the file said of it in SAS is not exported.');
  });
  it('a fixed value of the wrong type is kept, not applied', () => {
    const q = load(file({ type: 'integer', method: formal('XPath', '1.5') }));
    expect(find(q.item, 'I.x').initial).toBeUndefined();
  });
  it.each([['fhir.initial', 'not json'], ['fhir.initial', '{"valueInteger":1}'], ['fhir.readOnly', 'maybe'], ['fhir.hidden', ''], ['fhir.initialExpression', '{}'], ['fhir.readOnlyExpression', '[]']])('an alias %s="%s" that cannot be read is said', (context, name) => {
    const issues = [];
    const q = load(file({ aliases: `<Alias Context="${context}" Name="${name.replaceAll('"', '&quot;')}"/>` }), issues);
    expect(issues.some((i) => i.severity === 'warning' && i.message.includes(`"${context}"`))).toBe(true);
    expect(find(q.item, 'I.x').initial).toBeUndefined();
  });
  it('the read alias of a group is not reported as unread', () => {
    expect(validateOdm(parseOdm(file({}))).some((i) => /Alias of forms/.test(i.message))).toBe(false);
    expect(validateOdm(parseOdm(file({}).replace('Context="fhir.readOnly"', 'Context="SDTM"'))).some((i) => /Alias of forms/.test(i.message))).toBe(true);
  });
});
