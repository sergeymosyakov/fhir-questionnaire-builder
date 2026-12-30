// CDISC ODM 1.3 import and export: parseOdm → toFHIR, and toOdm back.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import fhirpath from 'fhirpath';
import { parseOdm, validateOdm, toFHIR, fromFHIR } from '../js/fhir/converters/odm/index.js';
import { APP_URL } from '../js/fhir/urls/app.js';
import { rangeCheckPath } from '../js/fhir/converters/odm/checks.js';
import { FHIR } from '../js/fhir/urls/fhir.js';

const SAMPLE = readFileSync('sampledata/odm-demographics.xml', 'utf8');
const NOW = '2026-01-01T00:00:00Z';
const find = (items, id) => { for (const i of items || []) { if (i.linkId === id) return i; const f = find(i.item, id); if (f) return f; } };
const conv = (xml = SAMPLE, opts = {}) => { const issues = []; return { q: toFHIR(parseOdm(xml), { issues, ...opts }), issues }; };
const back = (q, issues = []) => fromFHIR(q, { issues, now: NOW });
const tr = (node, target = '_text') => Object.fromEntries(((target === '_text' ? node?._text?.extension : node?._valueCoding?._display?.extension) || []).map((e) => [e.extension.find((x) => x.url === 'lang').valueCode, e.extension.find((x) => x.url === 'content').valueString]));
const constraint = (item, n) => (item.extension || []).filter((e) => e.url === FHIR.constraint)[n];
const sub = (ext, url) => ext.extension.find((x) => x.url === url);
const rule = (item, n = 0) => sub(constraint(item, n), 'expression').valueString;
const check = (expr, items) => { const r = { resourceType: 'QuestionnaireResponse', item: items }; return fhirpath.evaluate(r, expr, { resource: r }); };
const wrapOdm = (meta, extra = '') => `<?xml version="1.0"?><ODM xmlns="http://www.cdisc.org/ns/odm/v1.3" ODMVersion="1.3.2" FileOID="F" FileType="Snapshot" CreationDateTime="2026-01-01T00:00:00Z"><Study OID="S"><GlobalVariables><StudyName>T</StudyName></GlobalVariables><MetaDataVersion OID="M" Name="N">${meta}</MetaDataVersion></Study></ODM>${extra}`;

describe('parseOdm', () => {
  it.each([['text that is not XML', 'hello <'], ['XML that is not ODM', '<a/>'], ['an ODM with no Study', '<ODM xmlns="http://www.cdisc.org/ns/odm/v1.3"/>'], ['a Study with no MetaDataVersion', '<ODM xmlns="http://www.cdisc.org/ns/odm/v1.3"><Study OID="s"/></ODM>']])('refuses %s', (_n, text) => {
    expect(() => parseOdm(text)).toThrow();
  });
  it('reads the structure of the sample', () => {
    const odm = parseOdm(SAMPLE);
    expect(odm.odmVersion).toBe('1.3.2');
    expect(odm.study).toMatchObject({ oid: 'S.DEMO', name: 'Demographics and adverse events', protocolName: 'DEMO-001' });
    expect(odm.forms.map((f) => f.oid)).toEqual(['F.DM']);
    expect(odm.forms[0].itemGroupRefs.map((r) => r.oid)).toEqual(['IG.DM', 'IG.AE', 'IG.HI', 'IG.MED']);
    expect(odm.itemGroups.get('IG.AE')).toMatchObject({ repeating: true, attrs: { Domain: 'AE' } });
    expect([...odm.items.keys()]).toHaveLength(21);
    expect(odm.items.get('I.AGE').rangeChecks).toHaveLength(2);
    expect(odm.items.get('I.AGE').rangeChecks[0]).toMatchObject({ comparator: 'GE', softHard: 'Hard', values: ['18'] });
    expect(odm.codeLists.get('CL.SEX').items.map((x) => x.coded)).toEqual(['F', 'M', 'U']);
    expect(odm.codeLists.get('CL.AESEV').items.every((x) => x.enumerated)).toBe(true);
    expect(odm.events[0]).toMatchObject({ oid: 'SE.SCREEN', formRefs: [{ oid: 'F.DM' }] });
  });
  it('puts item references in the order of their numbers, not of the file', () => {
    const odm = parseOdm(wrapOdm('<FormDef OID="F" Name="F"><ItemGroupRef ItemGroupOID="G" OrderNumber="1"/></FormDef><ItemGroupDef OID="G" Name="G"><ItemRef ItemOID="B" OrderNumber="2"/><ItemRef ItemOID="A" OrderNumber="1"/><ItemRef ItemOID="C"/></ItemGroupDef>'));
    expect(odm.itemGroups.get('G').itemRefs.map((r) => r.oid)).toEqual(['A', 'B', 'C']);
  });
});

