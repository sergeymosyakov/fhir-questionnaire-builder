// @vitest-environment jsdom
// Regressions found by the pre-PR review of the XLSForm converter.
import { describe, it, expect } from 'vitest';
import fhirpath from 'fhirpath';
import { writeZip } from '../js/core/archive.js';
import { writeWorkbook, readWorkbook, rowsToObjects } from '../js/fhir/converters/xlsform/xlsx.js';
import { parseXlsform } from '../js/fhir/converters/xlsform/parse.js';
import { toFHIR } from '../js/fhir/converters/xlsform/to-fhir.js';
import { toSheets } from '../js/fhir/converters/xlsform/from-fhir.js';
import { parseExpr } from '../js/fhir/converters/formula/parse-xpath.js';
import { toEnableWhen } from '../js/fhir/converters/xlsform/expr.js';
import { toFhirPath } from '../js/fhir/converters/formula/to-fhirpath.js';
import { readFileSync } from 'node:fs';
import { fromFHIR } from '../js/fhir/converters/xlsform/from-fhir.js';
import { XLSFormCompatValidator } from '../js/fhir/validators/xlsform-compat.js';

const HEAD = ['type', 'name', 'label', 'hint', 'required', 'relevant', 'calculation', 'constraint', 'constraint_message', 'default', 'appearance', 'parameters', 'bind::esri:fieldType', 'label::French (fr)'];
const book = (survey, choices = [['list_name', 'name', 'label'], ['yn', 'y', 'Yes'], ['yn', 'n', 'No']], settings = [['form_title', 'default_language'], ['T', '']], head = HEAD) =>
  parseXlsform(writeWorkbook([{ name: 'survey', rows: [head, ...survey.map((o) => head.map((h) => o[h] ?? ''))] }, { name: 'choices', rows: choices }, { name: 'settings', rows: settings }]));
const conv = (...a) => { const issues = []; const q = toFHIR(book(...a), { issues }); return { q, issues }; };
const BLANK = ['label', 'hint', 'relevant', 'calculation', 'constraint', 'constraint_message', 'required', 'required_message', 'default', 'appearance', 'choice_filter', 'repeat_count', 'read_only', 'parameters'];
// headers exactly as written; a column the export left out reads as empty
const sheet = (rows) => rows.slice(1).map((r) => ({ ...Object.fromEntries(BLANK.map((c) => [c, ''])), ...Object.fromEntries(rows[0].map((h, i) => [h, r[i]])) }));
const survey = (q, opts) => sheet(toSheets(q, opts).survey);
const find = (items, id) => { for (const i of items) { if (i.linkId === id) return i; const f = find(i.item || [], id); if (f) return f; } };
const writeBytes = (q) => fromFHIR(q);
const clone = (x) => JSON.parse(JSON.stringify(x));
const drop = (item, tail) => { item.extension = item.extension.filter((e) => !e.url.endsWith(tail)); };

describe('groups keep their own columns through the export', () => {
  const { q } = conv([
    { type: 'integer', name: 'age', label: 'Age' },
    { type: 'begin group', name: 'g', label: 'G', hint: 'group hint', required: 'yes', relevant: '${age} > 5', 'bind::esri:fieldType': 'kept' },
    { type: 'text', name: 'inner', label: 'Inner' }, { type: 'end group' },
  ]);
  it('hint becomes a help child of the group', () => {
    expect(find(q.item, 'g').item[0]).toMatchObject({ type: 'display', text: 'group hint' });
  });
  it('relevant, required, extras and hint come back on the group row', () => {
    const g = survey(q).find((r) => r.name === 'g');
    expect(g).toMatchObject({ type: 'begin group', relevant: '${age} > 5', required: 'yes', hint: 'group hint', 'bind::esri:fieldType': 'kept' });
  });
});

describe('a field removed in the builder stays removed', () => {
  const { q } = conv([
    { type: 'integer', name: 'a', label: 'A' },
    { type: 'integer', name: 'b', label: 'B', relevant: '${a} > 1', calculation: '${a} * 2', constraint: '. > 0', constraint_message: 'Positive' },
    { type: 'text', name: 't', label: 'T', appearance: 'multiline' },
    { type: 'select_one yn', name: 's', label: 'S', appearance: 'minimal' },
  ]);
  it('relevant, calculation and constraint', () => {
    const e = clone(q);
    const b = find(e.item, 'b');
    delete b.enableWhen; delete b.enableBehavior; drop(b, 'calculatedExpression'); drop(b, 'questionnaire-constraint');
    expect(survey(e).find((r) => r.name === 'b')).toMatchObject({ relevant: '', calculation: '', constraint: '' });
  });
  it('multiline and minimal follow the current type and control', () => {
    const e = clone(q);
    find(e.item, 't').type = 'string';
    drop(find(e.item, 's'), 'questionnaire-itemControl');
    const rows = survey(e);
    expect(rows.find((r) => r.name === 't').appearance).toBe('');
    expect(rows.find((r) => r.name === 's').appearance).toBe('');
  });
  it('the version', () => {
    const w = parseXlsform(writeWorkbook([{ name: 'survey', rows: [['type', 'name', 'label'], ['text', 'x', 'X']] }, { name: 'settings', rows: [['form_title', 'version'], ['T', '3']] }]));
    const e = toFHIR(w);
    delete e.version;
    const rows = toSheets(e).settings;
    expect(rows[0]).not.toContain('version');
  });
  it('but what never had a FHIR form is still written back', () => {
    const { q: u } = conv([{ type: 'integer', name: 'a', label: 'A' }, { type: 'integer', name: 'b', label: 'B', relevant: 'string-length(${a}) > 1', calculation: 'decimal-date-time(${a})', required: "${a} = '1'" }]);
    expect(survey(u).find((r) => r.name === 'b')).toMatchObject({ relevant: 'string-length(${a}) > 1', calculation: 'decimal-date-time(${a})', required: "${a} = '1'" });
  });
});

describe('expressions', () => {
  const types = { m: { type: 'choice', repeats: true }, s: { type: 'choice' }, d: { type: 'date' }, n: { type: 'integer' } };
  const ctx = { typeOf: (x) => types[x], self: 'n' };
  it('selected() evaluates over several answers', () => {
    const fp = toFhirPath(parseExpr("selected(${m}, 'a')"), ctx);
    const qr = { resourceType: 'QuestionnaireResponse', item: [{ linkId: 'm', answer: [{ valueCoding: { code: 'a' } }, { valueCoding: { code: 'b' } }] }] };
    expect(fhirpath.evaluate(qr, fp, { resource: qr })).toEqual([true]);
    const only = { resourceType: 'QuestionnaireResponse', item: [{ linkId: 'm', answer: [{ valueCoding: { code: 'cough' } }] }] };
    expect(fhirpath.evaluate(only, toFhirPath(parseExpr("selected(${m}, 'o')"), ctx), { resource: only })).toEqual([false]);
  });
  it('date() takes a date literal or a date plus whole days', () => {
    expect(toFhirPath(parseExpr('. > date(${d})'), ctx)).toBeNull();
    expect(toFhirPath(parseExpr('date(${n} + 1) > ${d}'), ctx)).toBeNull();
    expect(toFhirPath(parseExpr('date(now() + 1) > ${d}'), ctx)).toContain('((now() + 1 days)).toDate()'); // date() cuts the time off
    expect(toFhirPath(parseExpr('date(today() + 1.5) > ${d}'), ctx)).toBeNull();
    expect(toFhirPath(parseExpr("date(today() + 1) > ${d}"), ctx)).toContain('today() + 1 days');
    expect(toFhirPath(parseExpr("${d} > date('2020-01-02')"), ctx)).toContain('@2020-01-02');
  });
  it("= on a select_multiple is not 'among the answers'", () => {
    expect(toEnableWhen(parseExpr("${m} = 'a'"), ctx)).toBeNull();
    expect(toEnableWhen(parseExpr("selected(${m}, 'a')"), ctx)).not.toBeNull();
    expect(toEnableWhen(parseExpr("${s} = 'a'"), ctx)).not.toBeNull();
  });
  it('a negative number is a literal', () => {
    expect(toEnableWhen(parseExpr('${n} > -1'), ctx).enableWhen[0]).toMatchObject({ operator: '>', answerInteger: -1 });
  });
});

describe('languages and column names', () => {
  const head = ['type', 'name', 'label::English (en)', 'label::French (fr)', 'bind::esri:fieldType'];
  it('the default language is matched whatever its case', () => {
    const { q } = conv([{ type: 'text', name: 'x', 'label::English (en)': 'Hello', 'label::French (fr)': 'Bonjour' }], undefined, [['form_title', 'default_language'], ['T', 'French (fr)']], head);
    expect(find(q.item, 'x').text).toBe('Bonjour');
    const x = JSON.parse(find(q.item, 'x').extension?.find((e) => e.url.endsWith('/extra'))?.valueString || '{}');
    expect(x['label::French (fr)']).toBeUndefined();
    expect(x['label::English (en)']).toBe('Hello');
  });
  it('extra column names keep their case', () => {
    const { q } = conv([{ type: 'text', name: 'x', 'label::English (en)': 'Hi', 'bind::esri:fieldType': 'text' }], undefined, undefined, head);
    expect(survey(q).find((r) => r.name === 'x')['bind::esri:fieldType']).toBe('text');
  });
  it('an edited label does not leave its old translation behind', () => {
    const { q } = conv([{ type: 'text', name: 'x', 'label::English (en)': 'Hello' }], undefined, undefined, head);
    find(q.item, 'x').text = 'Edited';
    const r = survey(q).find((s) => s.name === 'x');
    expect(r['label::English (en)']).toBe('Edited');
    expect(r.label).toBe('');
    expect(Object.values(r)).not.toContain('Hello');
  });
});

