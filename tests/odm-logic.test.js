// ODM calculations (MethodDef), collection conditions (ConditionDef) and external code lists, in and out.
import { describe, it, expect } from 'vitest';
import fhirpath from 'fhirpath';
import { parseOdm, validateOdm, toFHIR, fromFHIR } from '../js/fhir/converters/odm/index.js';
import { FHIR } from '../js/fhir/urls/fhir.js';

const NOW = '2026-01-01T00:00:00Z';
const wrapOdm = (meta) => `<?xml version="1.0"?><ODM xmlns="http://www.cdisc.org/ns/odm/v1.3" ODMVersion="1.3.2" FileOID="F" FileType="Snapshot" CreationDateTime="${NOW}"><Study OID="S"><GlobalVariables><StudyName>T</StudyName></GlobalVariables><MetaDataVersion OID="M" Name="N">${meta}</MetaDataVersion></Study></ODM>`;
const find = (items, id) => { for (const i of items || []) { if (i.linkId === id) return i; const f = find(i.item, id); if (f) return f; } };
const conv = (xml) => { const issues = []; return { q: toFHIR(parseOdm(xml), { issues }), issues }; };
const back = (q, issues = []) => fromFHIR(q, { issues, now: NOW });
const ext = (item, url) => item.extension?.find((e) => e.url === url)?.valueExpression?.expression;
const at = (expr, answers) => { const r = { resourceType: 'QuestionnaireResponse', item: Object.entries(answers).map(([linkId, v]) => ({ linkId, answer: [typeof v === 'number' ? { valueInteger: v } : { valueString: v }] })) }; return fhirpath.evaluate(r, expr, { resource: r, rootResource: r })[0]; };
const xmlText = (t) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;');
const text = (m) => (m.formal ? `<FormalExpression Context="${m.formal[0]}">${xmlText(m.formal[1])}</FormalExpression>` : '');
const formalOf = (xml) => [...xml.matchAll(/<FormalExpression[^>]*>([^<]*)<\/FormalExpression>/g)].map((m) => m[1].replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&'));
const def = (tag, oid, ctx, expr, extra = '') => `<${tag} OID="${oid}" Name="${oid}"${tag === 'MethodDef' ? ' Type="Computation"' : ''}><Description><TranslatedText xml:lang="en">${oid} text</TranslatedText></Description>${ctx === null ? '' : text({ formal: [ctx, expr] })}${extra}</${tag}>`;
const FORM = (refs, groupRefAttr = '') => `<FormDef OID="F" Name="F"><ItemGroupRef ItemGroupOID="G" OrderNumber="1" Mandatory="Yes"${groupRefAttr}/></FormDef><ItemGroupDef OID="G" Name="G" Repeating="No">${refs}</ItemGroupDef>`;
const ITEMS = '<ItemDef OID="I.A" Name="A" DataType="integer"/><ItemDef OID="I.B" Name="B" DataType="integer"/><ItemDef OID="I.SUM" Name="SUM" DataType="integer"/><ItemDef OID="I.T" Name="T" DataType="text"/>';
const calcFile = (ctx, expr, dataType = 'integer') => wrapOdm(FORM('<ItemRef ItemOID="I.A" OrderNumber="1"/><ItemRef ItemOID="I.B" OrderNumber="2"/><ItemRef ItemOID="I.SUM" OrderNumber="3" MethodOID="M.SUM"/>') + ITEMS.replace('I.SUM" Name="SUM" DataType="integer"', `I.SUM" Name="SUM" DataType="${dataType}"`) + def('MethodDef', 'M.SUM', ctx, expr));
const condFile = (ctx, expr, groupRefAttr = '') => wrapOdm(FORM('<ItemRef ItemOID="I.A" OrderNumber="1"/><ItemRef ItemOID="I.T" OrderNumber="2" CollectionExceptionConditionOID="C.NOTA"/>', groupRefAttr) + ITEMS + def('ConditionDef', 'C.NOTA', ctx, expr));

describe('MethodDef → calculatedExpression', () => {
  it('a formula over items becomes the calculation and the item is read-only', () => {
    const { q, issues } = conv(calcFile('XPath', 'I.A + I.B * 2'));
    const sum = find(q.item, 'I.SUM');
    expect(sum.readOnly).toBe(true);
    const fp = ext(sum, FHIR.calculatedExpression);
    expect(fp).toBeTruthy();
    expect(at(fp, { 'I.A': 3, 'I.B': 4 })).toBe(11);
    expect(issues.some((i) => i.nodeId === 'I.SUM' && /applied/.test(i.message))).toBe(true);
  });
  it('a context that is not XPath is kept, not applied, and reported', () => {
    const { q, issues } = conv(calcFile('Python', 'a + b'));
    expect(ext(find(q.item, 'I.SUM'), FHIR.calculatedExpression)).toBeUndefined();
    expect(find(q.item, 'I.SUM').readOnly).toBeUndefined();
    expect(issues.some((i) => i.nodeId === 'I.SUM' && /not XPath/.test(i.message))).toBe(true);
  });
  it('a formula with no expression, or an unknown name, is kept', () => {
    expect(conv(calcFile(null)).issues.some((i) => /no formal expression/.test(i.message))).toBe(true);
    expect(conv(calcFile('XPath', 'I.A + NOPE')).issues.some((i) => i.nodeId === 'I.SUM' && /not applied/.test(i.message))).toBe(true);
  });
  it('a result that is not the type of the item is not applied', () => {
    const { q, issues } = conv(calcFile('XPath', "concat(I.A, 'x')"));
    expect(ext(find(q.item, 'I.SUM'), FHIR.calculatedExpression)).toBeUndefined();
    expect(issues.some((i) => /not a integer/.test(i.message))).toBe(true);
  });
  it('a MethodDef no item uses is said to be unused', () => {
    const { issues } = conv(wrapOdm(FORM('<ItemRef ItemOID="I.A" OrderNumber="1"/>') + ITEMS + def('MethodDef', 'M.X', 'XPath', 'I.A')));
    expect(issues.some((i) => /"M.X" is not used/.test(i.message))).toBe(true);
  });
  it('is written back while the calculation is unchanged', () => {
    const xml = back(conv(calcFile('XPath', 'I.A + I.B * 2')).q);
    expect(xml).toMatch(/<MethodDef OID="M.SUM"[^>]*Type="Computation"/);
    expect(xml).toContain('<FormalExpression Context="XPath">I.A + I.B * 2</FormalExpression>');
    expect(xml).toContain('MethodOID="M.SUM"');
    expect(validateOdm(parseOdm(xml))).toEqual([]);
  });
  it('an unapplied one is written back as it was', () => {
    const xml = back(conv(calcFile('Python', 'a + b')).q);
    expect(xml).toContain('<FormalExpression Context="Python">a + b</FormalExpression>');
    expect(xml).toContain('MethodOID="M.SUM"');
  });
  it('a calculation changed in the builder is written as that calculation; a removed one is not written', () => {
    const changed = conv(calcFile('XPath', 'I.A + I.B')).q;
    find(changed.item, 'I.SUM').extension.find((e) => e.url === FHIR.calculatedExpression).valueExpression.expression = '1';
    const issues = [];
    const xml = back(changed, issues);
    expect(formalOf(xml)).toEqual(['1']);
    expect(xml).toContain('Context="FHIRPath"');
    expect(xml).not.toContain('I.A + I.B');
    expect(issues.some((i) => i.nodeId === 'I.SUM' && /replaced in the builder/.test(i.message))).toBe(true);
    const removed = conv(calcFile('XPath', 'I.A + I.B')).q;
    find(removed.item, 'I.SUM').extension = find(removed.item, 'I.SUM').extension.filter((e) => e.url !== FHIR.calculatedExpression);
    expect(back(removed)).not.toContain('MethodDef');
  });
  it('the written file reads back as the same calculation', () => {
    const first = conv(calcFile('XPath', 'I.A + I.B')).q;
    const second = conv(back(first)).q;
    expect(ext(find(second.item, 'I.SUM'), FHIR.calculatedExpression)).toBe(ext(find(first.item, 'I.SUM'), FHIR.calculatedExpression));
  });
});

describe('ConditionDef → show condition', () => {
  const NOT_ADULT = 'I.A < 18';
  it('the item is shown unless the collection exception holds; empty does not exclude', () => {
    const { q } = conv(condFile('XPath', NOT_ADULT));
    const fp = ext(find(q.item, 'I.T'), FHIR.enableWhenExpression);
    expect(fp).toBeTruthy();
    expect(at(fp, { 'I.A': 10 })).toBe(false);
    expect(at(fp, { 'I.A': 30 })).toBe(true);
    expect(at(fp, {})).toBe(true);
    expect(ext(find(q.item, 'I.A'), FHIR.enableWhenExpression)).toBeUndefined();
  });
  it('a condition on a group reference applies to the group', () => {
    const { q } = conv(condFile('XPath', NOT_ADULT, ' CollectionExceptionConditionOID="C.NOTA"'));
    expect(ext(find(q.item, 'G'), FHIR.enableWhenExpression)).toBeTruthy();
  });
  it('another language, a non-condition and a missing definition are kept and reported', () => {
    expect(conv(condFile('SAS', 'a < 18')).issues.some((i) => i.nodeId === 'I.T' && /not XPath/.test(i.message))).toBe(true);
    expect(conv(condFile('XPath', 'I.A + 1')).issues.some((i) => i.nodeId === 'I.T' && /not a true\/false/.test(i.message))).toBe(true);
    const missing = wrapOdm(FORM('<ItemRef ItemOID="I.T" OrderNumber="1" CollectionExceptionConditionOID="NOPE"/>') + ITEMS);
    expect(validateOdm(parseOdm(missing)).some((i) => /ConditionDef "NOPE"/.test(i.message))).toBe(true);
  });
  it('is written back as it was while unchanged, and re-reads the same', () => {
    const first = conv(condFile('XPath', NOT_ADULT)).q;
    const xml = back(first);
    expect(formalOf(xml)).toEqual(['I.A < 18']);
    expect(xml).toContain('CollectionExceptionConditionOID="C.NOTA"');
    expect(xml.indexOf('<CodeList') === -1 || xml.indexOf('<ConditionDef') > xml.indexOf('<CodeList')).toBe(true);
    expect(ext(find(conv(xml).q.item, 'I.T'), FHIR.enableWhenExpression)).toBe(ext(find(first.item, 'I.T'), FHIR.enableWhenExpression));
  });
  it('a show-when set in the builder becomes a condition that is not collected unless it holds', () => {
    const q = conv(wrapOdm(FORM('<ItemRef ItemOID="I.A" OrderNumber="1"/><ItemRef ItemOID="I.T" OrderNumber="2"/>') + ITEMS)).q;
    find(q.item, 'I.T').enableWhen = [{ question: 'I.A', operator: '>=', answerInteger: 18 }];
    const xml = back(q);
    expect(formalOf(xml)).toEqual(['not((I.A >= 18))']);
    const again = conv(xml).q;
    const fp = ext(find(again.item, 'I.T'), FHIR.enableWhenExpression);
    expect(at(fp, { 'I.A': 30 })).toBe(true);
    expect(at(fp, { 'I.A': 3 })).toBe(false);
  });
  it('several conditions are joined by the behaviour; strings and codes are quoted', () => {
    const q = conv(wrapOdm(FORM('<ItemRef ItemOID="I.A" OrderNumber="1"/><ItemRef ItemOID="I.T" OrderNumber="2"/>') + ITEMS)).q;
    find(q.item, 'I.T').enableWhen = [{ question: 'I.A', operator: '=', answerInteger: 1 }, { question: 'I.T', operator: '!=', answerString: "it's" }, { question: 'I.A', operator: 'exists', answerBoolean: true }];
    find(q.item, 'I.T').enableBehavior = 'any';
    expect(formalOf(back(q))).toEqual(['not((I.A = 1) or (I.T != "it\'s") or (I.A != \'\'))']);
  });
  it('a builder show-when is joined to the imported condition', () => {
    const q = conv(condFile('XPath', NOT_ADULT)).q;
    find(q.item, 'I.T').enableWhen = [{ question: 'I.A', operator: '>', answerInteger: 5 }];
    const xml = back(q);
    expect(formalOf(xml)).toEqual(['(I.A < 18) or not((I.A > 5))']);
  });
  it('a show-when ODM text cannot say (a quantity, a missing question) is reported and not written', () => {
    const q = conv(wrapOdm(FORM('<ItemRef ItemOID="I.A" OrderNumber="1"/><ItemRef ItemOID="I.T" OrderNumber="2"/>') + ITEMS)).q;
    find(q.item, 'I.T').enableWhen = [{ question: 'I.A', operator: '=', answerQuantity: { value: 1 } }];
    const issues = [];
    const xml = back(q, issues);
    expect(issues.some((i) => i.nodeId === 'I.T' && /show-when condition has no ODM form/.test(i.message))).toBe(true);
    expect(validateOdm(parseOdm(xml))).toEqual([]);
  });
  it('a group show-when is written on the group reference', () => {
    const q = conv(wrapOdm(FORM('<ItemRef ItemOID="I.A" OrderNumber="1"/>') + ITEMS)).q;
    find(q.item, 'G').enableWhen = [{ question: 'I.A', operator: '=', answerInteger: 1 }];
    expect(back(q)).toMatch(/<ItemGroupRef [^>]*CollectionExceptionConditionOID="CD\.G"/);
  });
  it('a FHIRPath show-when that did not come from ODM is written as it is and reads back', () => {
    const q = conv(wrapOdm(FORM('<ItemRef ItemOID="I.A" OrderNumber="1"/><ItemRef ItemOID="I.T" OrderNumber="2"/>') + ITEMS)).q;
    const expression = "%resource.repeat(item).where(linkId='I.A').answer.first().valueInteger > 5";
    find(q.item, 'I.T').extension = [...(find(q.item, 'I.T').extension || []), { url: FHIR.enableWhenExpression, valueExpression: { language: 'text/fhirpath', expression } }];
    const xml = back(q);
    expect(xml).toContain('Context="FHIRPath"');
    expect(formalOf(xml)[0]).toContain("linkId='I.A'");
    const again = ext(find(conv(xml).q.item, 'I.T'), FHIR.enableWhenExpression);
    expect([at(again, { 'I.A': 9 }), at(again, { 'I.A': 1 })]).toEqual([true, false]);
  });
});

describe('FHIRPath formulas', () => {
  it('a calculation made in the builder names its questions by OID and reads back as the same calculation', () => {
    const q = { resourceType: 'Questionnaire', status: 'draft', title: 'T', item: [
      { linkId: 'w', type: 'integer', text: 'W' },
      { linkId: 'h', type: 'integer', text: 'H' },
      { linkId: 'x y', type: 'integer', text: 'X', readOnly: true, extension: [{ url: FHIR.calculatedExpression, valueExpression: { language: 'text/fhirpath', expression: "%resource.repeat(item).where(linkId='w').answer.first().valueInteger * %resource.repeat(item).where(linkId='h').answer.first().valueInteger" } }] },
    ] };
    const xml = back(q);
    expect(formalOf(xml)[0]).toContain("linkId='I.w'");
    expect(formalOf(xml)[0]).toContain("linkId='I.h'");
    expect(xml).toContain('<MethodDef OID="M.x_y"');
    const again = ext(find(conv(xml).q.item, 'I.x_y'), FHIR.calculatedExpression);
    expect(at(again, { 'I.w': 3, 'I.h': 4 })).toBe(12);
  });
  it('every form of a question reference is rewritten to the OID, and one that is not exported is reported', () => {
    const q = { resourceType: 'Questionnaire', status: 'draft', title: 'T', item: [
      { linkId: 'a', type: 'integer', text: 'A' }, { linkId: 'b', type: 'integer', text: 'B' }, { linkId: 'n', type: 'display', text: 'Note' },
      { linkId: 'c', type: 'boolean', text: 'C', readOnly: true, extension: [{ url: FHIR.calculatedExpression, valueExpression: { language: 'text/fhirpath', expression: "%resource.repeat(item).where(linkId='a' or 'b').answer.value.anyTrue() or %resource.repeat(item).where( linkId  =  'a' ).exists() or %resource.repeat(item).where(linkId='n').exists()" } }] },
    ] };
    const issues = [];
    const text = formalOf(back(q, issues))[0];
    expect(text).toContain("linkId='I.a' or 'I.b'");
    expect(text).toContain("linkId  =  'I.a'");
    expect(text).toContain("linkId='n'");
    expect(issues.some((i) => i.nodeId === 'c' && /reads the question "n", which is not exported/.test(i.message))).toBe(true);
  });
  it('an imported FHIRPath formula is applied as it is', () => {
    const { q } = conv(calcFile('FHIRPath', "%resource.repeat(item).where(linkId='I.A').answer.first().valueInteger + 1"));
    expect(at(ext(find(q.item, 'I.SUM'), FHIR.calculatedExpression), { 'I.A': 4 })).toBe(5);
    expect(find(q.item, 'I.SUM').readOnly).toBe(true);
  });
});

describe('what ODM cannot hold of the newer SDC extensions', () => {
  it('a calculated number of entries and a read-only condition are reported, not exported', () => {
    const cqf = { extension: [{ url: FHIR.cqfExpression, valueExpression: { language: 'text/fhirpath', expression: 'true' } }] };
    const q = { resourceType: 'Questionnaire', status: 'draft', title: 'T', item: [
      { linkId: 'g', type: 'group', text: 'G', repeats: true, required: true, extension: [{ url: FHIR.maxOccurs, _valueInteger: cqf }], item: [{ linkId: 'x', type: 'string', text: 'X', readOnly: false, _readOnly: cqf }] },
    ] };
    const issues = [];
    back(q, issues);
    expect(issues.some((i) => i.nodeId === 'g' && /calculated number of entries/.test(i.message))).toBe(true);
    expect(issues.some((i) => i.nodeId === 'x' && /read-only condition/.test(i.message))).toBe(true);
  });
});

describe('ExternalCodeList → answerValueSet', () => {
  const file = (external) => wrapOdm(FORM('<ItemRef ItemOID="I.C" OrderNumber="1"/>') + `<ItemDef OID="I.C" Name="C" DataType="text"><CodeListRef CodeListOID="CL.X"/></ItemDef><CodeList OID="CL.X" Name="X" DataType="text"><ExternalCodeList ${external}/></CodeList>`);
  it('a web address is the value set of a choice', () => {
    const { q } = conv(file('Dictionary="SNOMED CT" Version="2024" href="http://example.org/fhir/ValueSet/x"'));
    expect(find(q.item, 'I.C')).toMatchObject({ type: 'choice', answerValueSet: 'http://example.org/fhir/ValueSet/x' });
  });
  it('a dictionary with no web address stays a text question, reported', () => {
    const { q } = conv(file('Dictionary="MedDRA" Version="26"'));
    expect(find(q.item, 'I.C').type).toBe('string');
    expect(validateOdm(parseOdm(file('Dictionary="MedDRA"'))).some((i) => /external/.test(i.message))).toBe(true);
    expect(validateOdm(parseOdm(file('href="https://example.org/vs"')))).toEqual([]);
  });
  it('is written back with its attributes, and a new value set is written with its address', () => {
    const q = conv(file('Dictionary="SNOMED CT" Version="2024" href="http://example.org/vs/x"')).q;
    expect(back(q)).toContain('<ExternalCodeList Dictionary="SNOMED CT" Version="2024" href="http://example.org/vs/x"/>');
    find(q.item, 'I.C').answerValueSet = 'http://example.org/vs/y';
    const xml = back(q);
    expect(xml).toContain('<ExternalCodeList href="http://example.org/vs/y"/>');
    expect(xml).not.toContain('SNOMED');
    expect(validateOdm(parseOdm(xml))).toEqual([]);
  });
  it('a choice built with a value set gets an external list', () => {
    const q = { resourceType: 'Questionnaire', status: 'draft', title: 'T', item: [{ linkId: 'c', type: 'choice', text: 'C', answerValueSet: 'http://example.org/vs/z' }] };
    expect(back(q)).toContain('<ExternalCodeList href="http://example.org/vs/z"/>');
  });
});

describe('what the builder changed is not silently overruled', () => {
  it('a calculation added to a question whose imported formula was never applied replaces it, with a warning', () => {
    const q = conv(calcFile('Python', 'a + b')).q;
    find(q.item, 'I.SUM').extension.push({ url: FHIR.calculatedExpression, valueExpression: { language: 'text/fhirpath', expression: '5' } });
    const issues = [];
    const xml = back(q, issues);
    expect(formalOf(xml)).toEqual(['5']);
    expect(issues.some((i) => i.nodeId === 'I.SUM' && /replaced in the builder/.test(i.message))).toBe(true);
  });
  it('a show-when added next to an imported condition in another language says the original is not exported', () => {
    const q = conv(condFile('SAS', 'a < 18')).q;
    find(q.item, 'I.T').enableWhen = [{ question: 'I.A', operator: '=', answerInteger: 1 }];
    const issues = [];
    const xml = back(q, issues);
    expect(issues.some((i) => i.nodeId === 'I.T' && /written in SAS/.test(i.message))).toBe(true);
    expect(formalOf(xml)).toEqual(['not((I.A = 1))']);
  });
  it('a changed type drops the imported formula with a warning; the calculation itself is written as FHIRPath', () => {
    const q = conv(calcFile('XPath', 'I.A + I.B')).q;
    find(q.item, 'I.SUM').type = 'string';
    const issues = [];
    const xml = back(q, issues);
    expect(xml).toContain('Context="FHIRPath"');
    expect(xml).not.toContain('I.A + I.B');
    expect(issues.some((i) => i.nodeId === 'I.SUM' && /type of "I.SUM" was changed/.test(i.message))).toBe(true);
  });
  it('a condition made in the builder gets a valid OID, and a formula with no Context is written as XPath', () => {
    const q = conv(wrapOdm(FORM('<ItemRef ItemOID="I.A" OrderNumber="1"/><ItemRef ItemOID="I.T" OrderNumber="2" CollectionExceptionConditionOID="C.X"/>') + ITEMS + def('ConditionDef', 'C.X', '', 'I.A < 18'))).q;
    expect(back(q)).toContain('<FormalExpression Context="XPath">');
    const b = conv(wrapOdm(FORM('<ItemRef ItemOID="I.A" OrderNumber="1"/>') + ITEMS)).q;
    find(b.item, 'I.A').linkId = 'my item';
    find(b.item, 'G').item.push({ linkId: 'other q', type: 'string', text: 'O', enableWhen: [{ question: 'my item', operator: '=', answerInteger: 1 }] });
    expect(back(b)).toContain('ConditionDef OID="CD.other_q"');
  });
  it('a nested group loses the condition of its parent, and the report says so', () => {
    const q = conv(wrapOdm(FORM('<ItemRef ItemOID="I.A" OrderNumber="1"/>') + ITEMS)).q;
    const g = find(q.item, 'G');
    g.enableWhen = [{ question: 'I.A', operator: '=', answerInteger: 1 }];
    g.item.push({ linkId: 'inner', type: 'group', text: 'Inner', item: [{ linkId: 'z', type: 'string', text: 'Z' }] });
    const issues = [];
    back(q, issues);
    expect(issues.some((i) => i.nodeId === 'inner' && /does not apply to it any more/.test(i.message))).toBe(true);
  });
  it('a MethodDef or ConditionDef defined twice is reported', () => {
    const odm = parseOdm(wrapOdm(FORM('<ItemRef ItemOID="I.A" OrderNumber="1"/>') + ITEMS + def('MethodDef', 'M', 'XPath', '1') + def('MethodDef', 'M', 'XPath', '2')));
    expect(validateOdm(odm).some((i) => /MethodDef "M" is defined more than once/.test(i.message))).toBe(true);
  });
});

describe('several MetaDataVersions', () => {
  const two = `<?xml version="1.0"?><ODM xmlns="http://www.cdisc.org/ns/odm/v1.3" ODMVersion="1.3.2" FileOID="F" FileType="Snapshot" CreationDateTime="${NOW}"><Study OID="S"><GlobalVariables><StudyName>T</StudyName></GlobalVariables>`
    + ['1', '2'].map((n) => `<MetaDataVersion OID="M${n}" Name="Version ${n}"><FormDef OID="F${n}" Name="F${n}"><ItemGroupRef ItemGroupOID="G${n}" OrderNumber="1"/></FormDef><ItemGroupDef OID="G${n}" Name="G${n}"><ItemRef ItemOID="I${n}" OrderNumber="1"/></ItemGroupDef><ItemDef OID="I${n}" Name="I${n}" DataType="text"/></MetaDataVersion>`).join('') + '</Study></ODM>';
  it('lists them and reads the first by default', () => {
    const odm = parseOdm(two);
    expect(odm.mdvs.map((m) => [m.oid, m.name])).toEqual([['M1', 'Version 1'], ['M2', 'Version 2']]);
    expect(odm.forms.map((f) => f.oid)).toEqual(['F1']);
  });
  it('reads the one that was chosen; an unknown OID falls back to the first', () => {
    expect(parseOdm(two, { mdv: 'M2' }).forms.map((f) => f.oid)).toEqual(['F2']);
    expect(parseOdm(two, { mdv: 'M2' }).mdv.oid).toBe('M2');
    expect(parseOdm(two, { mdv: 'NOPE' }).forms.map((f) => f.oid)).toEqual(['F1']);
  });
  it('the chosen version is the one that is written back, and the others are said to be left out', () => {
    const odm = parseOdm(two, { mdv: 'M2' });
    expect(validateOdm(odm).some((i) => i.severity === 'warning' && /only "Version 2" is read/.test(i.message))).toBe(true);
    const xml = back(toFHIR(odm));
    expect(xml).toContain('<MetaDataVersion OID="M2"');
    expect(xml).not.toContain('OID="F1"');
  });
  it('a study with one version lists one', () => { expect(parseOdm(calcFile('XPath', 'I.A')).mdvs).toHaveLength(1); });
});
