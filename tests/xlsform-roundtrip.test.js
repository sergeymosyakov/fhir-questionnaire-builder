// @vitest-environment jsdom
import { describe, it, expect, vi } from 'vitest';

vi.mock('../js/ui/toast.js', () => ({ showError: vi.fn(), showWarn: vi.fn(), showInfo: vi.fn() }));

const { QuestDocument } = await import('../js/fhir/quest-document.js');
const { AnswerStore } = await import('../js/answer-store.js');
const { AppEvents, EventState } = await import('../js/events.js');
const { importFHIR } = await import('../js/fhir/import.js');
const { buildFHIRObject } = await import('../js/fhir/export.js');
await import('../js/nodes/index.js');
const { writeWorkbook, readWorkbook, rowsToObjects } = await import('../js/fhir/converters/xlsform/xlsx.js');
const { parseXlsform, toFHIR, fromFHIR, validateXlsform } = await import('../js/fhir/converters/xlsform/index.js');
const { toSheets } = await import('../js/fhir/converters/xlsform/from-fhir.js');
const { XLSFormCompatValidator } = await import('../js/fhir/validators/xlsform-compat.js');

const SURVEY = [
  ['type', 'name', 'label', 'hint', 'required', 'relevant', 'calculation', 'constraint', 'constraint_message', 'default', 'appearance', 'bind::x'],
  ['text', 'name', 'Name', 'Full name', 'yes'],
  ['integer', 'age', 'Age', '', '', '', '', '. >= 0 and . <= 120', 'Realistic age', '30', '', 'kept'],
  ['select_one yn', 'smoker', 'Smoker?'],
  ['select_multiple sym', 'sym', 'Symptoms', '', '', "${smoker} = 'y'"],
  ['decimal', 'bmi', 'BMI', '', '', '', '${age} * 2'],
  ['integer', 'odd', 'Odd', '', '', 'string-length(${name}) > 2'],
  ['begin repeat', 'meds', 'Medicines'], ['text', 'med', 'Medicine'], ['end repeat'],
];
const CHOICES = [['list_name', 'name', 'label'], ['yn', 'y', 'Yes'], ['yn', 'n', 'No'], ['sym', 'cough', 'Cough'], ['sym', 'fever', 'Fever']];
const bytes = () => writeWorkbook([{ name: 'survey', rows: SURVEY }, { name: 'choices', rows: CHOICES }, { name: 'settings', rows: [['form_title', 'form_id', 'version'], ['Intake', 'intake', '7']] }]);

const sheetRows = (rows) => rowsToObjects(rows).rows;