describe('the choices sheet', () => {
  const choices = [['list_name', 'name', 'label', 'label::French', 'region'], ['yn', 'y', 'Yes', 'Oui', 'north'], ['yn', 'n', 'No', 'Non', ''], ['spare', 'z', 'Z', '', '']];
  it('keeps extra columns and unused lists', () => {
    const { q } = conv([{ type: 'select_one yn', name: 'q', label: 'Q' }], choices);
    const rows = sheet(toSheets(q).choices);
    expect(rows.find((r) => r.name === 'y')).toMatchObject({ list_name: 'yn', 'label::French': 'Oui', region: 'north' });
    expect(rows.find((r) => r.list_name === 'spare')).toMatchObject({ name: 'z' });
  });
});

describe('what the exporter cannot write is said or kept sensible', () => {
  const base = (item) => ({ resourceType: 'Questionnaire', status: 'draft', item: [item] });
  it('children of a question follow it, with a warning', () => {
    const issues = [];
    const rows = survey(base({ linkId: 'a', type: 'string', text: 'A', item: [{ linkId: 'a1', type: 'string', text: 'A1' }] }), { issues });
    expect(rows.map((r) => r.name)).toEqual(['a', 'a1']);
    expect(issues.some((i) => i.nodeId === 'a1' && i.severity === 'warning')).toBe(true);
  });
  it('options without a usable value are skipped and said so; a list with none becomes text', () => {
    const issues = [];
    const q = base({ linkId: 'c', type: 'choice', text: 'C', answerOption: [{ valueCoding: { display: 'only display' } }, { valueDecimal: 1.5 }, { valueDate: '2020-01-01' }, { valueCoding: {} }] });
    const out = toSheets(q, { issues });
    expect(sheet(out.choices).map((r) => r.name)).toEqual(['only display', '1.5', '2020-01-01']);
    expect(issues.some((i) => /no value/.test(i.message))).toBe(true);
    const none = survey(base({ linkId: 'v', type: 'choice', text: 'V', answerValueSet: '#vs' }), { issues: [] });
    expect(none[0].type).toBe('text');
  });
  it("a yes/no question does not take over a user's yes_no list", () => {
    const q = { resourceType: 'Questionnaire', status: 'draft', item: [
      { linkId: 'a', type: 'choice', text: 'A', answerOption: [{ valueCoding: { code: 'y' } }, { valueCoding: { code: 'n' } }, { valueCoding: { code: 'dk' } }], extension: [{ url: 'http://fhir-qb.app/xlsform/list', valueString: 'yes_no' }] },
      { linkId: 'b', type: 'boolean', text: 'B' }] };
    const rows = survey(q);
    const out = sheet(toSheets(q).choices);
    expect(rows[0].type).toBe('select_one yes_no');
    expect(rows[1].type).not.toBe('select_one yes_no');
    expect(out.filter((r) => r.list_name === rows[1].type.split(' ')[1]).map((r) => r.name)).toEqual(['yes', 'no']);
  });
  it('min, max, maxLength and a pattern become a constraint', () => {
    const q = base({ linkId: 'n', type: 'integer', text: 'N', extension: [{ url: 'http://hl7.org/fhir/StructureDefinition/minValue', valueInteger: 1 }, { url: 'http://hl7.org/fhir/StructureDefinition/maxValue', valueInteger: 9 }] });
    expect(survey(q)[0].constraint).toBe('. >= 1 and . <= 9');
    const s = survey(base({ linkId: 's', type: 'string', text: 'S', maxLength: 5 }));
    expect(s[0].constraint).toBe('string-length(.) <= 5');
  });
  it('a malformed stored extra column list does not stop the export', () => {
    const q = base({ linkId: 'x', type: 'string', text: 'X', extension: [{ url: 'http://fhir-qb.app/xlsform/extra', valueString: '{oops' }] });
    expect(() => toSheets(q)).not.toThrow();
  });
  it('an invalid question name is reported', async () => {
    const v = new XLSFormCompatValidator();
    v.enabled = true;
    const issues = await v._run(base({ linkId: '1.1', type: 'string', text: 'X' }), [], {});
    expect(issues.some((i) => i.nodeId === '1.1' && /not a name XLSForm accepts/.test(i.message))).toBe(true);
  });
});

describe('import details', () => {
  it('a required cell that is a condition FHIR cannot say at all is kept and reported', () => {
    const { q, issues } = conv([{ type: 'text', name: 'x', label: 'X', required: 'decimal-date-time(${y}) > 2' }, { type: 'integer', name: 'y', label: 'Y' }]);
    expect(find(q.item, 'x').required).toBeUndefined();
    expect(issues.some((i) => i.nodeId === 'x' && i.severity === 'warning' && /required/.test(i.message))).toBe(true);
  });
  it('the message of a conditional required is the message of its rule', () => {
    const { q } = conv([{ type: 'integer', name: 'a', label: 'A' }, { type: 'text', name: 'p', label: 'P', required: '${a} > 1', required_message: 'Need it' }, { type: 'text', name: 'n', label: 'N', required: '${a} > 1' }], undefined, undefined, [...HEAD, 'required_message']);
    const human = (id) => find(q.item, id).extension.find((e) => e.url.endsWith('questionnaire-constraint')).extension.find((x) => x.url === 'human').valueString;
    expect(human('p')).toBe('Need it');
    expect(human('n')).toBe('This question is required.');
    const back = survey(q).find((r) => r.name === 'p');
    expect(back).toMatchObject({ required: '${a} > 1', required_message: 'Need it' });
  });
  it('a calculate with text in it is a string', () => {
    const { q } = conv([{ type: 'calculate', name: 'c', calculation: "concat('a', 'b')" }]);
    expect(find(q.item, 'c').type).toBe('string');
  });
});

describe('the .xlsx reader stays bounded and reads what Excel writes', () => {
  const wb = (sheet) => writeZip({
    '[Content_Types].xml': '<Types/>',
    'xl/workbook.xml': '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="survey" sheetId="1" r:id="rId1"/></sheets></workbook>',
    'xl/_rels/workbook.xml.rels': '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="x" Target="worksheets/sheet1.xml"/></Relationships>',
    'xl/worksheets/sheet1.xml': `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${sheet}</sheetData></worksheet>`,
  });
  it('a row or column far beyond the .xlsx limits is refused at once', () => { // a scan or allocation would not finish within its 5 s timeout
    expect(() => readWorkbook(wb('<row r="50000000"><c r="A50000000" t="inlineStr"><is><t>x</t></is></c></row>'))).toThrow(/too large/);
    expect(() => readWorkbook(wb('<row r="1"><c r="ZZZZZ1" t="inlineStr"><is><t>x</t></is></c></row>'))).toThrow(/too large/);
  }, 5000);
  it('exponent numbers, error cells and cells without a reference', () => {
    const [s] = readWorkbook(wb('<row r="1"><c r="A1"><v>1E-3</v></c><c r="B1" t="e"><v>#N/A</v></c><c t="inlineStr"><is><t>after</t></is></c></row>'));
    expect(s.rows[0]).toEqual(['0.001', '', 'after']);
  });
  it('the header may follow empty rows', () => {
    const [s] = readWorkbook(wb('<row r="3"><c r="A3" t="inlineStr"><is><t>type</t></is></c><c r="B3" t="inlineStr"><is><t>name</t></is></c></row><row r="4"><c r="A4" t="inlineStr"><is><t>text</t></is></c><c r="B4" t="inlineStr"><is><t>q</t></is></c></row>'));
    const { header, rows } = rowsToObjects(s.rows);
    expect(header).toEqual(['type', 'name']);
    expect(rows[0]).toMatchObject({ type: 'text', name: 'q' });
  });
  it('characters XML cannot hold are dropped when writing', () => {
    const back = readWorkbook(writeWorkbook([{ name: 'survey', rows: [['a\uFFFEb\uD800c']] }]));
    expect(back[0].rows[0][0]).toBe('abc');
  });
});