describe('validateOdm', () => {
  const list = (meta) => validateOdm(parseOdm(wrapOdm(meta)));
  it('is quiet about the sample', () => { expect(validateOdm(parseOdm(SAMPLE))).toEqual([]); });
  it('reports a file with no form', () => { expect(list('').some((i) => i.severity === 'error' && /no form/.test(i.message))).toBe(true); });
  it('reports a reference to something that is not defined', () => {
    const m = '<FormDef OID="F" Name="F"><ItemGroupRef ItemGroupOID="NOPE" OrderNumber="1"/></FormDef><ItemGroupDef OID="G" Name="G"><ItemRef ItemOID="NOPE2" OrderNumber="1"/></ItemGroupDef><ItemDef OID="I" Name="I" DataType="text"><CodeListRef CodeListOID="NOPE3"/></ItemDef>';
    expect(list(m).filter((i) => i.severity === 'error').map((i) => i.nodeId).sort()).toEqual(['F', 'G', 'I']);
  });
  it('warns about a calculation, a collection condition, an external list and unsupported types', () => {
    const m = '<FormDef OID="F" Name="F"><ItemGroupRef ItemGroupOID="G" OrderNumber="1"/></FormDef><ItemGroupDef OID="G" Name="G"><ItemRef ItemOID="I" OrderNumber="1" MethodOID="M1" CollectionExceptionConditionOID="C1"/><ItemRef ItemOID="J" OrderNumber="2"/><ItemRef ItemOID="K" OrderNumber="3"/></ItemGroupDef><ItemDef OID="I" Name="I" DataType="partialDate"/><ItemDef OID="J" Name="J" DataType="text"><CodeListRef CodeListOID="X"/></ItemDef><ItemDef OID="K" Name="K" DataType="base64Binary"/><CodeList OID="X" Name="X" DataType="text"><ExternalCodeList Dictionary="MedDRA"/></CodeList>';
    const w = list(m).filter((i) => i.severity === 'warning').map((i) => `${i.nodeId}:${i.message.slice(0, 30)}`);
    expect(w.length).toBe(5);
  });
});

describe('toFHIR', () => {
  const { q, issues } = conv();
  it('makes the groups of the form, in order, with the repeating one repeating', () => {
    expect(q.item.map((i) => [i.linkId, i.type, !!i.repeats])).toEqual([['IG.DM', 'group', false], ['IG.AE', 'group', true], ['IG.HI', 'group', false]]);
    expect(find(q.item, 'IG.DM').item.map((i) => i.linkId)).toEqual(['I.SUBJID', 'I.AGE', 'I.SEX', 'I.BRTHDTC', 'I.WEIGHT', 'I.CONSENT', 'I.AGEMONTHS', 'I.COUNTRY', 'I.PROTVER']);
  });
  it('maps the data types, mandatory and lengths', () => {
    const t = (id) => find(q.item, id);
    expect(['I.SUBJID', 'I.AGE', 'I.SEX', 'I.BRTHDTC', 'I.WEIGHT', 'I.CONSENT', 'I.AETERM', 'I.AENOTE'].map((id) => t(id).type)).toEqual(['string', 'integer', 'choice', 'date', 'decimal', 'boolean', 'string', 'text']);
    expect(t('I.SUBJID')).toMatchObject({ required: true, maxLength: 12 });
    expect(t('I.BRTHDTC').required).toBeUndefined();
    expect(t('I.WEIGHT').extension.find((e) => e.url === FHIR.maxDecimalPlaces).valueInteger).toBe(1);
  });
  it('uses the question text, and the name of the group description', () => {
    expect(find(q.item, 'I.AGE').text).toBe('Age (years)');
    expect(find(q.item, 'IG.DM').text).toBe('About the participant');
    expect(q.title).toBe('Demographics and adverse events');
    expect(q.description).toMatch(/small clinical-data-capture form/);
  });
  it('makes the options of a code list, with the label of each language', () => {
    const sex = find(q.item, 'I.SEX');
    expect(sex.answerOption.map((o) => [o.valueCoding.code, o.valueCoding.display])).toEqual([['F', 'Female'], ['M', 'Male'], ['U', 'Unknown']]);
    expect(sex.answerOption.map((o) => tr(o, 'coding'))).toEqual([{ fr: 'Femme' }, { fr: 'Homme' }, { fr: 'Inconnu' }]);
    expect(find(q.item, 'I.AESEV').answerOption.map((o) => o.valueCoding.code)).toEqual(['MILD', 'MODERATE', 'SEVERE']);
  });
  it('other languages are translations of the question and of the group', () => {
    expect(tr(find(q.item, 'I.AGE'))).toEqual({ fr: 'Âge (années)' });
    expect(tr(find(q.item, 'IG.DM'))).toEqual({ fr: 'À propos du participant' });
  });
  it('a range check is a rule over the answer: hard is an error, soft a warning, an empty answer passes', () => {
    const age = find(q.item, 'I.AGE');
    expect(sub(constraint(age, 0), 'severity').valueCode).toBe('error');
    expect(sub(constraint(age, 1), 'severity').valueCode).toBe('warning');
    expect(sub(constraint(age, 0), 'human').valueString).toBe('Participants must be 18 or older.');
    const ans = (v) => (v === undefined ? [] : [{ linkId: 'I.AGE', answer: [{ valueInteger: v }] }]);
    expect(check(rule(age, 0), ans(17))).toEqual([false]);
    expect(check(rule(age, 0), ans(18))).toEqual([true]);
    expect(check(rule(age, 0), ans(undefined))).toEqual([true]);
    expect(check(rule(age, 1), ans(101))).toEqual([false]);
    expect(check(rule(age, 1), ans(100))).toEqual([true]);
    expect(check(rule(find(q.item, 'I.WEIGHT')), [{ linkId: 'I.WEIGHT', answer: [{ valueDecimal: 0 }] }])).toEqual([false]); // GT 0
  });
  it('keeps the study, the form and what it has no field for in extensions', () => {
    const study = JSON.parse(q.extension.find((e) => e.url.endsWith('odm/study')).valueString);
    expect(study).toMatchObject({ fileOid: 'ODM.DEMO.1', study: { oid: 'S.DEMO' }, mdv: { oid: 'MDV.1' } });
    const item = JSON.parse(find(q.item, 'I.SUBJID').extension.find((e) => e.url.endsWith('odm/item')).valueString);
    expect(item).toMatchObject({ oid: 'I.SUBJID', attrs: { SDSVarName: 'SUBJID' }, aliases: [{ context: 'SDTM', name: 'DM.SUBJID' }] });
  });
  it('says nothing about the sample', () => { expect(issues.filter((i) => i.severity !== 'info')).toEqual([]); });
});

