// A read-only condition (cqf-expression on readOnly): kept through import/export, evaluated per entry, and used by the item renderer.
import { describe, it, expect, vi } from 'vitest';

globalThis.CustomEvent = class CustomEvent { constructor(type, init) { this.type = type; this.detail = init?.detail; } };
const _listeners = {};
globalThis.document = {
  dispatchEvent(e) { (_listeners[e.type] || []).forEach((fn) => fn(e)); },
  addEventListener(type, fn) { (_listeners[type] = _listeners[type] || []).push(fn); },
};
const questDoc = { tree: [], meta: {}, rawFhir: null, variables: [], contained: [], translations: {} };
vi.mock('../js/ui/toast.js', () => ({ showError: vi.fn(), showWarn: vi.fn(), showInfo: vi.fn() }));
vi.mock('../js/builder/index.js', () => ({ renderTree: vi.fn() }));

const { importFHIR } = await import('../js/fhir/import.js');
const { buildFHIRObject } = await import('../js/fhir/export.js');
const { FHIR } = await import('../js/fhir/urls/fhir.js');
const { AppEvents, EventState } = await import('../js/events.js');
const { evaluateNode } = await import('../js/eval.js');
const { entryQR } = await import('../js/fhir/calc.js');
const { buildQR } = await import('../js/fhir/qr-builder.js');
const { loadFhirpath } = await import('./helpers/fhirpath-node.js');
EventState._set(AppEvents.APP_CONTEXT_READY, { questDoc });
const fp = loadFhirpath();

const ans = (id) => `%resource.repeat(item).where(linkId='${id}').answer`;
const expr = `${ans('age')}.first().valueInteger < 18`;
const cqf = (expression) => ({ extension: [{ url: FHIR.cqfExpression, valueExpression: { language: 'text/fhirpath', expression } }] });
const cycle = (items) => { importFHIR({ resourceType: 'Questionnaire', status: 'draft', title: 't', item: items }); return buildFHIRObject(); };
const items = [{ linkId: 'age', type: 'integer', text: 'Age' }, { linkId: 'g', type: 'string', text: 'G', readOnly: false, _readOnly: cqf(expr) }];

describe('import and export', () => {
  it('keeps the condition on _readOnly and the static value beside it', () => {
    const q = cycle(items);
    expect(q.item[1].readOnly).toBe(false);
    expect(q.item[1]._readOnly.extension[0]).toMatchObject({ url: FHIR.cqfExpression, valueExpression: { language: 'text/fhirpath', expression: expr } });
    expect(questDoc.tree[1]._readOnlyExpr).toBe(expr);
  });
  it('a question that is read-only for good keeps both', () => {
    const q = cycle([{ linkId: 'age', type: 'integer', text: 'Age' }, { linkId: 'g', type: 'string', text: 'G', readOnly: true, _readOnly: cqf(expr) }]);
    expect(q.item[1].readOnly).toBe(true);
    expect(q.item[1]._readOnly.extension).toHaveLength(1);
  });
  it('a plain readOnly writes no _readOnly, and a display item writes neither (que-9)', () => {
    const q = cycle([{ linkId: 'p', type: 'string', text: 'P', readOnly: true }, { linkId: 'd', type: 'display', text: 'D', _readOnly: cqf(expr) }]);
    expect(q.item[0]._readOnly).toBeUndefined();
    expect(q.item[1].readOnly).toBeUndefined();
    expect(q.item[1]._readOnly).toBeUndefined();
  });
  it('a blank expression is no expression', () => {
    cycle([{ linkId: 'g', type: 'string', text: 'G', _readOnly: cqf('   ') }]);
    expect(questDoc.tree[0]._readOnlyExpr).toBeUndefined();
  });
  it('an expression in another language, or no expression, is not read', () => {
    cycle([{ linkId: 'g', type: 'string', text: 'G', _readOnly: { extension: [{ url: FHIR.cqfExpression, valueExpression: { language: 'text/cql', expression: 'x' } }] } }]);
    expect(questDoc.tree[0]._readOnlyExpr).toBeUndefined();
    cycle([{ linkId: 'g', type: 'string', text: 'G', _readOnly: { extension: [{ url: 'http://example.org/other', valueString: 'x' }] } }]);
    expect(questDoc.tree[0]._readOnlyExpr).toBeUndefined();
  });
});

describe('evaluation', () => {
  const base = { resourceType: 'Questionnaire', item: [{ linkId: 'rp', type: 'group', repeats: true, item: [{ linkId: 'age', type: 'integer' }] }] };
  const ctxFor = (values) => ({ fp, qr: buildQR(base, values), envVars: {}, answerStore: {}, qrFor: (path) => entryQR(base, values, undefined, path) });
  const node = { id: 'g', type: 'item', itemType: 'text', _readOnlyExpr: expr, children: [] };
  const flag = (ctx, path = []) => { const results = []; evaluateNode(node, ctx, results, false, path); return results[0].readOnly; };

  it('is true while the condition is true, false when it is not, and false while the answers are empty', () => {
    expect(flag(ctxFor({ age: [10] }))).toBe(true);
    expect(flag(ctxFor({ age: [30] }))).toBe(false);
    expect(flag(ctxFor({}))).toBe(false);
  });
  it('is not asked for a display item', () => {
    const results = [];
    evaluateNode({ ...node, itemType: 'display' }, ctxFor({ age: [10] }), results);
    expect(results[0].readOnly).toBe(false);
  });
  it('is not asked when the question is read-only for good, and a broken expression means editable', () => {
    const results = [];
    evaluateNode({ ...node, _readOnly: true }, ctxFor({ age: [10] }), results);
    expect(results[0].readOnly).toBe(false);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const results2 = [];
    evaluateNode({ ...node, _readOnlyExpr: 'this is not ( fhirpath' }, ctxFor({ age: [10] }), results2);
    expect(results2[0].readOnly).toBe(false);
    warn.mockRestore();
  });
});