describe('second review round', () => {
  const rawBook = (surveyRows, choicesRows) => parseXlsform(writeWorkbook([
    { name: 'survey', rows: surveyRows }, { name: 'choices', rows: choicesRows || [['list_name', 'name', 'label']] }, { name: 'settings', rows: [['form_title'], ['T']] },
  ]));
  const toQ = (s, c) => { const issues = []; return { q: toFHIR(rawBook(s, c), { issues }), issues }; };

  it('the shipped sample comes back as the same questionnaire after an export and a second import', () => {
    const first = toFHIR(parseXlsform(readFileSync('sampledata/xlsform-health-intake.xlsx')));
    const again = toFHIR(parseXlsform(writeBytes(first)));
    expect(again.item).toEqual(first.item);
  });

  it('a range keeps start/end/step, follows edits and keeps other parameters', () => {
    const { q } = toQ([['type', 'name', 'label', 'parameters'], ['range', 'p', 'Pain', 'start=0 end=10 step=1 odd=x']]);
    expect(survey(q).find((r) => r.name === 'p').parameters).toBe('start=0 end=10 step=1 odd=x');
    const e = clone(q);
    find(e.item, 'p').extension.find((x) => x.url.endsWith('maxValue')).valueInteger = 7;
    expect(survey(e).find((r) => r.name === 'p').parameters).toBe('start=0 end=7 step=1 odd=x');
  });
  it('parameters of other types are kept', () => {
    const { q } = toQ([['type', 'name', 'label', 'parameters'], ['text', 'a', 'A', 'randomize=true']]);
    expect(survey(q).find((r) => r.name === 'a').parameters).toBe('randomize=true');
  });
  it('a slider on a decimal keeps its limits as a constraint', () => {
    const q = { resourceType: 'Questionnaire', status: 'draft', item: [{ linkId: 'd', type: 'decimal', text: 'D', extension: [
      { url: 'http://hl7.org/fhir/StructureDefinition/questionnaire-itemControl', valueCodeableConcept: { coding: [{ code: 'slider' }] } },
      { url: 'http://hl7.org/fhir/StructureDefinition/minValue', valueDecimal: 1.5 }] }] };
    expect(survey(q)[0].constraint).toBe('. >= 1.5');
  });

  it('an unused list keeps its name and rows when a new list wants it', () => {
    const { q } = toQ([['type', 'name', 'label'], ['text', 'a', 'A']], [['list_name', 'name', 'label'], ['yes_no', 'y', 'Y'], ['yes_no', 'x', 'X']]);
    q.item.push({ linkId: 'b', type: 'boolean', text: 'B' });
    const out = sheet(toSheets(q).choices);
    expect(out.filter((r) => r.list_name === 'yes_no').map((r) => r.name)).toEqual(['y', 'x']);
    expect(out.some((r) => r.name === 'yes' && r.list_name !== 'yes_no')).toBe(true);
  });
  it('labels of an unused list survive when the sheet only has label::en', () => {
    const { q } = toQ([['type', 'name', 'label'], ['text', 'a', 'A']], [['list_name', 'name', 'label::en', 'label::fr'], ['U', 'x', 'Ex', 'Ex'], ['U', 'y', 'Why', 'Pourquoi']]);
    const out = sheet(toSheets(q).choices);
    expect(out.find((r) => r.name === 'x')['label::en']).toBe('Ex');
    expect(out.find((r) => r.name === 'y')).toMatchObject({ 'label::en': 'Why', 'label::fr': 'Pourquoi' });
  });

  it('equal translations are kept', () => {
    const { q } = toQ([['type', 'name', 'label::English (en)', 'label::French (fr)'], ['text', 'a', 'Hotel', 'Hotel'], ['text', 'b', 'Hello', 'Bonjour']]);
    const rows = survey(q);
    expect(rows.find((r) => r.name === 'a')['label::French (fr)']).toBe('Hotel');
  });
  it('option extras follow the right option: same name twice, and a list shared by two questions', () => {
    const c = [['list_name', 'name', 'label', 'region'], ['c', 'a', 'A1', 'north'], ['c', 'a', 'A2', 'south'], ['c', 'b', 'B', 'east']];
    const { q } = toQ([['type', 'name', 'label'], ['select_one c', 's1', 'S1'], ['select_one c', 's2', 'S2']], c);
    const e = clone(q);
    find(e.item, 's1').answerOption.push({ valueCoding: { code: 'z', display: 'Z' } }); // s1 now has its own list; s2 keeps the imported one
    const out = sheet(toSheets(e).choices);
    const lists = [...new Set(out.map((r) => r.list_name))];
    expect(lists).toHaveLength(2);
    const regions = lists.map((l) => out.filter((r) => r.list_name === l).map((r) => r.region));
    // both lists keep the imported extras in order, also the second one (it was renamed)
    expect(regions.sort((x, y) => x.length - y.length)).toEqual([['north', 'south', 'east'], ['north', 'south', 'east', '']]);
  });

  it('minimal survives on select_multiple and or_other', () => {
    const { q } = toQ([['type', 'name', 'label', 'appearance'], ['select_multiple c', 'm', 'M', 'minimal'], ['select_one c or_other', 'o', 'O', 'minimal']], [['list_name', 'name', 'label'], ['c', 'a', 'A']]);
    const rows = survey(q);
    expect(rows.find((r) => r.name === 'm').appearance).toBe('minimal');
    expect(rows.find((r) => r.name === 'o').appearance).toBe('minimal');
  });
  it('no false "hidden" warning for hidden and calculate rows', () => {
    const { q } = toQ([['type', 'name', 'label', 'calculation'], ['hidden', 'h', 'H'], ['calculate', 'c', 'C', 'decimal-date-time(${h})']]);
    const issues = [];
    toSheets(q, { issues });
    expect(issues.filter((i) => /hidden question/.test(i.message))).toEqual([]);
  });
  it('an unconverted constraint is still written when a FHIRPath constraint was added', () => {
    const { q } = toQ([['type', 'name', 'label', 'constraint'], ['integer', 'n', 'N', 'weird(.)']]);
    const e = clone(q);
    find(e.item, 'n').extension.push({ url: 'http://hl7.org/fhir/StructureDefinition/questionnaire-constraint', extension: [{ url: 'expression', valueString: 'true' }] });
    expect(survey(e).find((r) => r.name === 'n').constraint).toBe('weird(.)');
  });
  it('an acknowledge is compared with OK', () => {
    const { q } = toQ([['type', 'name', 'label', 'relevant'], ['acknowledge', 'ack', 'OK?'], ['text', 't', 'T', "${ack} = 'OK'"]]);
    expect(find(q.item, 't').enableWhen[0]).toMatchObject({ question: 'ack', answerBoolean: true });
    expect(survey(q).find((r) => r.name === 't').relevant).toBe("${ack} = 'OK'");
  });
  it('only the first help text of a group is exported, and the others are said so', () => {
    const issues = [];
    const q = { resourceType: 'Questionnaire', status: 'draft', item: [{ linkId: 'g', type: 'group', text: 'G', item: [
      { linkId: 'h1', type: 'display', text: 'one', extension: [{ url: 'http://hl7.org/fhir/StructureDefinition/questionnaire-itemControl', valueCodeableConcept: { coding: [{ code: 'help' }] } }] },
      { linkId: 'h2', type: 'display', text: 'two', extension: [{ url: 'http://hl7.org/fhir/StructureDefinition/questionnaire-itemControl', valueCodeableConcept: { coding: [{ code: 'help' }] } }] }] }] };
    const rows = survey(q, { issues });
    expect(rows.map((r) => r.type)).toEqual(['begin group', 'end group']);
    expect(issues.some((i) => /first help text/.test(i.message))).toBe(true);
  });
  it('a repeated header keeps the first filled cell', () => {
    const { rows } = rowsToObjects([['type', 'name', 'label', 'label'], ['text', 'a', 'First', 'Second']]);
    expect(rows[0].label).toBe('First');
  });
  it('rows that are each one far cell cannot become millions of cells', () => {
    const rowsXml = Array.from({ length: 12000 }, (_, i) => `<row r="${i + 1}"><c r="XFD${i + 1}" t="inlineStr"><is><t>x</t></is></c></row>`).join('');
    const files = {
      '[Content_Types].xml': '<Types/>',
      'xl/workbook.xml': '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="survey" sheetId="1" r:id="rId1"/></sheets></workbook>',
      'xl/_rels/workbook.xml.rels': '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="x" Target="worksheets/sheet1.xml"/></Relationships>',
      'xl/worksheets/sheet1.xml': `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${rowsXml}</sheetData></worksheet>`,
    };
    expect(() => readWorkbook(writeZip(files))).toThrow(/too large/); // millions of cells would not finish within the 20 s timeout (0.8 s alone, 12 s seen on a loaded machine)
  }, 20000);
});