describe('what the conversion cannot do', () => {
  it('a data type with no counterpart, and a check that has no rule, are reported', () => {
    const m = '<FormDef OID="F" Name="F"><ItemGroupRef ItemGroupOID="G" OrderNumber="1"/></FormDef><ItemGroupDef OID="G" Name="G"><ItemRef ItemOID="I" OrderNumber="1"/><ItemRef ItemOID="J" OrderNumber="2"/></ItemGroupDef><ItemDef OID="I" Name="I" DataType="partialDate"/><ItemDef OID="J" Name="J" DataType="integer"><RangeCheck Comparator="GE" SoftHard="Soft"><CheckValue>abc</CheckValue></RangeCheck></ItemDef>';
    const { q, issues } = conv(wrapOdm(m));
    expect(find(q.item, 'I').type).toBe('string');
    expect(issues.filter((i) => i.severity === 'warning').map((i) => i.nodeId).sort()).toEqual(['I', 'J']);
  });
  it('an IN check with several values is one rule', () => {
    expect(check(rangeCheckPath('x', 'string', { comparator: 'IN', values: ['a', 'b'] }), [{ linkId: 'x', answer: [{ valueString: 'b' }] }])).toEqual([true]);
    expect(check(rangeCheckPath('x', 'string', { comparator: 'NOTIN', values: ['a', 'b'] }), [{ linkId: 'x', answer: [{ valueString: 'b' }] }])).toEqual([false]);
    expect(rangeCheckPath('x', 'string', { comparator: 'GE', values: ['a', 'b'] })).toBeNull();
    expect(rangeCheckPath('x', 'integer', { comparator: 'GE', values: [] })).toBeNull();
  });
  it('the text of a check value that has a quote is escaped', () => {
    expect(check(rangeCheckPath('x', 'string', { comparator: 'EQ', values: ["it's"] }), [{ linkId: 'x', answer: [{ valueString: "it's" }] }])).toEqual([true]);
  });
});

// ── export ───────────────────────────────────────────────────────────────────
// the ODM an export gives, as a comparable model: what matters of forms, groups, items and code lists
const summary = (xml) => {
  const o = parseOdm(xml);
  const lang = (t) => t.map((x) => `${x.lang}:${x.text}`);
  return {
    study: o.study, events: o.events.map((e) => [e.oid, e.formRefs.map((r) => r.oid)]),
    forms: o.forms.map((f) => [f.oid, f.name, f.repeating, f.itemGroupRefs.map((r) => r.oid), lang(f.description)]),
    groups: [...o.itemGroups.values()].map((g) => [g.oid, g.name, g.repeating, lang(g.description), g.itemRefs.map((r) => [r.oid, r.mandatory]), g.attrs]),
    items: [...o.items.values()].map((i) => [i.oid, i.name, i.dataType, i.length, i.significantDigits, lang(i.question), i.codeListOid, i.rangeChecks.map((c) => [c.comparator, c.softHard, c.values, lang(c.messages)]), i.aliases, i.attrs]),
    lists: [...o.codeLists.values()].map((c) => [c.oid, c.name, c.dataType, c.items.map((x) => [x.coded, x.enumerated, lang(x.decode)])]),
  };
};

describe('toOdm: the sample comes back as it was', () => {
  const xml = back(conv().q);
  it('is ODM 1.3.2 that reads again', () => {
    expect(xml).toMatch(/^<\?xml version="1.0" encoding="UTF-8"\?>\n<ODM xmlns="http:\/\/www.cdisc.org\/ns\/odm\/v1.3" ODMVersion="1.3.2"/);
    expect(() => parseOdm(xml)).not.toThrow();
    expect(validateOdm(parseOdm(xml))).toEqual([]);
  });
  it('has the same forms, groups, items, range checks and code lists', () => {
    expect(summary(xml)).toEqual(summary(SAMPLE));
  });
  it('writes the file and creation time it is given', () => {
    expect(xml).toContain(`CreationDateTime="${NOW}"`);
    expect(xml).toContain('FileOID="ODM.DEMO.1"');
  });
  it('is stable: converting the export again gives the same export', () => {
    expect(back(toFHIR(parseOdm(xml)))).toBe(xml);
  });
});

