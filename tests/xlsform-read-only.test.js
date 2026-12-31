// @vitest-environment jsdom
// An XLSForm read_only condition is the read-only condition of the question (cqf-expression on readOnly), and comes back.
import { describe, it, expect } from 'vitest';
import fhirpath from 'fhirpath';
import { writeWorkbook } from '../js/fhir/converters/xlsform/xlsx.js';
import { parseXlsform, toFHIR } from '../js/fhir/converters/xlsform/index.js';
import { toSheets } from '../js/fhir/converters/xlsform/from-fhir.js';
import { FHIR } from '../js/fhir/urls/fhir.js';

const HEAD = ['type', 'name', 'label', 'relevant', 'read_only', 'required'];
const conv = (rows) => { const issues = []; const q = toFHIR(parseXlsform(writeWorkbook([{ name: 'survey', rows: [HEAD, ...rows] }, { name: 'choices', rows: [['list_name', 'name', 'label']] }, { name: 'settings', rows: [['form_title'], ['T']] }])), { issues }); return { q, issues }; };
const find = (items, id) => { for (const i of items) { if (i.linkId === id) return i; const f = i.item && find(i.item, id); if (f) return f; } };
const roExpr = (item) => item._readOnly?.extension?.find((e) => e.url === FHIR.cqfExpression)?.valueExpression.expression;
const back = (q, issues = []) => { const rows = toSheets(q, { issues, fhirpath }).survey; return Object.fromEntries(rows.slice(1).filter((r) => !/^end /.test(r[rows[0].indexOf('type')])).map((r) => [r[rows[0].indexOf('name')], { read_only: '', relevant: '', ...Object.fromEntries(rows[0].map((h, i) => [h, r[i]])) }])); };
const evalAt = (expr, answers) => { const qr = { resourceType: 'QuestionnaireResponse', item: Object.entries(answers).map(([linkId, v]) => ({ linkId, answer: [{ valueInteger: v }] })) }; return fhirpath.evaluate(qr, expr, { resource: qr, rootResource: qr })[0]; };
const rows = [['integer', 'age', 'Age', '', '', ''], ['text', 'guardian', 'Guardian', '', '${age} < 18', '']];

describe('conditional read_only', () => {
  it('is the read-only condition of the question: one question, no copy, still shown', () => {
    const { q, issues } = conv(rows);
    expect(q.item.map((i) => i.linkId)).toEqual(['age', 'guardian']);
    const g = find(q.item, 'guardian');
    expect(g.readOnly).toBe(false);
    expect(g.extension.some((e) => e.url === FHIR.enableWhenExpression)).toBe(false);
    expect(g.enableWhen).toBeUndefined();
    expect(issues.some((i) => i.nodeId === 'guardian' && /read-only while the condition holds/.test(i.message))).toBe(true);
  });
  it('is true while the condition holds, false when it does not, and not true while the answers are empty', () => {
    const f = roExpr(find(conv(rows).q.item, 'guardian'));
    expect([evalAt(f, { age: 10 }), evalAt(f, { age: 30 }), evalAt(f, {})]).toEqual([true, false, false]);
  });
  it('is written back as read_only, and the question keeps its own relevant and required', () => {
    const { q } = conv([['integer', 'age', 'Age', '', '', ''], ['text', 'g', 'G', '${age} > 5', '${age} < 18', 'yes']]);
    const g = find(q.item, 'g');
    expect(g.enableWhen).toHaveLength(1);
    expect(g.required).toBe(true);
    expect(back(q).g).toMatchObject({ relevant: '${age} > 5', read_only: '${age} < 18', required: 'yes' });
  });
  it('works for a question inside a repeat (the same path form as a show condition)', () => {
    const { q } = conv([['begin repeat', 'rp', 'R', '', '', ''], ['integer', 'age', 'Age', '', '', ''], ['text', 'g', 'G', '', '${age} < 18', ''], ['end repeat', '', '', '', '', '']]);
    expect(roExpr(find(q.item, 'g'))).toBeTruthy();
    expect(back(q).g.read_only).toBe('${age} < 18');
  });
  it('a condition that is not true/false stays editable, kept and warned', () => {
    const { q, issues } = conv([['text', 'a', 'A', '', '', ''], ['text', 'b', 'B', '', 'concat(${a}, "x")', '']]);
    expect(roExpr(find(q.item, 'b'))).toBeUndefined();
    expect(issues.some((i) => i.nodeId === 'b' && /could not be converted/.test(i.message))).toBe(true);
    expect(back(q).b.read_only).toBe('concat(${a}, "x")');
  });
  it('a condition changed in the builder is written as it is now, and one removed is gone with a warning', () => {
    const { q } = conv(rows);
    find(q.item, 'guardian')._readOnly.extension[0].valueExpression.expression = 'true';
    const issues = [];
    expect(back(q, issues).guardian.read_only).toBe('true()');
    expect(issues.some((i) => i.nodeId === 'guardian' && /read_only is not exported/.test(i.message))).toBe(false);
    delete find(q.item, 'guardian')._readOnly;
    expect(back(q, issues).guardian.read_only).toBe('');
    expect(issues.some((i) => i.nodeId === 'guardian' && /read_only is not exported/.test(i.message))).toBe(true);
  });
  it('a note cannot be read-only, a group is, a required question gets a warning', () => {
    const note = conv([['integer', 'age', 'Age', '', '', ''], ['note', 'n', 'N', '', '${age} < 18', '']]);
    expect(note.q.item[1].readOnly).toBeUndefined();
    expect(note.q.item[1]._readOnly).toBeUndefined();
    expect(note.issues.some((i) => i.nodeId === 'n' && /note cannot be read-only/.test(i.message))).toBe(true);
    const group = conv([['integer', 'age', 'Age', '', '', ''], ['begin group', 'gr', 'G', '', '${age} < 18', ''], ['text', 'x', 'X', '', '', ''], ['end group', '', '', '', '', '']]);
    expect(roExpr(find(group.q.item, 'gr'))).toMatch(/linkId='age'.*< 18\)+ ~ true$/);
    expect(back(group.q).gr.read_only).toBe('${age} < 18');
    const plain = conv([['begin group', 'gr', 'G', '', 'yes', ''], ['text', 'x', 'X', '', '', ''], ['end group', '', '', '', '', '']]);
    expect(find(plain.q.item, 'gr').readOnly).toBe(true);
    expect(back(plain.q)).toMatchObject({ gr: { read_only: 'yes' }, x: { read_only: '' } });
    const req = conv([['integer', 'age', 'Age', '', '', ''], ['text', 'r', 'R', '', '${age} < 18', 'yes']]);
    expect(req.issues.some((i) => i.nodeId === 'r' && /also required/.test(i.message))).toBe(true);
  });
  it('a plain read_only yes is still readOnly, and a condition made in the builder is exported', () => {
    const { q } = conv([['text', 'a', 'A', '', 'yes', '']]);
    expect(find(q.item, 'a').readOnly).toBe(true);
    expect(roExpr(find(q.item, 'a'))).toBeUndefined();
    const { q: other } = conv([['integer', 'n', 'N', '', '', ''], ['text', 't', 'T', '', '', '']]);
    find(other.item, 't')._readOnly = { extension: [{ url: FHIR.cqfExpression, valueExpression: { language: 'text/fhirpath', expression: 'true' } }] };
    expect(back(other).t.read_only).toBe('true()');
  });
});
