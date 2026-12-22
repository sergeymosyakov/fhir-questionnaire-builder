// @vitest-environment jsdom
// An XLSForm read_only condition becomes a show condition (FHIR cannot lock a question by a condition) and comes back.
import { describe, it, expect } from 'vitest';
import fhirpath from 'fhirpath';
import { writeWorkbook } from '../js/fhir/converters/xlsform/xlsx.js';
import { parseXlsform, toFHIR } from '../js/fhir/converters/xlsform/index.js';
import { toSheets } from '../js/fhir/converters/xlsform/from-fhir.js';
import { FHIR } from '../js/fhir/urls/fhir.js';

const HEAD = ['type', 'name', 'label', 'relevant', 'read_only', 'required'];
const conv = (rows) => { const issues = []; const q = toFHIR(parseXlsform(writeWorkbook([{ name: 'survey', rows: [HEAD, ...rows] }, { name: 'choices', rows: [['list_name', 'name', 'label']] }, { name: 'settings', rows: [['form_title'], ['T']] }])), { issues }); return { q, issues }; };
const find = (items, id) => items.find((i) => i.linkId === id);
const ewe = (item) => item.extension?.find((e) => e.url === FHIR.enableWhenExpression)?.valueExpression.expression;
const back = (q, issues = []) => { const rows = toSheets(q, { issues }).survey; return Object.fromEntries(rows.slice(1).map((r) => [r[rows[0].indexOf('name')], { read_only: '', relevant: '', ...Object.fromEntries(rows[0].map((h, i) => [h, r[i]])) }])); };

describe('conditional read_only', () => {
  const rows = [['integer', 'age', 'Age', '', ''], ['text', 'guardian', 'Guardian', '', '${age} < 18']];
  it('hides the question while the condition holds, shows it when false or empty', () => {
    const { q } = conv(rows);
    const g = find(q.item, 'guardian');
    expect(g.readOnly).toBeUndefined();
    const f = ewe(g);
    expect(f).toBeTruthy();
    const at = (age) => { const qr = { resourceType: 'QuestionnaireResponse', item: age === undefined ? [] : [{ linkId: 'age', answer: [{ valueInteger: age }] }] }; return fhirpath.evaluate(qr, f, { resource: qr, rootResource: qr })[0]; };
    expect(at(10)).toBe(false);
    expect(at(30)).toBe(true);
    expect(at(undefined)).toBe(true);
  });
  it('is reported and written back as read_only', () => {
    const { q, issues } = conv(rows);
    expect(issues.some((i) => i.nodeId === 'guardian' && /hidden while it holds/.test(i.message))).toBe(true);
    const out = back(q);
    expect(out.guardian.read_only).toBe('${age} < 18');
    expect(out.guardian.relevant).toBe('');
  });
  it('joins an existing relevant that is a FHIRPath condition, and both come back', () => {
    const { q } = conv([['integer', 'age', 'Age', '', ''], ['text', 'zip', 'Zip', '', ''], ['text', 'g', 'G', "string-length(${zip}) > 2 or ${age} > 5", '${age} < 18']]);
    const g = find(q.item, 'g');
    expect(g.extension.filter((e) => e.url === FHIR.enableWhenExpression)).toHaveLength(1);
    const out = back(q);
    expect(out.g.read_only).toBe('${age} < 18');
    expect(out.g.relevant).toBe('string-length(${zip}) > 2 or ${age} > 5');
  });
  it('keeps a structured relevant as enableWhen next to the lock', () => {
    const { q } = conv([['integer', 'age', 'Age', '', ''], ['text', 'g', 'G', '${age} > 5', '${age} < 18']]);
    const g = find(q.item, 'g');
    expect(g.enableWhen).toHaveLength(1);
    expect(ewe(g)).toBeTruthy();
    const out = back(q);
    expect(out.g).toMatchObject({ relevant: '${age} > 5', read_only: '${age} < 18' });
  });
  it('a condition that is not true/false stays editable, kept and warned', () => {
    const { q, issues } = conv([['text', 'a', 'A', '', ''], ['text', 'b', 'B', '', 'concat(${a}, "x")']]);
    expect(ewe(find(q.item, 'b'))).toBeUndefined();
    expect(issues.some((i) => i.nodeId === 'b' && /could not be converted/.test(i.message))).toBe(true);
    expect(back(q).b.read_only).toBe('concat(${a}, "x")');
  });
  it('an edited show condition is not turned back into read_only, with a warning', () => {
    const { q } = conv(rows);
    find(q.item, 'guardian').extension.find((e) => e.url === FHIR.enableWhenExpression).valueExpression.expression = 'true';
    const issues = [];
    expect(back(q, issues).guardian.read_only).toBe('');
    expect(issues.some((i) => i.nodeId === 'guardian' && /read_only is not exported/.test(i.message))).toBe(true);
  });
  it('a builder-added enableWhen on a merged condition is kept with the original relevant', () => {
    const { q } = conv([['integer', 'age', 'Age', '', ''], ['text', 'zip', 'Zip', '', ''], ['text', 'g', 'G', 'string-length(${zip}) > 2 or ${age} > 5', '${age} < 18']]);
    find(q.item, 'g').enableWhen = [{ question: 'zip', operator: 'exists', answerBoolean: true }];
    const out = back(q);
    expect(out.g.relevant).toContain('string-length(${zip}) > 2 or ${age} > 5');
    expect(out.g.relevant).toContain('${zip}');
    expect(out.g.read_only).toBe('${age} < 18');
  });
  it('warns for a lock on a required question and a lock that reads the question itself', () => {
    const { issues } = conv([['integer', 'age', 'Age', '', ''], ['text', 'a', 'A', '', '${age} < 18'], ['text', 'b', 'B', '', "${b} != ''"]]);
    expect(issues.some((i) => i.nodeId === 'b' && /reads the question itself/.test(i.message))).toBe(true);
    const req = conv([['integer', 'age', 'Age', '', '', ''], ['text', 'c', 'C', '', '${age} < 18', 'yes']]);
    expect(req.issues.some((i) => i.nodeId === 'c' && /also required/.test(i.message))).toBe(true);
  });
  it('a plain read_only yes is still readOnly', () => {
    const { q } = conv([['text', 'a', 'A', '', 'yes']]);
    expect(find(q.item, 'a').readOnly).toBe(true);
    expect(ewe(find(q.item, 'a'))).toBeUndefined();
  });
});