describe('toOdm: edits in the builder', () => {
  const fresh = () => conv().q;
  it('a changed question text, a changed option and an added translation are written', () => {
    const q = fresh();
    find(q.item, 'I.AGE').text = 'Age at screening';
    find(q.item, 'I.SEX').answerOption[0].valueCoding.display = 'Woman';
    find(q.item, 'I.SUBJID')._text.extension.push({ url: FHIR.translation, extension: [{ url: 'lang', valueCode: 'de' }, { url: 'content', valueString: 'Probandennummer' }] });
    const s = summary(back(q));
    expect(s.items.find((i) => i[0] === 'I.AGE')[5]).toEqual(['en:Age at screening', 'fr:Âge (années)']);
    expect(s.lists.find((l) => l[0] === 'CL.SEX')[3][0][2][0]).toBe('en:Woman');
    expect(s.items.find((i) => i[0] === 'I.SUBJID')[5]).toContain('de:Probandennummer');
  });
  it('a removed range rule is no longer a check; a changed message and severity are written', () => {
    const q = fresh();
    const age = find(q.item, 'I.AGE');
    const rules = age.extension.filter((e) => e.url === FHIR.constraint);
    age.extension = age.extension.filter((e) => e !== rules[1]); // the soft check
    sub(rules[0], 'human').valueString = 'Adults only.';
    const s = summary(back(q));
    expect(s.items.find((i) => i[0] === 'I.AGE')[7]).toEqual([['GE', 'Hard', ['18'], ['en:Adults only.', ]]]);
  });
  it('a rule changed in the builder is written as the formula it is now', () => {
    const q = fresh();
    const rule0 = constraint(find(q.item, 'I.AGE'), 0);
    sub(rule0, 'expression').valueString = 'true';
    const issues = [];
    const s = summary(back(q, issues));
    expect(s.items.find((i) => i[0] === 'I.AGE')[7].map((c) => c[0])).toEqual(['LE', '']);
    expect(parseOdm(back(q)).items.get('I.AGE').rangeChecks[1].formal[0]).toEqual({ context: 'FHIRPath', text: '/* not in XPath */ true' });
    expect(issues.filter((i) => i.nodeId === 'I.AGE')).toEqual([]);
  });
  it('limits set in the builder are range checks', () => {
    const q = fresh();
    const weight = find(q.item, 'I.WEIGHT');
    weight.extension.push({ url: FHIR.minValue, valueDecimal: 2.5 }, { url: FHIR.maxValue, valueDecimal: 400 });
    const checks = summary(back(q)).items.find((i) => i[0] === 'I.WEIGHT')[7];
    expect(checks.map((c) => [c[0], c[1], c[2]])).toEqual([['GT', 'Hard', ['0']], ['GE', 'Hard', ['2.5']], ['LE', 'Hard', ['400']]]);
  });
  it('a changed type is written as the new data type', () => {
    const q = fresh();
    find(q.item, 'I.SUBJID').type = 'integer';
    find(q.item, 'I.AESTDTC').type = 'dateTime';
    const s = summary(back(q));
    expect(s.items.find((i) => i[0] === 'I.SUBJID')[2]).toBe('integer');
    expect(s.items.find((i) => i[0] === 'I.AESTDTC')[2]).toBe('datetime');
  });
  it('a question that is no longer required is not mandatory', () => {
    const q = fresh();
    delete find(q.item, 'I.AGE').required;
    const g = summary(back(q)).groups.find((x) => x[0] === 'IG.DM');
    expect(g[4].find((r) => r[0] === 'I.AGE')[1]).toBe(false);
  });
  it('a question added in the builder gets an item and a reference', () => {
    const q = fresh();
    find(q.item, 'IG.DM').item.push({ linkId: 'height cm', text: 'Height (cm)', type: 'decimal', required: true });
    const s = summary(back(q));
    const added = s.items.find((i) => i[1] === 'height_cm');
    expect([added[0], added[2], added[5]]).toEqual(['I.height_cm', 'float', ['en:Height (cm)']]);
    expect(s.groups.find((x) => x[0] === 'IG.DM')[4].map((r) => r[0])).toContain('I.height_cm');
  });
  it('an option list that two questions share is written once', () => {
    const q = fresh();
    find(q.item, 'IG.DM').item.push({ ...JSON.parse(JSON.stringify(find(q.item, 'I.SEX'))), linkId: 'I.SEX2' });
    expect(summary(back(q)).lists.filter((l) => l[1] === 'Sex')).toHaveLength(1);
  });
});

describe('toOdm: a questionnaire that did not come from ODM', () => {
  const q = { resourceType: 'Questionnaire', id: 'intake', title: 'Intake', status: 'draft', item: [
    { linkId: 'name', type: 'string', text: 'Your name', required: true },
    { linkId: 'note', type: 'display', text: 'Please answer all.' },
    { linkId: 'a', type: 'group', text: 'About', item: [
      { linkId: 'age', type: 'integer', text: 'Age', enableWhen: [{ question: 'name', operator: 'exists', answerBoolean: true }] },
      { linkId: 'b', type: 'group', text: 'Nested', repeats: true, item: [{ linkId: 'x', type: 'boolean', text: 'X' }] },
    ] },
    { linkId: 'when', type: 'dateTime', text: 'When' },
    { linkId: 'pick', type: 'open-choice', text: 'Pick', answerOption: [{ valueCoding: { code: '1', display: 'One' } }] },
    { linkId: 'photo', type: 'attachment', text: 'Photo' },
  ] };
  const issues = [];
  const xml = back(q, issues);
  const s = summary(xml);
  it('is valid ODM with one study event, one form and its groups', () => {
    expect(validateOdm(parseOdm(xml))).toEqual([]);
    expect(s.events).toEqual([['SE.1', ['F.1']]]);
    expect(s.forms.map((f) => [f[0], f[1]])).toEqual([['F.1', 'Intake']]);
  });
  it('puts loose questions in groups of their own where they stand, and flattens a nested group', () => {
    expect(s.groups.map((g) => g[0])).toEqual(['IG.F.1.main', 'IG.a', 'IG.b', 'IG.F.1.main2']);
    expect(s.groups.find((g) => g[0] === 'IG.b')[2]).toBe(true);
    expect(s.forms[0][3]).toEqual(['IG.F.1.main', 'IG.a', 'IG.b', 'IG.F.1.main2']);
  });
  it('maps the types and writes the options of an open choice', () => {
    const t = (id) => s.items.find((i) => i[0] === `I.${id}`);
    expect([t('name'), t('age'), t('when'), t('pick'), t('x')].map((i) => i[2])).toEqual(['text', 'integer', 'datetime', 'text', 'boolean']);
    expect(s.lists[0][3].map((x) => x[0])).toEqual(['1', 'other']);
    expect(t('pick.other')[2]).toBe('text');
  });
  it('says what it could not write', () => {
    const msg = issues.map((i) => `${i.nodeId}: ${i.message}`).join('\n');
    expect(msg).toMatch(/note.*no static text/);
    expect(msg).not.toMatch(/age.*show-when condition/); // a show-when of the builder is written as a collection condition
    expect(xml).toContain('CollectionExceptionConditionOID="CD.age"');
    expect(msg).toMatch(/b.*nested in "a".*group of its own/);
    expect(msg).not.toMatch(/pick/);
    expect(msg).toMatch(/photo.*exported as text/);
  });
  it('escapes what XML must have escaped', () => {
    const out = back({ resourceType: 'Questionnaire', title: 'A & B <c> "d"', status: 'draft', item: [{ linkId: 'q', type: 'string', text: 'x < y & "z" > 1' }] });
    expect(out).toContain('x &lt; y &amp; &quot;z&quot; &gt; 1');
    expect(parseOdm(out).items.get('I.q').question[0].text).toBe('x < y & "z" > 1');
    expect(parseOdm(out).study.name).toBe('A & B <c> "d"');
  });
  it('names stay valid and distinct when linkIds are odd or repeat after cleaning', () => {
    const out = back({ resourceType: 'Questionnaire', status: 'draft', item: [{ linkId: '1.2', type: 'string', text: 'A' }, { linkId: 'a b', type: 'string', text: 'B' }, { linkId: 'a_b', type: 'string', text: 'C' }] });
    const oids = [...parseOdm(out).items.keys()];
    expect(new Set(oids).size).toBe(3);
    expect(oids.every((o) => /^[A-Za-z_][A-Za-z0-9_.-]*$/.test(o))).toBe(true);
  });
});