describe('third review round', () => {
  const rawBook = (surveyRows, choicesRows, settings = [['form_title'], ['T']]) => parseXlsform(writeWorkbook([
    { name: 'survey', rows: surveyRows }, { name: 'choices', rows: choicesRows || [['list_name', 'name', 'label']] }, { name: 'settings', rows: settings },
  ]));
  const toQ = (s, c, st) => { const issues = []; return { q: toFHIR(rawBook(s, c, st), { issues }), issues }; };
  const EN = [['form_title', 'default_language'], ['T', 'en']];

  it('a default-language column with other text than label is kept', () => {
    const { q } = toQ([['type', 'name', 'label', 'label::en', 'hint', 'hint::en'], ['text', 'a', 'Plain', 'English', 'plain hint', 'en hint']],
      [['list_name', 'name', 'label', 'label::en'], ['l', 'x', 'p1', 'e1']], EN);
    const r = survey(q).find((s) => s.name === 'a');
    expect(r).toMatchObject({ label: 'Plain', 'label::en': 'English', hint: 'plain hint', 'hint::en': 'en hint' });
    const q2 = toQ([['type', 'name', 'label'], ['select_one l', 's', 'S']], [['list_name', 'name', 'label', 'label::en'], ['l', 'x', 'p1', 'e1']], EN).q;
    expect(sheet(toSheets(q2).choices)[0]['label::en']).toBe('e1');
  });
  it('a default-language column that only repeats the label follows an edit', () => {
    const { q } = toQ([['type', 'name', 'label', 'label::en'], ['text', 'a', 'Same', 'Same']], undefined, EN);
    find(q.item, 'a').text = 'Edited';
    const r = survey(q).find((s) => s.name === 'a');
    expect(r.label).toBe('Edited');
    expect(r['label::en']).toBe('Edited');
  });
  it('text from a non-default translation goes back to that column, and an edit replaces it there', () => {
    const head = ['type', 'name', 'label::English (en)', 'label::Français (fr)'];
    const { q } = toQ([head, ['text', 'a', 'Hello', 'Bonjour'], ['text', 'b', '', 'Seulement']]);
    const rows = survey(q);
    expect(rows.find((s) => s.name === 'b')).toMatchObject({ label: '', 'label::Français (fr)': 'Seulement' });
    find(q.item, 'b').text = 'Changé';
    const edited = survey(q).find((s) => s.name === 'b');
    expect(edited['label::Français (fr)']).toBe('Changé');
    expect(edited.label).toBe('');
  });
  it('constraint_message is not invented from the expression', () => {
    const { q } = toQ([['type', 'name', 'label', 'constraint'], ['integer', 'n', 'N', '. > 3']]);
    expect(survey(q).find((s) => s.name === 'n').constraint_message ?? '').toBe('');
  });
  it('an edited constraint message wins over the stored one', () => {
    const { q } = toQ([['type', 'name', 'label', 'constraint', 'constraint_message'], ['integer', 'n', 'N', '. > 3', 'old']]);
    const c = find(q.item, 'n').extension.find((e) => e.url.endsWith('questionnaire-constraint'));
    c.extension.find((e) => e.url === 'human').valueString = 'new';
    expect(survey(q).find((s) => s.name === 'n').constraint_message).toBe('new');
  });

  it('a workbook with many big empty sheets only reads the three it needs', () => {
    const sheet1 = '<row r="1048576"><c r="A1048576" t="inlineStr"><is><t>x</t></is></c></row>';
    const mk = (n) => `<sheet name="s${n}" sheetId="${n + 3}" r:id="rId${n + 3}"/>`;
    const files = {
      '[Content_Types].xml': '<Types/>',
      'xl/workbook.xml': `<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="survey" sheetId="1" r:id="rId1"/>${Array.from({ length: 20 }, (_, i) => mk(i)).join('')}</sheets></workbook>`,
      'xl/_rels/workbook.xml.rels': `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="x" Target="worksheets/sheet1.xml"/>${Array.from({ length: 20 }, (_, i) => `<Relationship Id="rId${i + 4}" Type="x" Target="worksheets/big.xml"/>`).join('')}</Relationships>`,
      'xl/worksheets/sheet1.xml': '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>type</t></is></c><c r="B1" t="inlineStr"><is><t>name</t></is></c></row></sheetData></worksheet>',
      'xl/worksheets/big.xml': `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${sheet1}</sheetData></worksheet>`,
    };
    expect(parseXlsform(writeZip(files)).survey.rows).toEqual([]); // a full scan of every copy would not finish within the 5 s timeout
  }, 5000);
  it('a wide header with one far row is refused before it is built', () => {
    const wide = '<row r="1"><c r="A1" t="inlineStr"><is><t>type</t></is></c><c r="XFD1" t="inlineStr"><is><t>x</t></is></c></row><row r="80000"><c r="A80000" t="inlineStr"><is><t>text</t></is></c></row>';
    const files = {
      '[Content_Types].xml': '<Types/>',
      'xl/workbook.xml': '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="survey" sheetId="1" r:id="rId1"/></sheets></workbook>',
      'xl/_rels/workbook.xml.rels': '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="x" Target="worksheets/sheet1.xml"/></Relationships>',
      'xl/worksheets/sheet1.xml': `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${wide}</sheetData></worksheet>`,
    };
    expect(() => readWorkbook(writeZip(files))).toThrow(/too large/);
  });

  it('a false condition on an acknowledge is not written as OK', () => {
    const { q } = toQ([['type', 'name', 'label'], ['acknowledge', 'ak', 'OK?'], ['text', 't', 'T']]);
    find(q.item, 't').enableWhen = [{ question: 'ak', operator: '=', answerBoolean: false }];
    const issues = [];
    expect(survey(q, { issues }).find((s) => s.name === 't').relevant).toBe('');
    expect(issues.some((i) => i.nodeId === 't')).toBe(true);
  });

  it('range parameters: a decimal stays while unchanged, a removed limit goes, a removed slider is no longer a range', () => {
    const { q } = toQ([['type', 'name', 'label', 'parameters'], ['range', 'r', 'R', 'start=0.5 end=5.5 step=0.5 odd=a=b']]);
    expect(survey(q).find((s) => s.name === 'r').parameters).toBe('start=0.5 end=5.5 step=0.5 odd=a=b');
    const e = clone(q);
    const r = find(e.item, 'r');
    r.extension = r.extension.filter((x) => !x.url.endsWith('maxValue'));
    expect(survey(e).find((s) => s.name === 'r').parameters).toBe('start=0.5 step=0.5 odd=a=b');
    const f = clone(q);
    const rr = find(f.item, 'r');
    rr.extension = rr.extension.filter((x) => !x.url.endsWith('questionnaire-itemControl'));
    const row = survey(f).find((s) => s.name === 'r');
    expect(row.type).toBe('integer');
    expect(row.parameters).toBe('odd=a=b');
  });
  it('multiline on a type that is not text stays', () => {
    const { q } = toQ([['type', 'name', 'label', 'appearance'], ['barcode', 'b', 'B', 'multiline'], ['integer', 'i', 'I', 'multiline thousands-sep']]);
    const rows = survey(q);
    expect(rows.find((s) => s.name === 'b').appearance).toBe('multiline');
    expect(rows.find((s) => s.name === 'i').appearance).toBe('multiline thousands-sep');
  });
  it('a list called like an Object.prototype member imports', () => {
    expect(() => toQ([['type', 'name', 'label'], ['select_one constructor', 's', 'S']], [['list_name', 'name', 'label', 'x'], ['constructor', 'a', 'A', '1']])).not.toThrow();
    const { q } = toQ([['type', 'name', 'label'], ['select_one constructor', 's', 'S']], [['list_name', 'name', 'label', 'x'], ['constructor', 'a', 'A', '1']]);
    expect(sheet(toSheets(q).choices)[0].x).toBe('1');
  });
  it('a choices column called list does not rename an unused list', () => {
    const { q } = toQ([['type', 'name', 'label'], ['text', 'a', 'A']], [['list_name', 'name', 'label', 'list'], ['u', 'x', 'X', 'zz']]);
    expect(sheet(toSheets(q).choices)[0]).toMatchObject({ list_name: 'u', name: 'x', list: 'zz' });
  });
  it('a choice question that points at a contained ValueSet exports its codes', () => {
    const q = { resourceType: 'Questionnaire', status: 'draft', contained: [{ resourceType: 'ValueSet', id: 'vs', compose: { include: [{ concept: [{ code: 'x', display: 'Ex' }, { code: 'y' }] }] } }],
      item: [{ linkId: 'c', type: 'choice', text: 'C', answerValueSet: '#vs' }] };
    expect(survey(q)[0].type).toBe('select_one c_list');
    expect(sheet(toSheets(q).choices).map((r) => `${r.name}:${r.label}`)).toEqual(['x:Ex', 'y:y']);
  });
  it('a repeated survey column is reported on import', async () => {
    const { validateXlsform } = await import('../js/fhir/converters/xlsform/validate.js');
    const issues = validateXlsform(rawBook([['type', 'name', 'label', 'label'], ['text', 'a', 'First', 'Second']]));
    expect(issues.some((i) => /twice/.test(i.message))).toBe(true);
  });
});

