// The number of entries of a repeating item can be a FHIRPath (cqf-expression on minOccurs / maxOccurs): kept through import/export, evaluated per entry.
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
const { occursOf, OCCURS_CAP } = await import('../js/eval.js');
const { buildQR } = await import('../js/fhir/qr-builder.js');
const { loadFhirpath } = await import('./helpers/fhirpath-node.js');
EventState._set(AppEvents.APP_CONTEXT_READY, { questDoc });
const fp = loadFhirpath();

const EXPR = "%resource.repeat(item).where(linkId='n').answer.first().valueInteger";
const cqf = (expression) => ({ extension: [{ url: FHIR.cqfExpression, valueExpression: { language: 'text/fhirpath', expression } }] });
const group = (extension, extra = {}) => ({ linkId: 'rp', type: 'group', text: 'Rows', repeats: true, required: true, extension, item: [{ linkId: 'x', type: 'string', text: 'X' }], ...extra });
const cycle = (items) => { importFHIR({ resourceType: 'Questionnaire', status: 'draft', title: 't', item: items }); return buildFHIRObject(); };
const occurs = (item, url) => item.extension.find((e) => e.url === url);

describe('import and export', () => {
  const items = [{ linkId: 'n', type: 'integer', text: 'N' }, group([{ url: FHIR.minOccurs, _valueInteger: cqf(EXPR) }, { url: FHIR.maxOccurs, valueInteger: 9, _valueInteger: cqf(EXPR) }])];
  it('keeps the expression on the value, and the number beside it', () => {
    const q = cycle(items);
    const g = q.item[1];
    expect(occurs(g, FHIR.minOccurs)._valueInteger.extension[0].valueExpression.expression).toBe(EXPR);
    expect(occurs(g, FHIR.minOccurs).valueInteger).toBeUndefined();
    expect(occurs(g, FHIR.maxOccurs)).toMatchObject({ valueInteger: 9, _valueInteger: { extension: [{ url: FHIR.cqfExpression }] } });
    expect(questDoc.tree[1]).toMatchObject({ _minOccursExpr: EXPR, _maxOccursExpr: EXPR, _maxOccurs: 9 });
  });
  it('a number alone stays a number, and an expression in another language is not read', () => {
    const q = cycle([group([{ url: FHIR.maxOccurs, valueInteger: 3 }])]);
    expect(occurs(q.item[0], FHIR.maxOccurs)).toEqual({ url: FHIR.maxOccurs, valueInteger: 3 });
    cycle([group([{ url: FHIR.maxOccurs, _valueInteger: { extension: [{ url: FHIR.cqfExpression, valueExpression: { language: 'text/cql', expression: 'x' } }] } }])]);
    expect(questDoc.tree[0]._maxOccursExpr).toBeUndefined();
  });
  it('minOccurs keeps its R4 rule: an expression is exported only on a required item', () => {
    const q = cycle([group([{ url: FHIR.minOccurs, _valueInteger: cqf(EXPR) }], { required: false })]);
    expect(q.item[0].extension?.find((e) => e.url === FHIR.minOccurs)).toBeUndefined();
  });
});

describe('occursOf', () => {
  const base = { resourceType: 'Questionnaire', item: [{ linkId: 'n', type: 'integer' }] };
  const ctxFor = (values) => ({ fp, qr: buildQR(base, values), envVars: {}, answerStore: {} });
  const node = { id: 'rp', _minOccursExpr: EXPR, _maxOccursExpr: EXPR, _minOccurs: 1, _maxOccurs: 7 };

  it('is the answer, for both limits', () => { expect(occursOf(node, ctxFor({ n: [3] }), [])).toEqual({ min: 3, max: 3 }); });
  it('is the written number while the expression gives nothing usable', () => {
    for (const values of [{}, { n: [-2] }]) expect(occursOf(node, ctxFor(values), [])).toEqual({ min: 1, max: 7 });
    expect(occursOf({ ...node, _maxOccursExpr: "'two'" }, ctxFor({ n: [3] }), []).max).toBe(7);
  });
  it('is capped, and a broken expression falls back', () => {
    expect(occursOf(node, ctxFor({ n: [5000] }), []).max).toBe(OCCURS_CAP);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect(occursOf({ ...node, _maxOccursExpr: 'not ( valid' }, ctxFor({ n: [3] }), []).max).toBe(7);
    warn.mockRestore();
  });
  it('is the plain numbers when there is no expression, and zero is allowed', () => {
    expect(occursOf({ id: 'g', _minOccurs: 2 }, ctxFor({}), [])).toEqual({ min: 2, max: undefined });
    expect(occursOf(node, ctxFor({ n: [0] }), []).max).toBe(0);
  });
});