describe('a file with several forms', () => {
  const m = '<StudyEventDef OID="E" Name="E" Repeating="No" Type="Common"><FormRef FormOID="F1" OrderNumber="1" Mandatory="Yes"/><FormRef FormOID="F2" OrderNumber="2" Mandatory="No"/></StudyEventDef>' +
    '<FormDef OID="F1" Name="One" Repeating="No"><ItemGroupRef ItemGroupOID="G1" OrderNumber="1"/></FormDef><FormDef OID="F2" Name="Two" Repeating="Yes"><ItemGroupRef ItemGroupOID="G2" OrderNumber="1"/></FormDef>' +
    '<ItemGroupDef OID="G1" Name="G1" Repeating="No"><ItemRef ItemOID="A" OrderNumber="1" Mandatory="Yes"/></ItemGroupDef><ItemGroupDef OID="G2" Name="G2" Repeating="No"><ItemRef ItemOID="B" OrderNumber="1"/></ItemGroupDef>' +
    '<ItemDef OID="A" Name="A" DataType="text"/><ItemDef OID="B" Name="B" DataType="integer"/>';
  const xml = wrapOdm(m);
  it('each form is a group holding its groups, and the forms come back', () => {
    const { q } = conv(xml);
    expect(q.item.map((i) => [i.linkId, i.type, !!i.repeats, i.item.map((g) => g.linkId)])).toEqual([['F1', 'group', false, ['G1']], ['F2', 'group', true, ['G2']]]);
    const s = summary(back(q));
    expect(s.forms.map((f) => [f[0], f[2], f[3]])).toEqual([['F1', false, ['G1']], ['F2', true, ['G2']]]);
    expect(s.events).toEqual([['E', ['F1', 'F2']]]);
  });
  it('a group shared by two forms gets an id of its own in each', () => {
    const shared = wrapOdm('<FormDef OID="F1" Name="One"><ItemGroupRef ItemGroupOID="G" OrderNumber="1"/></FormDef><FormDef OID="F2" Name="Two"><ItemGroupRef ItemGroupOID="G" OrderNumber="1"/></FormDef><ItemGroupDef OID="G" Name="G"><ItemRef ItemOID="A" OrderNumber="1"/></ItemGroupDef><ItemDef OID="A" Name="A" DataType="text"/>');
    const ids = [];
    const walk = (items) => items.forEach((i) => { ids.push(i.linkId); walk(i.item || []); });
    walk(conv(shared).q.item);
    expect(new Set(ids).size).toBe(ids.length);
  });
});

