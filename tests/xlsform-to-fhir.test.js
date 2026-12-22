// @vitest-environment jsdom
import { describe, it, expect } from 'vitest';
import { writeWorkbook } from '../js/fhir/converters/xlsform/xlsx.js';
import { parseXlsform } from '../js/fhir/converters/xlsform/parse.js';
import { validateXlsform } from '../js/fhir/converters/xlsform/validate.js';
import { toFHIR } from '../js/fhir/converters/xlsform/to-fhir.js';

const SURVEY_HEAD = ['type', 'name', 'label', 'hint', 'required', 'relevant', 'calculation', 'constraint', 'constraint_message', 'default', 'appearance', 'parameters', 'bind::esri:fieldType'];
const book = (surveyRows, choicesRows = [], settingsRows) => parseXlsform(writeWorkbook([
  { name: 'survey', rows: [SURVEY_HEAD, ...surveyRows.map((r) => SURVEY_HEAD.map((_, i) => r[i] ?? ''))] },
  { name: 'choices', rows: [['list_name', 'name', 'label'], ...choicesRows] },
  ...(settingsRows ? [{ name: 'settings', rows: settingsRows }] : []),
]));
const conv = (...a) => { const issues = []; const q = toFHIR(book(...a), { issues }); return { q, issues }; };
const find = (items, id) => { for (const i of items) { if (i.linkId === id) return i; const f = find(i.item || [], id); if (f) return f; } };
const ext = (item, tail) => item.extension?.find((e) => e.url.endsWith(tail));

describe('XLSForm → FHIR: types and structure', () => {
  const { q } = conv([
    ['text', 'name', 'Name', 'Full name', 'yes'],
    ['text', 'bio', 'Bio', '', '', '', '', '', '', '', 'multiline'],
    ['integer', 'age', 'Age', '', 'true()'],
    ['decimal', 'w', 'Weight'],
    ['date', 'dob', 'Born'], ['time', 'at', 'At'], ['datetime', 'when', 'When'],
    ['select_one yn', 'ok', 'OK?', '', '', '', '', '', '', 'y', 'minimal'],
    ['select_multiple sym', 'sym', 'Symptoms'],
    ['select_one yn or_other', 'oo', 'Other'],
    ['note', 'n1', 'Read this'],
    ['acknowledge', 'ack', 'I agree'],
    ['image', 'pic', 'Photo'],
    ['range', 'sat', 'Satisfaction', '', '', '', '', '', '', '', '', 'start=1 end=5 step=1'],
    ['begin group', 'g1', 'Group'], ['text', 'inner', 'Inner'], ['end group'],
    ['begin repeat', 'rep', 'Rows'], ['integer', 'cnt', 'Count'], ['end repeat'],
    ['start', 'start_time'], ['geopoint', 'loc', 'Where'],
  ], [['yn', 'y', 'Yes'], ['yn', 'n', 'No'], ['sym', 'cough', 'Cough'], ['sym', 'fever', 'Fever']]);
  const t = (id) => find(q.item, id);

  it('maps scalar types, requiredness and appearance', () => {
    expect(t('name')).toMatchObject({ type: 'string', required: true, text: 'Name' });
    expect(t('bio').type).toBe('text');
    expect(t('age')).toMatchObject({ type: 'integer', required: true });
    expect(['w', 'dob', 'at', 'when'].map((id) => t(id).type)).toEqual(['decimal', 'date', 'time', 'dateTime']);
    expect(t('n1').type).toBe('display');
    expect(t('ack').type).toBe('boolean');
    expect(t('pic').type).toBe('attachment');
  });
  it('turns hints into help children', () => {
    const help = t('name').item[0];
    expect(help).toMatchObject({ type: 'display', text: 'Full name' });
    expect(help.extension[0].valueCodeableConcept.coding[0].code).toBe('help');
  });
  it('maps choices, select_multiple, or_other, minimal and defaults', () => {
    expect(t('ok').type).toBe('choice');
    expect(t('ok').answerOption.map((o) => o.valueCoding.code)).toEqual(['y', 'n']);
    expect(t('ok').answerOption[0].initialSelected).toBe(true);
    expect(ext(t('ok'), 'questionnaire-itemControl').valueCodeableConcept.coding[0].code).toBe('drop-down');
    expect(t('sym')).toMatchObject({ type: 'choice', repeats: true });
    expect(t('oo').type).toBe('open-choice');
  });
  it('maps range to a slider with its limits', () => {
    expect(t('sat').type).toBe('integer');
    expect(ext(t('sat'), 'questionnaire-itemControl').valueCodeableConcept.coding[0].code).toBe('slider');
    expect(ext(t('sat'), 'minValue').valueInteger).toBe(1);
    expect(ext(t('sat'), 'maxValue').valueInteger).toBe(5);
    expect(ext(t('sat'), 'sliderStepValue').valueInteger).toBe(1);
  });
  it('nests groups and repeats', () => {
    expect(t('g1').item.map((i) => i.linkId)).toEqual(['inner']);
    expect(t('rep')).toMatchObject({ type: 'group', repeats: true });
    expect(t('rep').item[0].linkId).toBe('cnt');
  });
  it('skips metadata and unsupported types and says so', () => {
    expect(t('start_time')).toBeUndefined();
    expect(t('loc')).toBeUndefined();
  });
  it('the validator names them', () => {
    const v = validateXlsform(book([['start', 'start_time'], ['geopoint', 'loc', 'Where']]));
    expect(v.find((i) => i.nodeId === 'start_time').severity).toBe('info');
    expect(v.find((i) => i.nodeId === 'loc').severity).toBe('warning');
  });
});