describe('fourth review round', () => {
  const rawBook = (surveyRows, choicesRows, settings = [['form_title'], ['T']]) => parseXlsform(writeWorkbook([
    { name: 'survey', rows: surveyRows }, { name: 'choices', rows: choicesRows || [['list_name', 'name', 'label']] }, { name: 'settings', rows: settings },
  ]));
  const toQ = (s, c, st) => { const issues = []; return { q: toFHIR(rawBook(s, c, st), { issues }), issues }; };
  const twice = (s, c, st) => { const { q } = toQ(s, c, st); const one = toSheets(q); const q2 = toFHIR(parseXlsform(writeWorkbook([{ name: 'survey', rows: one.survey }, { name: 'choices', rows: one.choices }, { name: 'settings', rows: one.settings }]))); return { one, two: toSheets(q2), q }; };

  it('a text calculate keeps later calculations and constraints working on export', () => {
    const { q } = toQ([['type', 'name', 'label', 'calculation', 'constraint'], ['text', 'm', 'M'], ['calculate', 'c', '', 'if(${m} = "a", 1, 0)'], ['calculate', 'x', '', 'concat(${m}, "z")'], ['calculate', 'd', '', '${x}'], ['text', 'y', 'Y', '', "${x} != 'q'"]]);
    const rows = survey(q);
    expect(rows.find((r) => r.name === 'd').calculation).toBe('${x}');
    expect(rows.find((r) => r.name === 'y').constraint).toBe("${x} != 'q'");
  });
  it('the message of a conditionally required question survives and the second export equals the first', () => {
    const { one, two } = twice([['type', 'name', 'label', 'required', 'required_message', 'required_message::fr'], ['text', 'b', 'B'], ['text', 'x', 'X', "${b}='x'", 'Need it', 'Besoin']]);
    const r1 = sheet(one.survey).find((r) => r.name === 'x');
    expect(r1).toMatchObject({ required: "${b}='x'", required_message: 'Need it', 'required_message::fr': 'Besoin' });
    expect(two.survey).toEqual(one.survey);
  });
  it('a message without its condition is kept', () => {
    const { one, two } = twice([['type', 'name', 'label', 'constraint_message', 'constraint_message::fr', 'required_message'], ['text', 'a', 'A', 'M', 'MF', 'R']]);
    const r = sheet(one.survey)[0];
    expect(r).toMatchObject({ constraint_message: 'M', 'constraint_message::fr': 'MF', required_message: 'R' });
    expect(two.survey).toEqual(one.survey);
  });
  it('minimal on a select_multiple is plain text: nothing makes it a drop-down', () => {
    const { q } = toQ([['type', 'name', 'label', 'appearance'], ['select_multiple c', 's', 'S', 'minimal']], [['list_name', 'name', 'label'], ['c', 'a', 'A']]);
    expect(find(q.item, 's').extension?.some((e) => e.url.endsWith('questionnaire-itemControl')) ?? false).toBe(false);
    expect(survey(q).find((r) => r.name === 's').appearance).toBe('minimal');
  });
  it('a calculate without a label stays without one', () => {
    const { q } = toQ([['type', 'name', 'label', 'calculation'], ['integer', 'a', 'A'], ['calculate', 'c', '', '${a} * 2']]);
    expect(survey(q).find((r) => r.name === 'c').label).toBe('');
  });

  it('a form with only label::English keeps that header; new and edited text goes there', () => {
    const head = ['type', 'name', 'label::English (en)', 'hint::English (en)'];
    const { q } = toQ([head, ['text', 'a', 'Name', 'tip']], [['list_name', 'name', 'label::English (en)'], ['c', 'x', 'X']]);
    q.item.push({ linkId: 'n', type: 'string', text: 'New' });
    find(q.item, 'a').text = 'Edited';
    const rows = survey(q);
    expect(rows.find((r) => r.name === 'a')).toMatchObject({ 'label::English (en)': 'Edited', 'hint::English (en)': 'tip' });
    expect(rows.find((r) => r.name === 'n')['label::English (en)']).toBe('New');
    expect(toSheets(q).survey[0]).not.toContain('label'); // no empty plain column
    q.item.push({ linkId: 'k', type: 'choice', text: 'K', answerOption: [{ valueCoding: { code: 'p', display: 'P' } }] });
    const out = toSheets(q).choices;
    expect(out[0]).toContain('label::English (en)');
    expect(out[0]).not.toContain('label');
  });
  it('choices that only have a French label keep it in the French column', () => {
    const { q } = toQ([['type', 'name', 'label'], ['select_one c', 's', 'S']], [['list_name', 'name', 'label::Français (fr)'], ['c', 'n', 'Non']], EN2);
    const out = sheet(toSheets(q).choices);
    expect(out[0]['label::Français (fr)']).toBe('Non');
  });

  it('a constraint with severity warning is not exported as a hard one', () => {
    const { q } = toQ([['type', 'name', 'label', 'constraint'], ['integer', 'n', 'N', '. > 0']]);
    find(q.item, 'n').extension.find((e) => e.url.endsWith('questionnaire-constraint')).extension.find((e) => e.url === 'severity').valueCode = 'warning';
    const issues = [];
    expect(survey(q, { issues }).find((r) => r.name === 'n').constraint).toBe('');
    expect(issues.some((i) => i.nodeId === 'n')).toBe(true);
  });
  it('a read_only condition is applied as a show condition and reported', () => {
    const { q, issues } = toQ([['type', 'name', 'label', 'read_only'], ['text', 'a', 'A', "${b}='x'"], ['text', 'b', 'B']]);
    expect(issues.some((i) => i.nodeId === 'a' && /read_only/.test(i.message))).toBe(true);
    expect(survey(q).find((r) => r.name === 'a').read_only).toBe("${b}='x'");
  });
  it('a contained value set: nested codes, repeated codes and rules are handled', () => {
    const issues = [];
    const q = { resourceType: 'Questionnaire', status: 'draft', contained: [{ resourceType: 'ValueSet', id: 'vs', expansion: { contains: [{ code: 'a', contains: [{ code: 'a1' }, { code: 'a1' }] }, { code: 'b', abstract: true }, { code: 'c', inactive: true }, { code: 'd' }] } }],
      item: [{ linkId: 'c', type: 'choice', text: 'C', answerValueSet: '#vs' }] };
    expect(sheet(toSheets(q, { issues }).choices).map((r) => r.name)).toEqual(['a', 'a1', 'd']);
    expect(issues.some((i) => /twice/.test(i.message))).toBe(true);
  });
  it('an initial coding becomes the default of a choice', () => {
    const q = { resourceType: 'Questionnaire', status: 'draft', item: [{ linkId: 'c', type: 'choice', text: 'C', answerOption: [{ valueCoding: { code: 'x' } }, { valueCoding: { code: 'y' } }], initial: [{ valueCoding: { code: 'y' } }] }] };
    expect(survey(q)[0].default).toBe('y');
  });
  it('a renamed option says its extra columns are dropped', () => {
    const { q } = toQ([['type', 'name', 'label'], ['select_one c', 's', 'S']], [['list_name', 'name', 'label', 'province'], ['c', 'x', 'X', 'p1']]);
    find(q.item, 's').answerOption[0].valueCoding.code = 'x2';
    const issues = [];
    toSheets(q, { issues });
    expect(issues.some((i) => /"x"/.test(i.message) && i.severity === 'warning')).toBe(true);
  });
  it('stored JSON that is the text null does not stop the export', () => {
    const q = { resourceType: 'Questionnaire', status: 'draft', extension: [{ url: 'http://fhir-qb.app/xlsform/choices', valueString: 'null' }, { url: 'http://fhir-qb.app/xlsform/settings', valueString: 'null' }], item: [{ linkId: 'a', type: 'string', text: 'A' }] };
    expect(() => toSheets(q)).not.toThrow();
  });

  it('a styled empty row at the end of the sheet is not a huge sheet', () => {
    const files = {
      '[Content_Types].xml': '<Types/>',
      'xl/workbook.xml': '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="survey" sheetId="1" r:id="rId1"/></sheets></workbook>',
      'xl/_rels/workbook.xml.rels': '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="x" Target="worksheets/sheet1.xml"/></Relationships>',
      'xl/worksheets/sheet1.xml': '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>type</t></is></c><c r="T1" t="inlineStr"><is><t>name</t></is></c></row><row r="1048576" s="1" customFormat="1"/></sheetData></worksheet>',
    };
    expect(readWorkbook(writeZip(files))[0].rows).toHaveLength(1);
  });
  it('a column called constructor does not vanish', () => {
    const { rows } = rowsToObjects([['type', 'name', 'constructor'], ['text', 'a', 'v1']]);
    expect(rows[0].constructor).toBe('v1');
  });
  it('a repeated choices column and a choice without a list are reported', async () => {
    const { validateXlsform } = await import('../js/fhir/converters/xlsform/validate.js');
    const issues = validateXlsform(rawBook([['type', 'name', 'label'], ['text', 'a', 'A']], [['list_name', 'name', 'label', 'label'], ['', 'x', 'X', 'Y']]));
    expect(issues.some((i) => /choices sheet has the column/.test(i.message))).toBe(true);
    expect(issues.some((i) => /no list_name/.test(i.message))).toBe(true);
  });
});
const EN2 = [['form_title', 'default_language'], ['T', 'English (en)']];

describe('fifth review round', () => {
  const rawBook = (surveyRows, choicesRows, settings = [['form_title'], ['T']]) => parseXlsform(writeWorkbook([
    { name: 'survey', rows: surveyRows }, { name: 'choices', rows: choicesRows || [['list_name', 'name', 'label']] }, { name: 'settings', rows: settings },
  ]));
  const toQ = (s, c, st) => { const issues = []; return { q: toFHIR(rawBook(s, c, st), { issues }), issues }; };
  const roundTrip = (s, c, st) => {
    const { q } = toQ(s, c, st);
    const one = toSheets(q);
    const again = toFHIR(parseXlsform(writeWorkbook([{ name: 'survey', rows: one.survey }, { name: 'choices', rows: one.choices }, { name: 'settings', rows: one.settings }])));
    return { one, two: toSheets(again), q };
  };

  it('with the default language on the second column nothing is lost and the second export is the same', () => {
    const { one, two } = roundTrip(
      [['type', 'name', 'label::en', 'label::fr', 'hint::fr', 'hint::en'], ['select_one l', 'a', 'A', 'AA', 'hf', 'he'], ['text', 'b', '', 'B only', '', '']],
      [['list_name', 'name', 'label::en', 'label::fr'], ['l', 'x', 'X', 'Xf'], ['u', 'p', 'P', 'Pf']],
      [['form_title', 'default_language'], ['T', 'fr']]);
    const rows = sheet(one.survey);
    expect(rows.find((r) => r.name === 'a')).toMatchObject({ 'label::en': 'A', 'label::fr': 'AA', 'hint::fr': 'hf', 'hint::en': 'he' });
    expect(rows.find((r) => r.name === 'b')['label::fr']).toBe('B only');
    const ch = sheet(one.choices);
    expect(ch.find((r) => r.name === 'x')).toMatchObject({ 'label::en': 'X', 'label::fr': 'Xf' });
    expect(ch.find((r) => r.name === 'p')).toMatchObject({ 'label::en': 'P', 'label::fr': 'Pf' });
    expect(two).toEqual(one);
  });
  it('Kobo shape: only label::English (en), a used and an unused list, default language set', () => {
    const { one, two } = roundTrip([['type', 'name', 'label::English (en)'], ['select_one l', 'a', 'A']], [['list_name', 'name', 'label::English (en)'], ['l', 'x', 'X'], ['u', 'p', 'P']], [['form_title', 'default_language'], ['T', 'English (en)']]);
    expect(one.choices[0]).toEqual(['list_name', 'name', 'label::English (en)']);
    expect(two).toEqual(one);
  });

  it('a styled empty cell far to the right is not a wide sheet', () => {
    const rowsXml = Array.from({ length: 600 }, (_, i) => `<row r="${i + 1}"><c r="A${i + 1}" t="inlineStr"><is><t>x</t></is></c>${i === 1 ? '<c r="XFD2" s="1"/>' : ''}</row>`).join('');
    const files = {
      '[Content_Types].xml': '<Types/>',
      'xl/workbook.xml': '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="survey" sheetId="1" r:id="rId1"/></sheets></workbook>',
      'xl/_rels/workbook.xml.rels': '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="x" Target="worksheets/sheet1.xml"/></Relationships>',
      'xl/worksheets/sheet1.xml': `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${rowsXml}</sheetData></worksheet>`,
    };
    expect(readWorkbook(writeZip(files))[0].rows).toHaveLength(600);
  });
  it('several initial codings become the default of a multiple choice, an unknown one is said', () => {
    const q = { resourceType: 'Questionnaire', status: 'draft', item: [{ linkId: 'c', type: 'choice', repeats: true, text: 'C', answerOption: [{ valueCoding: { code: 'a' } }, { valueCoding: { code: 'b' } }], initial: [{ valueCoding: { code: 'a' } }, { valueCoding: { code: 'b' } }, { valueCoding: { code: 'zz' } }] }] };
    const issues = [];
    expect(survey(q, { issues })[0].default).toBe('a b');
    expect(issues.some((i) => /zz/.test(i.message))).toBe(true);
  });
  it('a value set rule that lists a whole code system is said', () => {
    const q = { resourceType: 'Questionnaire', status: 'draft', contained: [{ resourceType: 'ValueSet', id: 'vs', compose: { include: [{ system: 's', concept: [{ code: 'a' }] }, { system: 'http://snomed.info/sct' }] } }],
      item: [{ linkId: 'c', type: 'choice', text: 'C', answerValueSet: '#vs' }] };
    const issues = [];
    toSheets(q, { issues });
    expect(issues.some((i) => /rules/.test(i.message))).toBe(true);
  });
  it('columns a group or a note has no FHIR field for are kept', () => {
    const { one, two } = roundTrip([['type', 'name', 'label', 'required', 'required_message', 'read_only', 'choice_filter', 'parameters', 'constraint', 'constraint_message'],
      ['begin group', 'g', 'G', '', '', 'yes', 'x=1', 'p=1', '. > 1', 'bad'], ['end group'], ['note', 'n', 'N', 'yes', 'Must']]);
    const rows = sheet(one.survey);
    expect(rows.find((r) => r.name === 'g' && r.type === 'begin group')).toMatchObject({ read_only: 'yes', choice_filter: 'x=1', parameters: 'p=1', constraint: '. > 1', constraint_message: 'bad' });
    expect(rows.find((r) => r.name === 'n')).toMatchObject({ required: 'yes', required_message: 'Must' });
    expect(two.survey).toEqual(one.survey);
  });
  it('a row without a label stays without one; a label equal to the name stays', () => {
    const { q } = toQ([['type', 'name', 'label', 'calculation'], ['integer', 'a', '', '1 + 1'], ['calculate', 'bmi', 'bmi', '1 + 1'], ['begin group', 'g', ''], ['end group']]);
    const rows = survey(q);
    expect(rows.find((r) => r.name === 'a').label).toBe('');
    expect(rows.find((r) => r.name === 'bmi').label).toBe('bmi');
    expect(rows.find((r) => r.name === 'g' && r.type === 'begin group').label).toBe('');
  });
  it('a stored value of the wrong shape does not stop the export', () => {
    const q = { resourceType: 'Questionnaire', status: 'draft', extension: [{ url: 'http://fhir-qb.app/xlsform/choices', valueString: '{"unused":{"a":1}}' }],
      item: [{ linkId: 'a', type: 'string', text: 'A', extension: [{ url: 'http://fhir-qb.app/xlsform/unconverted', valueString: '{"a":1}' }, { url: 'http://fhir-qb.app/xlsform/extra', valueString: '["x","y"]' }] }] };
    expect(() => toSheets(q)).not.toThrow();
    expect(toSheets(q).survey[0]).not.toContain('0');
  });
});

