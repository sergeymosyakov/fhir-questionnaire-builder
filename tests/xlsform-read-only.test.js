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

const ewes = (item) => item.extension.filter((e) => e.url === FHIR.enableWhenExpression);
const evalAt = (expr, answers) => { const qr = { resourceType: 'QuestionnaireResponse', item: Object.entries(answers).map(([linkId, v]) => ({ linkId, answer: [typeof v === 'number' ? { valueInteger: v } : { valueString: v }] })) }; return fhirpath.evaluate(qr, expr, { resource: qr, rootResource: qr })[0]; };

describe('the read-only copy', () => {
  const rows = [['integer', 'age', 'Age', '', ''], ['text', 'guardian', 'Guardian', '', '${age} < 18']];
  it('follows the question and is shown while the condition holds', () => {
    const { q } = conv(rows);
    expect(q.item.map((i) => i.linkId)).toEqual(['age', 'guardian', 'guardian__locked']);
    const copy = find(q.item, 'guardian__locked');
    expect(copy).toMatchObject({ type: 'string', text: 'Guardian', readOnly: true });
    const shown = ewe(copy);
    expect([evalAt(shown, { age: 10 }), evalAt(shown, { age: 30 }), evalAt(shown, {})]).toEqual([true, false, false]);
    expect(evalAt(ewe({ extension: [copy.extension.find((e) => e.url === FHIR.calculatedExpression)].map((e) => ({ url: FHIR.enableWhenExpression, valueExpression: e.valueExpression })) }), { guardian: 'Pat' })).toBe('Pat');
    const main = ewe(find(q.item, 'guardian'));
    expect([evalAt(main, { age: 10 }), evalAt(main, { age: 30 })]).toEqual([false, true]); // exactly one of the two is shown
  });
  it('is not a row of the sheet; the question gets its read_only back', () => {
    const { q } = conv(rows);
    const out = back(q);
    expect(Object.keys(out)).toEqual(['age', 'guardian']);
    expect(out.guardian.read_only).toBe('${age} < 18');
  });
  it('is a question of its own once the question no longer carries the condition', () => {
    const { q } = conv(rows);
    find(q.item, 'guardian').extension.find((e) => e.url === FHIR.enableWhenExpression).valueExpression.expression = 'true';
    expect(Object.keys(back(q))).toContain('guardian__locked');
  });
  it('shows only while the question\'s own show condition holds', () => {
    const { q } = conv([['integer', 'age', 'Age', '', ''], ['text', 'zip', 'Zip', '', ''], ['text', 'g', 'G', '${age} > 5', '${age} < 18'], ['text', 'h', 'H', 'string-length(${zip}) > 2', '${age} < 18']]);
    expect(find(q.item, 'g__locked').enableWhen).toEqual(find(q.item, 'g').enableWhen);
    expect(ewe(find(q.item, 'h__locked'))).toMatch(/length\(\)/);
    const out = back(q);
    expect(out.g).toMatchObject({ relevant: '${age} > 5', read_only: '${age} < 18' });
    expect(out.h).toMatchObject({ relevant: 'string-length(${zip}) > 2', read_only: '${age} < 18' });
    expect(Object.keys(out)).toEqual(['age', 'zip', 'g', 'h']);
  });
  it('is not made for a choice, which a calculation cannot copy: the question is hidden instead', () => {
    const { q, issues } = conv([['integer', 'age', 'Age', '', ''], ['select_one yn', 'c', 'C', '', '${age} < 18']]);
    expect(find(q.item, 'c__locked')).toBeUndefined();
    expect(ewes(find(q.item, 'c'))).toHaveLength(1);
    expect(issues.some((i) => i.nodeId === 'c' && /hidden while it holds/.test(i.message))).toBe(true);
  });
  it('is not made inside a repeat or for a hidden question: those are hidden instead', () => {
    const rep = conv([['begin repeat', 'rp', 'R', '', ''], ['integer', 'age', 'Age', '', ''], ['text', 'g', 'G', '', '${age} < 18'], ['end repeat', '', '', '', '']]).q;
    expect(find(find(rep.item, 'rp').item, 'g__locked')).toBeUndefined();
    expect(ewes(find(find(rep.item, 'rp').item, 'g'))).toHaveLength(1);
    const hid = conv([['integer', 'age', 'Age', '', ''], ['hidden', 'h', 'H', '', '${age} < 18']]).q;
    expect(find(hid.item, 'h__locked')).toBeUndefined();
  });
  it('a copy whose question was renamed or removed is exported as a question of its own, with a warning', () => {
    const { q } = conv(rows);
    q.item = q.item.filter((i) => i.linkId !== 'guardian');
    const issues = [];
    expect(Object.keys(back(q, issues))).toContain('guardian__locked');
    expect(issues.some((i) => i.nodeId === 'guardian__locked' && /read-only copy of "guardian"/.test(i.message))).toBe(true);
  });
  it('takes a name that is free', () => {
    const { q } = conv([['integer', 'age', 'Age', '', ''], ['text', 'g', 'G', '', '${age} < 18'], ['text', 'g__locked', 'Mine', '', '']]);
    expect(q.item.map((i) => i.linkId)).toEqual(['age', 'g', 'g__locked-2', 'g__locked']);
  });
});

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
  it('is reported, and written back as read_only without the copy', () => {
    const { q, issues } = conv(rows);
    expect(issues.some((i) => i.nodeId === 'guardian' && /read-only copy of its answer/.test(i.message))).toBe(true);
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