describe('XLSForm round trip', () => {
  const parsed = parseXlsform(bytes());
  const q = toFHIR(parsed, { issues: [] });

  it('the questionnaire loads in the builder', () => {
    const questDoc = new QuestDocument();
    EventState._set(AppEvents.APP_CONTEXT_READY, { questDoc, answerStore: new AnswerStore() });
    importFHIR(q, { questDoc });
    const ids = [];
    const walk = (nodes) => nodes.forEach((n) => { ids.push(n.id); walk(n.children || []); });
    walk(questDoc.tree);
    expect(ids).toEqual(expect.arrayContaining(['name', 'age', 'smoker', 'sym', 'bmi', 'meds', 'med']));
    const built = buildFHIRObject();
    expect(built.title).toBe('Intake');
    expect(built.item.find((i) => i.linkId === 'sym').enableWhen[0].question).toBe('smoker');
    // the builder carries our private extensions through, so a later XLSForm export still has the originals
    expect(built.item.find((i) => i.linkId === 'sym').extension.some((e) => e.url.endsWith('xlsform/relevant'))).toBe(true);
    expect(built.extension?.some((e) => e.url.endsWith('xlsform/settings'))).toBe(true);
    expect(sheetRows(toSheets(built).survey).find((r) => r.name === 'bmi').calculation).toBe('${age} * 2');
  });

  it('exports the same form back: types, lists, relevant, calculation, constraint, default, extras', () => {
    const { survey, choices, settings } = toSheets(q);
    const rows = sheetRows(survey);
    const by = (n) => rows.find((r) => r.name === n);
    expect(by('name')).toMatchObject({ type: 'text', required: 'yes', hint: 'Full name' });
    expect(by('age')).toMatchObject({ type: 'integer', constraint: '. >= 0 and . <= 120', constraint_message: 'Realistic age', default: '30', 'bind::x': 'kept' });
    expect(by('smoker').type).toBe('select_one yn');
    expect(by('sym')).toMatchObject({ type: 'select_multiple sym', relevant: "${smoker} = 'y'" });
    expect(by('bmi').calculation).toBe('${age} * 2');
    expect(by('odd').relevant).toBe('string-length(${name}) > 2');
    expect(rows.filter((r) => /^(begin|end) repeat$/.test(r.type)).map((r) => r.type)).toEqual(['begin repeat', 'end repeat']);
    expect(sheetRows(choices).map((r) => `${r.list_name}:${r.name}`)).toEqual(['yn:y', 'yn:n', 'sym:cough', 'sym:fever']);
    expect(sheetRows([settings[0], settings[1]])[0]).toMatchObject({ form_title: 'Intake', form_id: 'intake', version: '7' });
  });

  it('the written workbook is readable and converts to the same questionnaire again', () => {
    const again = toFHIR(parseXlsform(fromFHIR(q)), { issues: [] });
    const strip = (x) => JSON.parse(JSON.stringify(x));
    expect(strip(again.item.map((i) => i.linkId))).toEqual(q.item.map((i) => i.linkId));
    expect(strip(again.item.find((i) => i.linkId === 'sym').enableWhen)).toEqual(strip(q.item.find((i) => i.linkId === 'sym').enableWhen));
    expect(readWorkbook(fromFHIR(q)).map((s) => s.name)).toEqual(['survey', 'choices', 'settings']);
  });

  it('a changed enableWhen wins over the stored relevant; a changed calculation is not exported', () => {
    const edited = JSON.parse(JSON.stringify(q));
    edited.item.find((i) => i.linkId === 'sym').enableWhen = [{ question: 'smoker', operator: '=', answerCoding: { code: 'n' } }];
    edited.item.find((i) => i.linkId === 'bmi').extension.find((e) => e.url.endsWith('calculatedExpression')).valueExpression.expression = '1 + 1';
    const issues = [];
    const rows = sheetRows(toSheets(edited, { issues }).survey);
    expect(rows.find((r) => r.name === 'sym').relevant).toBe("${smoker} = 'n'");
    expect(rows.find((r) => r.name === 'bmi').calculation ?? '').toBe('');
    expect(issues.some((i) => i.nodeId === 'bmi' && i.severity === 'warning')).toBe(true);
  });

  it('a questionnaire that never came from XLSForm exports with sensible types and reports what it loses', async () => {
    const fresh = { resourceType: 'Questionnaire', status: 'draft', title: 'Fresh', item: [
      { linkId: 'a', text: 'A', type: 'boolean', required: true },
      { linkId: 'b', text: 'B', type: 'reference' },
      { linkId: 'c', text: 'C', type: 'string', enableWhen: [{ question: 'a', operator: '=', answerBoolean: true }] },
      { linkId: 'd', text: 'D', type: 'open-choice', answerOption: [{ valueCoding: { code: 'x', display: 'X' } }] },
    ] };
    const rows = sheetRows(toSheets(fresh).survey);
    expect(rows.map((r) => r.type)).toEqual(['select_one yes_no', 'text', 'text', 'select_one d_list or_other']);
    expect(rows[2].relevant).toBe("${a} = 'yes'");
    const v = new XLSFormCompatValidator();
    v.enabled = true;
    const issues = await v._run(fresh, [], {});
    expect(issues.some((i) => i.nodeId === 'b' && /reference/.test(i.message))).toBe(true);
  });

  it('validate accepts the sample workbook', () => {
    expect(validateXlsform(parsed).filter((i) => i.severity === 'error')).toEqual([]);
  });
});