describe('sixth review round', () => {
  const rawBook = (surveyRows, choicesRows, settings = [['form_title'], ['T']], extraSheets = []) => parseXlsform(writeWorkbook([
    { name: 'survey', rows: surveyRows }, { name: 'choices', rows: choicesRows || [['list_name', 'name', 'label']] }, { name: 'settings', rows: settings }, ...extraSheets,
  ]));
  const toQ = (s, c, st) => { const issues = []; return { q: toFHIR(rawBook(s, c, st), { issues }), issues }; };
  const roundTrip = (s, c, st) => {
    const { q } = toQ(s, c, st);
    const one = toSheets(q);
    const again = toFHIR(parseXlsform(writeWorkbook([{ name: 'survey', rows: one.survey }, { name: 'choices', rows: one.choices }, { name: 'settings', rows: one.settings }])));
    return { one, two: toSheets(again), q };
  };

  it('metadata and unsupported rows go back where they were', () => {
    const { one, two } = roundTrip([['type', 'name', 'label', 'parameters'], ['start', 'start_time'], ['end', 'end_time'], ['audit', 'audit', '', 'location-priority=balanced'],
      ['text', 'a', 'A'], ['begin group', 'g', 'G'], ['geopoint', 'loc', 'Where'], ['text', 'b', 'B'], ['end group'], ['rank r', 'rk', 'Rank']]);
    const rows = sheet(one.survey);
    expect(rows.map((r) => r.name)).toEqual(['start_time', 'end_time', 'audit', 'a', 'g', 'loc', 'b', 'g', 'rk']);
    expect(rows.find((r) => r.name === 'audit').parameters).toBe('location-priority=balanced');
    expect(two.survey).toEqual(one.survey);
  });
  it('a row after a question that was deleted goes to the end', () => {
    const { q } = toQ([['type', 'name', 'label'], ['text', 'a', 'A'], ['start', 'st']]);
    q.item = q.item.filter((i) => i.linkId !== 'a');
    expect(survey(q).map((r) => r.name)).toEqual(['st']);
  });
  it('translation columns keep their order, so the second import shows the same language', () => {
    const { one, two, q } = roundTrip([['type', 'name', 'label::en', 'label::fr', 'hint::en', 'hint::fr'], ['text', 'a', '', 'A-fr', '', 'h-fr'], ['text', 'b', 'B-en', 'B-fr', 'h-en', 'h-fr']],
      [['list_name', 'name', 'label::en', 'label::fr'], ['l', 'x', '', 'X-fr'], ['l', 'y', 'Y-en', 'Y-fr']]);
    expect(find(q.item, 'b').text).toBe('B-en');
    expect(one.survey[0].filter((c) => c.startsWith('label::'))).toEqual(['label::en', 'label::fr']);
    expect(two).toEqual(one);
  });
  it('a note keeps its hint and read_only through the builder', () => {
    const { q } = toQ([['type', 'name', 'label', 'hint', 'read_only'], ['note', 'n1', 'Read this', 'Extra explanation', 'yes']]);
    expect(find(q.item, 'n1').item).toBeUndefined();
    const r = survey(q).find((x) => x.name === 'n1');
    expect(r).toMatchObject({ hint: 'Extra explanation', read_only: 'yes' });
  });
  it('a calculate keeps read_only, and repeat_count on a question is kept', () => {
    const { q } = toQ([['type', 'name', 'label', 'calculation', 'read_only', 'repeat_count'], ['calculate', 'c', 'C', '1 + 1', 'yes', ''], ['text', 't', 'T', '', '', '3']]);
    const rows = survey(q);
    expect(rows.find((r) => r.name === 'c').read_only).toBe('yes');
    expect(rows.find((r) => r.name === 't').repeat_count).toBe('3');
  });
  it('a default-language column equal to the label stays filled', () => {
    const { one } = roundTrip([['type', 'name', 'label', 'label::fr'], ['text', 'a', 'Same', 'Same'], ['text', 'b', 'Eng', 'Fr']], undefined, [['form_title', 'default_language'], ['T', 'fr']]);
    const rows = sheet(one.survey);
    expect(rows.find((r) => r.name === 'a')).toMatchObject({ label: 'Same', 'label::fr': 'Same' });
    expect(rows.find((r) => r.name === 'b')).toMatchObject({ label: 'Eng', 'label::fr': 'Fr' });
  });
  it('hand-edited stored values cannot rename a question or change its type', () => {
    const q = { resourceType: 'Questionnaire', status: 'draft', extension: [{ url: 'http://fhir-qb.app/xlsform/choices', valueString: '{"unused":[{"list":"u","name":"x","label":"X","more":null}]}' }, { url: 'http://fhir-qb.app/xlsform/headers', valueString: '{"label":5}' }],
      item: [{ linkId: 'a', type: 'string', text: 'A', extension: [{ url: 'http://fhir-qb.app/xlsform/label_col', valueString: '{"col":"name","text":"A"}' }, { url: 'http://fhir-qb.app/xlsform/extra', valueString: '{"type":"integer"}' }] }] };
    expect(() => toSheets(q)).not.toThrow();
    expect(sheet(toSheets(q).survey)[0]).toMatchObject({ type: 'text', name: 'a' });
  });

  it('other sheets, a second settings row and headerless cells are reported', async () => {
    const { validateXlsform } = await import('../js/fhir/converters/xlsform/validate.js');
    const parsed = rawBook([['type', 'name', 'label', ''], ['text', 'a', 'A', 'NOTE']], undefined, [['form_title'], ['T'], ['T2']], [{ name: 'external_choices', rows: [['list_name', 'name'], ['e', '1']] }]);
    const msgs = validateXlsform(parsed).map((i) => i.message).join('\n');
    expect(msgs).toMatch(/external_choices/);
    expect(msgs).toMatch(/more than one row/);
    expect(msgs).toMatch(/without a header/);
  });
  it('a value set exclude is applied; initial strings and integers match options', () => {
    const q = { resourceType: 'Questionnaire', status: 'draft', contained: [{ resourceType: 'ValueSet', id: 'vs', compose: { include: [{ concept: [{ code: 'a' }, { code: 'b' }, { code: 'c' }] }], exclude: [{ concept: [{ code: 'b' }] }] } }],
      item: [{ linkId: 'c', type: 'choice', text: 'C', answerValueSet: '#vs', initial: [{ valueString: 'c' }] }, { linkId: 'd', type: 'choice', text: 'D', answerOption: [{ valueString: 'x' }, { valueString: 'y' }], initial: [{ valueString: 'y' }] }] };
    const rows = survey(q);
    expect(sheet(toSheets(q).choices).filter((r) => r.list_name.startsWith('c_')).map((r) => r.name)).toEqual(['a', 'c']);
    expect(rows.find((r) => r.name === 'c').default).toBe('c');
    expect(rows.find((r) => r.name === 'd').default).toBe('y');
  });
  it('dropped constructs are said: repeating question, several initial values, other initial expressions', () => {
    const q = { resourceType: 'Questionnaire', status: 'draft', item: [{ linkId: 'a', type: 'string', repeats: true, text: 'A', initial: [{ valueString: 'x' }, { valueString: 'y' }] },
      { linkId: 'b', type: 'dateTime', text: 'B', extension: [{ url: 'http://hl7.org/fhir/uv/sdc/StructureDefinition/sdc-questionnaire-initialExpression', valueExpression: { language: 'text/fhirpath', expression: 'now()' } }] }] };
    const issues = [];
    toSheets(q, { issues });
    expect(issues.filter((i) => i.nodeId === 'a').map((i) => i.message)).toEqual([expect.stringMatching(/first initial value only/)]);
    expect(issues.some((i) => i.nodeId === 'b' && /initial expression/.test(i.message))).toBe(true);
  });
});