describe('review fixes: valid output, safe expressions, identifiers kept', () => {
  const basic = (opts = {}) => ({ resourceType: 'Questionnaire', status: 'draft', title: 'T', item: [{ linkId: 'c', type: 'choice', text: 'Pick', ...opts }] });
  it('a choice without any option with a code has no code list, and the export says so', () => {
    const issues = [];
    const xml = back(basic({ answerOption: [{ valueCoding: { display: 'No code' } }] }), issues);
    expect(xml).not.toContain('<CodeList');
    expect(xml).not.toContain('<CodeListRef');
    expect(issues.some((i) => i.nodeId === 'c' && /no answer option with a code/.test(i.message))).toBe(true);
    const viaSet = [];
    expect(back(basic({ answerValueSet: '#contained' }), viaSet)).not.toContain('<CodeList');
    expect(viaSet.some((i) => /value set/.test(i.message))).toBe(true);
  });
  it('an option without a code is skipped, the others keep their own kind (enumerated or decoded)', () => {
    const { q } = conv();
    const sev = find(q.item, 'I.AESEV');
    sev.answerOption.unshift({ valueCoding: { display: 'No code' } });
    const list = summary(back(q)).lists.find((l) => l[0] === 'CL.AESEV');
    expect(list[3].map((x) => [x[0], x[1]])).toEqual([['MILD', true], ['MODERATE', true], ['SEVERE', true]]);
  });
  it('a link id with a quote is quoted in the rule: it neither breaks nor changes the expression', () => {
    for (const oid of ["I'X", "A' or true or 'b"]) {
      const m = `<FormDef OID="F" Name="F"><ItemGroupRef ItemGroupOID="G" OrderNumber="1"/></FormDef><ItemGroupDef OID="G" Name="G"><ItemRef ItemOID="${oid.replace(/'/g, '&apos;')}" OrderNumber="1"/></ItemGroupDef><ItemDef OID="${oid.replace(/'/g, '&apos;')}" Name="X" DataType="integer"><RangeCheck Comparator="GE" SoftHard="Hard"><CheckValue>5</CheckValue></RangeCheck></ItemDef>`;
      const { q } = conv(wrapOdm(m));
      const item = q.item[0].item[0];
      expect(item.linkId).toBe(oid);
      const answer = (v) => [{ linkId: oid, answer: [{ valueInteger: v }] }];
      expect(check(rule(item), answer(3))).toEqual([false]);
      expect(check(rule(item), answer(7))).toEqual([true]);
      expect(check(rule(item), [])).toEqual([true]);
    }
  });
  it('identifiers that are not names (1, 2, I:X) come back as they were, and the study event keeps its place', () => {
    const m = '<StudyEventDef OID="E:1" Name="Baseline" Repeating="Yes" Type="Scheduled"><FormRef FormOID="1" OrderNumber="1" Mandatory="No"/></StudyEventDef><FormDef OID="1" Name="One"><ItemGroupRef ItemGroupOID="2" OrderNumber="1"/></FormDef><ItemGroupDef OID="2" Name="G"><ItemRef ItemOID="I:X" OrderNumber="1"/></ItemGroupDef><ItemDef OID="I:X" Name="X" DataType="text"><CodeListRef CodeListOID="3"/></ItemDef><CodeList OID="3" Name="L" DataType="text"><CodeListItem CodedValue="a"><Decode><TranslatedText>A</TranslatedText></Decode></CodeListItem></CodeList>';
    const s = summary(back(conv(wrapOdm(m)).q));
    expect(s.forms[0][0]).toBe('1');
    expect(s.groups[0][0]).toBe('2');
    expect(s.items[0][0]).toBe('I:X');
    expect(s.lists[0][0]).toBe('3');
    expect(s.events).toEqual([['E:1', ['1']]]);
    expect(parseOdm(back(conv(wrapOdm(m)).q)).events[0]).toMatchObject({ name: 'Baseline', repeating: 'Yes', type: 'Scheduled' });
  });
  it('an event whose forms are gone is reported, not dropped silently', () => {
    const { q } = conv();
    q.extension = q.extension.filter((e) => !e.url.endsWith('odm/form'));
    q.item.push({ linkId: 'extra', type: 'group', text: 'E', extension: [{ url: 'http://fhir-qb.app/odm/formdef', valueString: JSON.stringify({ oid: 'F.NEW', name: 'New' }) }], item: [] });
    q.item = q.item.filter((i) => i.linkId === 'extra');
    const issues = [];
    back(q, issues);
    expect(issues.some((i) => i.nodeId === 'SE.SCREEN' && /form\(s\) "F\.DM", which are not in the questionnaire any more/.test(i.message))).toBe(true);
    expect(summary(back(q)).events).toEqual([['SE.SCREEN', ['F.NEW']]]); // the form made in the builder is offered by the event
  });
  it('a list is all bare codes or all decoded, never mixed', () => {
    const q = conv().q;
    const sev = find(q.item, 'I.AESEV');
    expect(back(q)).toContain('<EnumeratedItem CodedValue="MILD"/>');
    sev.answerOption[0].valueCoding.display = 'Mild';
    const xml = back(q);
    expect(xml).not.toContain('<EnumeratedItem CodedValue="MODERATE"/>');
    expect(summary(xml).lists.find((l) => l[0] === 'CL.AESEV')[3].map((x) => x[1])).toEqual([false, false, false]);
    sev.answerOption.push({ valueCoding: { code: 'FATAL', display: 'FATAL' } });
    sev.answerOption[0].valueCoding.display = 'MILD';
    expect(back(q)).not.toContain('<EnumeratedItem');
  });
  it('a form made in the builder gets a group even when it is empty', () => {
    const xml = back({ resourceType: 'Questionnaire', status: 'draft', title: 'Empty', item: [] });
    expect(parseOdm(xml).forms[0].itemGroupRefs).toHaveLength(1);
  });
  it('measurement units are written with their definitions, and only the ones that exist', () => {
    const m = '<FormDef OID="F" Name="F"><ItemGroupRef ItemGroupOID="G" OrderNumber="1"/></FormDef><ItemGroupDef OID="G" Name="G"><ItemRef ItemOID="I" OrderNumber="1"/></ItemGroupDef><ItemDef OID="I" Name="I" DataType="float"><MeasurementUnitRef MeasurementUnitOID="MU.KG"/><MeasurementUnitRef MeasurementUnitOID="MU.GONE"/></ItemDef>';
    const withUnits = wrapOdm(m).replace('<MetaDataVersion', '<BasicDefinitions><MeasurementUnit OID="MU.KG" Name="kg"><Symbol><TranslatedText xml:lang="en">kg</TranslatedText></Symbol></MeasurementUnit></BasicDefinitions><MetaDataVersion');
    const out = back(conv(withUnits).q);
    expect(out).toContain('<MeasurementUnit OID="MU.KG" Name="kg">');
    expect(out).toContain('<MeasurementUnitRef MeasurementUnitOID="MU.KG"/>');
    expect(out).not.toContain('MU.GONE');
  });
  it('a numeric code list passes an answer that is no number, and a changed type drops the imported checks', () => {
    const m = '<FormDef OID="F" Name="F"><ItemGroupRef ItemGroupOID="G" OrderNumber="1"/></FormDef><ItemGroupDef OID="G" Name="G"><ItemRef ItemOID="I" OrderNumber="1"/></ItemGroupDef><ItemDef OID="I" Name="I" DataType="integer"><RangeCheck Comparator="LE" SoftHard="Hard"><CheckValue>5</CheckValue></RangeCheck><CodeListRef CodeListOID="L"/></ItemDef><CodeList OID="L" Name="L" DataType="integer"><CodeListItem CodedValue="1"><Decode><TranslatedText>1</TranslatedText></Decode></CodeListItem><CodeListItem CodedValue="UNK"><Decode><TranslatedText>Unknown</TranslatedText></Decode></CodeListItem></CodeList>';
    const q = conv(wrapOdm(m)).q;
    expect(check(rule(q.item[0].item[0]), [{ linkId: 'I', answer: [{ valueCoding: { code: 'UNK' } }] }])).toEqual([true]);
    const intItem = conv(wrapOdm('<FormDef OID="F" Name="F"><ItemGroupRef ItemGroupOID="G" OrderNumber="1"/></FormDef><ItemGroupDef OID="G" Name="G"><ItemRef ItemOID="J" OrderNumber="1"/></ItemGroupDef><ItemDef OID="J" Name="J" DataType="integer"><RangeCheck Comparator="GE" SoftHard="Hard"><CheckValue>1</CheckValue></RangeCheck></ItemDef>')).q;
    find(intItem.item, 'J').type = 'string';
    const issues = [];
    expect(summary(back(intItem, issues)).items[0][7]).toEqual([]);
    expect(issues.some((i) => /type of "J" was changed/.test(i.message))).toBe(true);
  });
  it('an error message that exists only in another language is not duplicated', () => {
    const m = '<FormDef OID="F" Name="F"><ItemGroupRef ItemGroupOID="G" OrderNumber="1"/></FormDef><ItemGroupDef OID="G" Name="G"><ItemRef ItemOID="I" OrderNumber="1"/></ItemGroupDef><ItemDef OID="I" Name="I" DataType="integer"><Question><TranslatedText xml:lang="en">Q</TranslatedText></Question><RangeCheck Comparator="GE" SoftHard="Hard"><CheckValue>1</CheckValue><ErrorMessage><TranslatedText xml:lang="fr">Trop petit</TranslatedText></ErrorMessage></RangeCheck></ItemDef>';
    expect(summary(back(conv(wrapOdm(m)).q)).items[0][7]).toEqual([['GE', 'Hard', ['1'], ['fr:Trop petit']]]);
  });
  it('a title or description cleared in the builder is cleared', () => {
    const q = conv().q;
    delete q.description;
    expect(parseOdm(back(q)).study.description).toBe('Demographics and adverse events'); // never empty: falls back to the name
    const m = conv();
    m.q.title = '';
    expect(parseOdm(back(m.q)).study.name).toBe('Questionnaire');
  });
  it('an emoji survives, a lone half of one does not', () => {
    const out = back({ resourceType: 'Questionnaire', status: 'draft', item: [{ linkId: 'q', type: 'string', text: 'Hi 😀 \uD83D x \uDE00 y' }] });
    expect(parseOdm(out).items.get('I.q').question[0].text).toBe('Hi 😀  x  y');
  });
  it('a shared group or item is reported as copies on import, a form defined twice is warned about', () => {
    const shared = wrapOdm('<FormDef OID="F1" Name="One"><ItemGroupRef ItemGroupOID="G" OrderNumber="1"/></FormDef><FormDef OID="F1" Name="Again"><ItemGroupRef ItemGroupOID="G" OrderNumber="1"/></FormDef><ItemGroupDef OID="G" Name="G"><ItemRef ItemOID="A" OrderNumber="1"/></ItemGroupDef><ItemDef OID="A" Name="A" DataType="text"/>');
    expect(validateOdm(parseOdm(shared)).some((i) => /FormDef "F1" is defined more than once/.test(i.message))).toBe(true);
    expect(conv(shared).issues.some((i) => /group "G" is used more than once/.test(i.message))).toBe(true);
  });
  it('characters XML cannot hold are dropped, so the file still reads', () => {
    const xml = back({ resourceType: 'Questionnaire', status: 'draft', title: 'T\u0001', item: [{ linkId: 'q', type: 'string', text: 'Pick\u0001 me\u000B\uFFFE and \uD800 more' }] });
    expect([...xml].some((c) => { const n = c.codePointAt(0); return (n < 0x20 && ![9, 10, 13].includes(n)) || n === 0xFFFE; })).toBe(false); // no character XML 1.0 cannot hold
    expect(parseOdm(xml).items.get('I.q').question[0].text).toBe('Pick me and  more');
  });
  it('the name of a code list is one line and never empty', () => {
    const xml = back(basic({ text: 'Line one\nline two', answerOption: [{ valueCoding: { code: 'a', display: 'A' } }] }));
    expect(parseOdm(xml).codeLists.get('CL.c').name).toBe('Line one line two');
    const noText = back({ resourceType: 'Questionnaire', status: 'draft', item: [{ linkId: 'c', type: 'choice', text: '', answerOption: [{ valueCoding: { code: 'a' } }] }] });
    expect(parseOdm(noText).codeLists.get('CL.c').name).toBe('c');
  });
  it('a check without a message has none after the export, a changed message is written', () => {
    const m = '<FormDef OID="F" Name="F"><ItemGroupRef ItemGroupOID="G" OrderNumber="1"/></FormDef><ItemGroupDef OID="G" Name="G"><ItemRef ItemOID="I" OrderNumber="1"/></ItemGroupDef><ItemDef OID="I" Name="I" DataType="integer"><RangeCheck Comparator="GT" SoftHard="Soft"><CheckValue>3</CheckValue></RangeCheck></ItemDef>';
    const { q } = conv(wrapOdm(m));
    expect(summary(back(q)).items[0][7]).toEqual([['GT', 'Soft', ['3'], []]]);
    sub(constraint(find(q.item, 'I'), 0), 'human').valueString = 'Above three, please.';
    expect(summary(back(q)).items[0][7]).toEqual([['GT', 'Soft', ['3'], ['en:Above three, please.']]].map((c) => [c[0], c[1], c[2], [`${'' }:Above three, please.`]]));
  });
  it('the codes of a numeric code list are compared as numbers', () => {
    const m = '<FormDef OID="F" Name="F"><ItemGroupRef ItemGroupOID="G" OrderNumber="1"/></FormDef><ItemGroupDef OID="G" Name="G"><ItemRef ItemOID="I" OrderNumber="1"/></ItemGroupDef><ItemDef OID="I" Name="I" DataType="integer"><RangeCheck Comparator="GT" SoftHard="Hard"><CheckValue>5</CheckValue></RangeCheck><CodeListRef CodeListOID="L"/></ItemDef><CodeList OID="L" Name="L" DataType="integer"><CodeListItem CodedValue="3"><Decode><TranslatedText>3</TranslatedText></Decode></CodeListItem><CodeListItem CodedValue="10"><Decode><TranslatedText>10</TranslatedText></Decode></CodeListItem></CodeList>';
    const item = conv(wrapOdm(m)).q.item[0].item[0];
    const answer = (code) => [{ linkId: 'I', answer: [{ valueCoding: { code } }] }];
    expect(check(rule(item), answer('10'))).toEqual([true]);
    expect(check(rule(item), answer('3'))).toEqual([false]);
  });
  it('a title or description edited in the builder wins, an unedited one keeps the imported study text', () => {
    const q = conv().q;
    expect(parseOdm(back(q)).study.name).toBe('Demographics and adverse events');
    q.title = 'Renamed form'; q.description = 'A new description.';
    const o = parseOdm(back(q));
    expect(o.study).toMatchObject({ name: 'Renamed form', description: 'A new description.' });
  });
  it('an OID defined twice is warned about on import', () => {
    const odm = parseOdm(wrapOdm('<FormDef OID="F" Name="F"><ItemGroupRef ItemGroupOID="G" OrderNumber="1"/></FormDef><ItemGroupDef OID="G" Name="G"><ItemRef ItemOID="I" OrderNumber="1"/></ItemGroupDef><ItemDef OID="I" Name="A" DataType="text"/><ItemDef OID="I" Name="B" DataType="text"/>'));
    expect(validateOdm(odm).some((i) => /ItemDef "I" is defined more than once/.test(i.message))).toBe(true);
    expect(odm.items.get('I').name).toBe('B');
  });
  it('an empty order number does not come first', () => {
    const odm = parseOdm(wrapOdm('<FormDef OID="F" Name="F"><ItemGroupRef ItemGroupOID="G" OrderNumber="1"/></FormDef><ItemGroupDef OID="G" Name="G"><ItemRef ItemOID="B" OrderNumber=""/><ItemRef ItemOID="A" OrderNumber="1"/></ItemGroupDef>'));
    expect(odm.itemGroups.get('G').itemRefs.map((r) => r.oid)).toEqual(['A', 'B']);
  });
  it('says that a group condition and several answers in a repeating group are not exported', () => {
    const issues = [];
    back({ resourceType: 'Questionnaire', status: 'draft', item: [{ linkId: 'g', type: 'group', text: 'G', repeats: true, enableWhen: [{ question: 'x', operator: 'exists', answerBoolean: true }], item: [{ linkId: 'm', type: 'string', repeats: true, text: 'M' }] }] }, issues);
    const msg = issues.map((i) => i.message).join('\n');
    expect(msg).toMatch(/group "g" the show-when condition/);
    expect(msg).toMatch(/several answers/);
  });
});