describe('XLSForm → FHIR: logic', () => {
  const rows = [
    ['integer', 'age', 'Age'],
    ['text', 'kid', 'Guardian', '', '', '${age} < 18'],
    ['text', 'odd', 'Odd', '', '', 'decimal-date-time(${age}) > 1'],
    ['decimal', 'bmi', 'BMI', '', '', '', '${age} * 2'],
    ['integer', 'pct', 'Percent', '', '', '', '', '. >= 0 and . <= 100', 'Between 0 and 100'],
    ['integer', 'bad', 'Bad', '', '', '', 'decimal-date-time(${age})'],
  ];
  const { q, issues } = conv(rows);
  const t = (id) => find(q.item, id);

  it('relevant becomes enableWhen and the original is kept', () => {
    expect(t('kid').enableWhen).toEqual([{ question: 'age', operator: '<', answerInteger: 18 }]);
    expect(ext(t('kid'), 'xlsform/relevant')?.valueString ?? ext(t('kid'), '/relevant').valueString).toBe('${age} < 18');
  });
  it('a relevant it cannot read keeps the question shown and warns', () => {
    expect(t('odd').enableWhen).toBeUndefined();
    expect(issues.some((i) => i.nodeId === 'odd' && /enableWhen/.test(i.message))).toBe(true);
  });
  it('calculation becomes a calculatedExpression; an unreadable one warns', () => {
    expect(ext(t('bmi'), 'calculatedExpression').valueExpression.expression).toContain("linkId='age'");
    expect(ext(t('bad'), 'calculatedExpression')).toBeUndefined();
    expect(issues.some((i) => i.nodeId === 'bad')).toBe(true);
  });
  it('constraint becomes a questionnaire-constraint that lets an empty answer pass', () => {
    const c = ext(t('pct'), 'questionnaire-constraint');
    const get = (u) => c.extension.find((e) => e.url === u);
    expect(get('expression').valueString).toMatch(/^%resource\.repeat\(item\)\.where\(linkId='pct'\)\.answer\.empty\(\) or /);
    expect(get('human').valueString).toBe('Between 0 and 100');
  });
});

describe('XLSForm → FHIR: settings, extras and checks', () => {
  it('reads title and version from settings and keeps unmapped columns', () => {
    const { q } = conv([['text', 'a', 'A', '', '', '', '', '', '', '', '', '', 'text']], [], [['form_title', 'form_id', 'version'], ['My form', 'f1', '2024']]);
    expect(q.title).toBe('My form');
    expect(q.version).toBe('2024');
    expect(JSON.parse(q.extension[0].valueString).form_id).toBe('f1');
    expect(JSON.parse(ext(q.item[0], '/extra').valueString)).toEqual({ 'bind::esri:fieldType': 'text' });
  });
  it('validate reports a missing list, duplicate names and unclosed groups', () => {
    const msgs = validateXlsform(book([['select_one nope', 'a', 'A'], ['text', 'a', 'B'], ['begin group', 'g', 'G']])).map((i) => i.message).join('\n');
    expect(msgs).toMatch(/List "nope"/);
    expect(msgs).toMatch(/used twice/);
    expect(msgs).toMatch(/never closed/);
  });
  it('a workbook without a survey sheet is refused', () => {
    expect(() => parseXlsform(writeWorkbook([{ name: 'other', rows: [['a']] }]))).toThrow(/survey/);
  });
});