describe('seventh review round', () => {
  const rawBook = (surveyRows, choicesRows, settings = [['form_title'], ['T']]) => parseXlsform(writeWorkbook([
    { name: 'survey', rows: surveyRows }, { name: 'choices', rows: choicesRows || [['list_name', 'name', 'label']] }, { name: 'settings', rows: settings },
  ]));
  const toQ = (s, c, st) => { const issues = []; return { q: toFHIR(rawBook(s, c, st), { issues }), issues }; };

  it('many kept rows are placed in one pass', () => {
    const build = (n) => {
      const items = []; const skipped = [];
      for (let i = 0; i < n; i++) { items.push({ linkId: `q${i}`, type: 'string', text: 'Q' }); skipped.push({ after: `q${i}`, row: { type: 'start', name: `s${i}` } }); }
      return { resourceType: 'Questionnaire', status: 'draft', item: items, extension: [{ url: 'http://fhir-qb.app/xlsform/skipped_rows', valueString: JSON.stringify(skipped) }] };
    };
    const time = (q) => { const t = performance.now(); const out = toSheets(q).survey; return [performance.now() - t, out.length]; };
    const [small, large] = [build(1500), build(6000)];
    time(small); // warm-up
    const best = (q) => Math.min(...[0, 1, 2].map(() => time(q)[0]));
    expect(time(large)[1]).toBe(12001);
    // 4x the rows: about 4x the time when linear (up to 8x on a loaded machine), about 16x when each row is placed by a scan of the rest
    expect(best(large) / Math.max(best(small), 1)).toBeLessThan(12);
  });
  it('a kept row cannot take over the place of a question or group with its name', () => {
    const { q } = toQ([['type', 'name', 'label'], ['text', 'a', 'A'], ['start', 'g'], ['begin group', 'g', 'G'], ['deviceid', 'd'], ['text', 'q', 'Q'], ['end group']]);
    expect(survey(q).map((r) => `${r.type}:${r.name}`)).toEqual(['text:a', 'start:g', 'begin group:g', 'deviceid:d', 'text:q', 'end group:g']);
  });
  it('a question added with the name of a kept row is reported', () => {
    const { q } = toQ([['type', 'name', 'label'], ['start', 'start'], ['text', 'a', 'A']]);
    q.item.push({ linkId: 'start', type: 'string', text: 'S' });
    const issues = [];
    toSheets(q, { issues });
    expect(issues.some((i) => /both called "start"/.test(i.message))).toBe(true);
  });
  it('a kept row whose neighbour was deleted goes to the end, and says so', () => {
    const { q } = toQ([['type', 'name', 'label'], ['text', 'a', 'A'], ['start', 'st'], ['text', 'b', 'B']]);
    q.item = q.item.filter((i) => i.linkId !== 'a');
    const issues = [];
    expect(survey(q, { issues }).map((r) => r.name)).toEqual(['b', 'st']);
    expect(issues.some((i) => /no longer in the questionnaire/.test(i.message))).toBe(true);
  });
  it('a repeated option name is reported (and kept: cascading selects repeat names)', () => {
    const q = { resourceType: 'Questionnaire', status: 'draft', item: [{ linkId: 'c', type: 'choice', text: 'C', answerOption: [{ valueCoding: { system: 'a', code: '1', display: 'x' } }, { valueCoding: { system: 'b', code: '1', display: 'y' } }] }] };
    const issues = [];
    expect(sheet(toSheets(q, { issues }).choices).map((r) => r.label)).toEqual(['x', 'y']);
    expect(issues.some((i) => /used twice/.test(i.message))).toBe(true);
  });
  it('a space in a select_multiple option name is reported', () => {
    const q = { resourceType: 'Questionnaire', status: 'draft', item: [{ linkId: 'c', type: 'choice', repeats: true, text: 'C', answerOption: [{ valueCoding: { code: 'a b' } }] }] };
    const issues = [];
    toSheets(q, { issues });
    expect(issues.some((i) => /space/.test(i.message))).toBe(true);
  });
  it('the report names what the export cannot hold: minLength is written, the rest is said', async () => {
    const q = { resourceType: 'Questionnaire', status: 'draft', description: 'd', publisher: 'p', extension: [{ url: 'http://example.org/ext', valueString: 'x' }], contained: [{ resourceType: 'Library', id: 'l' }],
      item: [{ linkId: 'a', type: 'string', prefix: '1.', text: 'A', extension: [{ url: 'http://hl7.org/fhir/StructureDefinition/minLength', valueInteger: 3 }, { url: 'http://hl7.org/fhir/StructureDefinition/entryFormat', valueString: 'yyyy' }] }] };
    expect(survey(q)[0].constraint).toBe('string-length(.) >= 3');
    const v = new XLSFormCompatValidator();
    v.enabled = true;
    const msgs = (await v._run(q, [], {})).map((i) => i.message).join('\n');
    expect(msgs).not.toMatch(/entryFormat/); // written as the hint
    expect(msgs).toMatch(/item\.prefix/);
    expect(msgs).not.toMatch(/description|publisher/); // they travel as document properties
    expect(msgs).toMatch(/Library/);
    expect(msgs).toMatch(/Questionnaire extension "ext"/);
    expect(msgs).not.toMatch(/minLength/);
  });
  it('a hidden question with a calculation stays hidden', () => {
    const { q } = toQ([['type', 'name', 'label', 'calculation'], ['hidden', 'h', 'H', '1 + 2']]);
    expect(survey(q)[0].type).toBe('hidden');
  });
  it('translated messages go back to their column; an edit does not add a plain duplicate', () => {
    const { q } = toQ([['type', 'name', 'label', 'required_message::fr'], ['text', 'a', 'A', 'Obligatoire']]);
    find(q.item, 'a').required = true;
    const one = toSheets(q);
    expect(one.survey[0]).not.toContain('required_message');
    expect(sheet(one.survey)[0]['required_message::fr']).toBe('Obligatoire');
  });
  it('dates compare as dates', () => {
    const q = { resourceType: 'Questionnaire', status: 'draft', item: [
      { linkId: 'd', type: 'date', text: 'D', extension: [{ url: 'http://hl7.org/fhir/StructureDefinition/minValue', valueDate: '2020-01-01' }] },
      { linkId: 't', type: 'string', text: 'T', enableWhen: [{ question: 'd', operator: '>', answerDate: '2021-01-01' }] }] };
    const rows = survey(q);
    expect(rows.find((r) => r.name === 'd').constraint).toBe(". >= date('2020-01-01')");
    expect(rows.find((r) => r.name === 't').relevant).toBe("${d} > date('2021-01-01')");
  });
  it('a note that became a question does not keep the note\'s hint and required', () => {
    const { q } = toQ([['type', 'name', 'label', 'hint', 'required'], ['note', 'n', 'N', 'H', 'yes']]);
    find(q.item, 'n').type = 'string';
    const r = survey(q)[0];
    expect(r.hint).toBe('');
    expect(r.required).toBe('');
  });
});