describe('toOdm: a required group', () => {
  const flags = (q) => [...back(q).matchAll(/<ItemGroupRef ItemGroupOID="[^"]*" OrderNumber="\d+" Mandatory="(Yes|No)"/g)].map((m) => m[1]);
  const group = (extra = {}, item = {}) => ({ resourceType: 'Questionnaire', status: 'draft', item: [{ linkId: 'g', type: 'group', text: 'G', ...extra, item: [{ linkId: 'a', type: 'string', text: 'A', ...item }] }] });
  it('is mandatory only when it is required', () => {
    expect(flags(group())).toEqual(['No']);
    expect(flags(group({ required: false }))).toEqual(['No']);
    expect(flags(group({ required: true }))).toEqual(['Yes']);
  });
  it('the group made for loose questions is mandatory when one of them is', () => {
    const loose = (required) => ({ resourceType: 'Questionnaire', status: 'draft', item: [{ linkId: 'a', type: 'string', text: 'A', required }] });
    expect(flags(loose(true))).toEqual(['Yes']);
    expect(flags(loose(false))).toEqual(['No']);
  });
  it('an imported group keeps its flag, and follows the builder after a change', () => {
    const q = conv().q;
    expect(flags(q)).toEqual(['Yes', 'No', 'No', 'No']);
    expect(find(q.item, 'IG.AE').required).toBeUndefined();
    const g = find(q.item, 'IG.DM');
    expect(g.required).toBe(true);
    delete g.required;
    expect(flags(q)[0]).toBe('No');
  });
  it('an imported empty mandatory group is not required, and is written back as mandatory', () => {
    const xml = '<?xml version="1.0"?><ODM xmlns="http://www.cdisc.org/ns/odm/v1.3" ODMVersion="1.3.2"><Study OID="S"><MetaDataVersion OID="M" Name="M"><FormDef OID="F" Name="F" Repeating="No"><ItemGroupRef ItemGroupOID="E" Mandatory="Yes"/></FormDef><ItemGroupDef OID="E" Name="E" Repeating="No"/></MetaDataVersion></Study></ODM>';
    const q = toFHIR(parseOdm(xml), {});
    expect(find(q.item, 'E').required).toBeUndefined();
    expect(flags(q)).toEqual(['Yes']);
  });
  it('a group stored by an earlier import keeps the flag it was imported with', () => {
    const old = group({ extension: [{ url: `${APP_URL.odmNs}itemgroup`, valueString: JSON.stringify({ oid: 'G', name: 'G', refMandatory: true }) }] });
    expect(flags(old)).toEqual(['Yes']);
  });
});