describe('eighth review round', () => {
  const rawBook = (surveyRows, choicesRows, settings = [['form_title'], ['T']]) => parseXlsform(writeWorkbook([
    { name: 'survey', rows: surveyRows }, { name: 'choices', rows: choicesRows || [['list_name', 'name', 'label']] }, { name: 'settings', rows: settings },
  ]));
  const toQ = (s, c, st) => { const issues = []; return { q: toFHIR(rawBook(s, c, st), { issues }), issues }; };
  const roundTrip = (s, c, st) => {
    const { q } = toQ(s, c, st);
    const one = toSheets(q);
    const again = toFHIR(parseXlsform(writeWorkbook([{ name: 'survey', rows: one.survey }, { name: 'choices', rows: one.choices }, { name: 'settings', rows: one.settings }])));
    return { one, two: toSheets(again), q };
  };

  it('translated messages of a group, a repeat and a note are kept', () => {
    const { one, two } = roundTrip([['type', 'name', 'label', 'required', 'required_message::fr', 'constraint', 'constraint_message::fr'],
      ['begin group', 'g', 'G', 'yes', 'RF', '. > 1', 'CF'], ['text', 'a', 'A'], ['end group'], ['begin repeat', 'r', 'R', '', '', '. > 2', 'CF2'], ['end repeat'], ['note', 'n', 'N', 'yes', 'NF']]);
    const rows = sheet(one.survey);
    expect(rows.find((r) => r.name === 'g' && r.type === 'begin group')).toMatchObject({ 'required_message::fr': 'RF', 'constraint_message::fr': 'CF' });
    expect(rows.find((r) => r.name === 'r' && r.type === 'begin repeat')['constraint_message::fr']).toBe('CF2');
    expect(rows.find((r) => r.name === 'n')['required_message::fr']).toBe('NF');
    expect(two.survey).toEqual(one.survey);
  });
  it('columns named like Object.prototype members keep their own values, and __proto__ survives', () => {
    const head = ['type', 'name', 'label', 'constructor', 'toString', '__proto__'];
    const { one } = roundTrip([head, ['text', 'a', 'A', 'v', 'w', 'p'], ['text', 'b', 'B', '', '', '']], [['list_name', 'name', 'label', 'constructor'], ['l', 'x', 'X', 'c1'], ['l', 'y', 'Y', '']]);
    const rows = one.survey.slice(1);
    const at = (c) => one.survey[0].indexOf(c);
    expect(rows[0][at('constructor')]).toBe('v');
    expect(rows[1][at('constructor')]).toBe('');
    expect(rows[1][at('toString')]).toBe('');
    expect(rows[0][at('__proto__')]).toBe('p');
  });
  it('a cell longer than a spreadsheet cell is cut, and said', () => {
    const q = { resourceType: 'Questionnaire', status: 'draft', item: [{ linkId: 'a', type: 'string', text: 'x'.repeat(40000) }] };
    const issues = [];
    const out = toSheets(q, { issues });
    expect(out.survey[1][2]).toHaveLength(32767);
    expect(issues.some((i) => /32767/.test(i.message))).toBe(true);
  });
  it('a date is written as a date only for date questions', () => {
    const q = { resourceType: 'Questionnaire', status: 'draft', item: [{ linkId: 's', type: 'string', text: 'S' }, { linkId: 'd', type: 'date', text: 'D' },
      { linkId: 't1', type: 'string', text: 'T1', enableWhen: [{ question: 's', operator: '=', answerString: '2020-01-01' }] },
      { linkId: 't2', type: 'string', text: 'T2', enableWhen: [{ question: 'd', operator: '=', answerDate: '2020-01-01' }] }] };
    const rows = survey(q);
    expect(rows.find((r) => r.name === 't1').relevant).toBe("${s} = '2020-01-01'");
    expect(rows.find((r) => r.name === 't2').relevant).toBe("${d} = date('2020-01-01')");
  });
  it('a tiny decimal is written without an exponent', () => {
    const q = { resourceType: 'Questionnaire', status: 'draft', item: [{ linkId: 'n', type: 'decimal', text: 'N', extension: [{ url: 'http://hl7.org/fhir/StructureDefinition/minValue', valueDecimal: 1e-7 }] }] };
    expect(survey(q)[0].constraint).toBe('. >= 0.0000001');
  });
  it('a list name with @yes_no in it is not rewritten', () => {
    const q = { resourceType: 'Questionnaire', status: 'draft', item: [{ linkId: 'a@yes_no', type: 'choice', text: 'A', answerOption: [{ valueCoding: { code: 'x' } }] }] };
    expect(survey(q)[0].type).toBe('select_one a@yes_no_list');
  });
  it('the report names item controls and a today default the export drops, and SDC hidden counts as hidden', async () => {
    const q = { resourceType: 'Questionnaire', status: 'draft', item: [
      { linkId: 'c', type: 'choice', text: 'C', answerOption: [{ valueCoding: { code: 'x' } }], extension: [{ url: 'http://hl7.org/fhir/StructureDefinition/questionnaire-itemControl', valueCodeableConcept: { coding: [{ code: 'radio-button' }] } },
        { url: 'http://hl7.org/fhir/uv/sdc/StructureDefinition/sdc-questionnaire-initialExpression', valueExpression: { language: 'text/fhirpath', expression: 'today()' } }] },
      { linkId: 'h', type: 'string', text: 'H', extension: [{ url: 'http://hl7.org/fhir/uv/sdc/StructureDefinition/sdc-questionnaire-hidden', valueBoolean: true }] }] };
    const v = new XLSFormCompatValidator();
    v.enabled = true;
    const msgs = (await v._run(q, [], {})).map((i) => `${i.nodeId}: ${i.message}`).join('\n');
    expect(msgs).toMatch(/radio-button/);
    expect(msgs).toMatch(/c: .*initial expression/);
    expect(msgs).not.toMatch(/h: .*hidden question/); // it is written as a `hidden` row
  });
  it('a repeated selected default is written once; an item without a linkId and a repeated name are said', () => {
    const q = { resourceType: 'Questionnaire', status: 'draft', item: [
      { linkId: 'c', type: 'choice', repeats: true, text: 'C', answerOption: [{ valueCoding: { code: 'x' }, initialSelected: true }, { valueCoding: { code: 'y' } }, { valueCoding: { code: 'x', display: 'X2' }, initialSelected: true }] },
      { text: 'no id', type: 'string' }, { linkId: 'c', type: 'string', text: 'again' }] };
    const issues = [];
    const rows = survey(q, { issues });
    expect(rows.find((r) => r.type.startsWith('select_multiple')).default).toBe('x');
    expect(issues.some((i) => /without a linkId/.test(i.message))).toBe(true);
    expect(issues.some((i) => /more than one item/.test(i.message))).toBe(true);
  });
});

describe('ninth review round', () => {
  const rawBook = (surveyRows, choicesRows, settings = [['form_title'], ['T']]) => parseXlsform(writeWorkbook([
    { name: 'survey', rows: surveyRows }, { name: 'choices', rows: choicesRows || [['list_name', 'name', 'label']] }, { name: 'settings', rows: settings },
  ]));
  const toQ = (s, c, st) => { const issues = []; return { q: toFHIR(rawBook(s, c, st), { issues }), issues }; };

  it('a translated message of a group or note does not gain a plain duplicate', () => {
    const { q } = toQ([['type', 'name', 'label', 'required', 'required_message::fr', 'constraint', 'constraint_message::fr'], ['begin group', 'g', 'G', 'yes', 'RF', '', ''], ['text', 'a', 'A'], ['end group'], ['note', 'n', 'N', '', '', '. > 0', 'CF']]);
    const rows = sheet(toSheets(q).survey);
    const g = rows.find((r) => r.name === 'g' && r.type === 'begin group');
    expect(g.required_message).toBe('');
    expect(g['required_message::fr']).toBe('RF');
    const n = rows.find((r) => r.name === 'n');
    expect(n.constraint_message).toBe('');
    expect(n).toMatchObject({ constraint: '. > 0', 'constraint_message::fr': 'CF' });
  });
  it('what a group cannot hold is said', () => {
    const q = { resourceType: 'Questionnaire', status: 'draft', item: [{ linkId: 'g', type: 'group', text: 'G', readOnly: true, extension: [
      { url: 'http://hl7.org/fhir/StructureDefinition/questionnaire-hidden', valueBoolean: true },
      { url: 'http://hl7.org/fhir/StructureDefinition/questionnaire-constraint', extension: [{ url: 'expression', valueString: 'true' }] },
      { url: 'http://hl7.org/fhir/uv/sdc/StructureDefinition/sdc-questionnaire-calculatedExpression', valueExpression: { language: 'text/fhirpath', expression: '1' } }], item: [{ linkId: 'c', type: 'string', text: 'C' }] }] };
    const issues = [];
    toSheets(q, { issues });
    const msgs = issues.filter((i) => i.nodeId === 'g').map((i) => i.message).join('\n');
    expect(msgs).toMatch(/constraint/);
    expect(msgs).toMatch(/calculation/);
    expect(msgs).toMatch(/hidden/);
  });
  it('item controls are reported where the export cannot use them', async () => {
    const control = (code) => ({ url: 'http://hl7.org/fhir/StructureDefinition/questionnaire-itemControl', valueCodeableConcept: { coding: [{ code }] } });
    const q = { resourceType: 'Questionnaire', status: 'draft', item: [
      { linkId: 'a', type: 'decimal', text: 'A', extension: [control('slider')] },
      { linkId: 'b', type: 'choice', repeats: true, text: 'B', answerOption: [{ valueCoding: { code: 'x' } }], extension: [control('drop-down')] },
      { linkId: 'c', type: 'integer', text: 'C', extension: [control('slider')] }] };
    const v = new XLSFormCompatValidator();
    v.enabled = true;
    const out = await v._run(q, [], {});
    expect(out.filter((i) => i.nodeId === 'a')).toHaveLength(1);
    expect(out.filter((i) => i.nodeId === 'b')).toHaveLength(1);
    expect(out.filter((i) => i.nodeId === 'c')).toHaveLength(0);
  });
  it('a choice row without a list is written back; the settings columns keep their order', () => {
    const { q } = toQ([['type', 'name', 'label'], ['text', 'a', 'A']], [['list_name', 'name', 'label'], ['', 'orphan', 'O']], [['form_title', 'version'], ['T', '3']]);
    const out = toSheets(q);
    expect(sheet(out.choices).some((r) => r.name === 'orphan' && r.list_name === '')).toBe(true);
    expect(out.settings[0].slice(0, 2)).toEqual(['form_title', 'version']);
  });
});

describe('tenth review round', () => {
  const rawBook = (surveyRows, choicesRows, settings = [['form_title'], ['T']]) => parseXlsform(writeWorkbook([
    { name: 'survey', rows: surveyRows }, { name: 'choices', rows: choicesRows || [['list_name', 'name', 'label']] }, { name: 'settings', rows: settings },
  ]));
  const toQ = (s, c, st) => { const issues = []; return { q: toFHIR(rawBook(s, c, st), { issues }), issues }; };

  it('a question turned into a group says that its kept constraint, calculation and default are not written', () => {
    const { q } = toQ([['type', 'name', 'label', 'constraint', 'calculation', 'default'], ['text', 'q', 'Q', 'foo(.) and bar', 'baz(1)', 'def']]);
    q.item[0].type = 'group'; q.item[0].item = [];
    const issues = [];
    toSheets(q, { issues });
    const msgs = issues.filter((i) => i.nodeId === 'q').map((i) => i.message).join('\n');
    expect(msgs).toMatch(/constraint text/);
    expect(msgs).toMatch(/calculation text/);
    expect(msgs).toMatch(/initial value/);
  });
  it('a note turned into a question says which note columns are dropped', () => {
    const { q } = toQ([['type', 'name', 'label', 'hint', 'required', 'required_message'], ['note', 'q', 'Q', 'H', 'yes', 'RM']]);
    q.item[0].type = 'string';
    const issues = [];
    toSheets(q, { issues });
    expect(issues.filter((i) => i.nodeId === 'q' && /belonged to a note/.test(i.message)).length).toBeGreaterThanOrEqual(2);
  });
  it('a repeated settings column and a nameless, listless choice are reported honestly', async () => {
    const { validateXlsform } = await import('../js/fhir/converters/xlsform/validate.js');
    const issues = validateXlsform(rawBook([['type', 'name', 'label'], ['text', 'a', 'A']], [['list_name', 'name', 'label'], ['', '', 'Z']], [['form_title', 'form_title'], ['T1', 'T2']]));
    const msgs = issues.map((i) => i.message).join('\n');
    expect(msgs).toMatch(/settings sheet has the column "form_title" twice/);
    expect(msgs).toMatch(/neither a list_name nor a name and is ignored/);
  });
});
