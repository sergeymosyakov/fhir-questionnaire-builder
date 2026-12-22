// @vitest-environment jsdom
// answerOptionsToggleExpression: an answer option is offered only while the expression of its toggle is true.
import { describe, it, expect, vi } from 'vitest';
import { loadFhirpath } from './helpers/fhirpath-node.js';

const questDoc = { tree: [], meta: {}, rawFhir: null, variables: [], contained: [], translations: {} };
vi.mock('../js/ui/toast.js', () => ({ showError: vi.fn(), showWarn: vi.fn(), showInfo: vi.fn() }));
vi.mock('../js/builder/index.js', () => ({ renderTree: vi.fn() }));
const { importFHIR } = await import('../js/fhir/import.js');
const { buildFHIRObject } = await import('../js/fhir/export.js');
const { AppEvents, EventState } = await import('../js/events.js');
const { _evalAnswerOpts, keepOffered } = await import('../js/nodes/choice-helpers.js');
const { FHIR } = await import('../js/fhir/urls/fhir.js');
EventState._set(AppEvents.APP_CONTEXT_READY, { questDoc });

const fp = loadFhirpath();
const REGION = "%resource.repeat(item).where(linkId='region').answer.first().valueCoding.code";
const toggle = (codes, expression) => ({ url: FHIR.answerOptionsToggleExpression, extension: [...codes.map((code) => ({ url: 'option', valueCoding: { code, display: code } })), { url: 'expression', valueExpression: { language: 'text/fhirpath', expression } }] });
const OPTIONS = ['n1', 'n2', 's1'].map((code) => ({ valueCoding: { code, display: code.toUpperCase() } }));
const FORM = { resourceType: 'Questionnaire', status: 'draft', item: [
  { linkId: 'region', type: 'choice', text: 'Region', answerOption: ['north', 'south'].map((code) => ({ valueCoding: { code } })) },
  { linkId: 'city', type: 'choice', text: 'City', answerOption: OPTIONS, extension: [toggle(['n1', 'n2'], `(${REGION} = 'north')`), toggle(['s1'], `(${REGION} = 'south')`)] },
] };
const city = () => { importFHIR(FORM); return questDoc.tree[1]; };
const qrWith = (code) => ({ resourceType: 'QuestionnaireResponse', item: code ? [{ linkId: 'region', answer: [{ valueCoding: { code } }] }] : [] });
const codes = (node, qr) => _evalAnswerOpts(node, { fp, qr, env: { resource: qr } }, qr).map((o) => o.code);

describe('the extension is read and written', () => {
  it('comes back unchanged after import and export', () => {
    city();
    const out = buildFHIRObject().item[1];
    expect(out.extension.filter((e) => e.url === FHIR.answerOptionsToggleExpression)).toEqual(FORM.item[1].extension);
  });
  it('is kept on a group too (nothing is lost), though a group offers no options', () => {
    const t = toggle(['a'], 'true');
    importFHIR({ resourceType: 'Questionnaire', status: 'draft', item: [{ linkId: 'g', type: 'group', text: 'G', extension: [t], item: [{ linkId: 'c', type: 'string', text: 'C' }] }] });
    expect(buildFHIRObject().item[0].extension).toContainEqual(t);
  });
  it('ignores a toggle that has no option or no expression', () => {
    importFHIR({ resourceType: 'Questionnaire', status: 'draft', item: [{ linkId: 'q', type: 'choice', text: 'Q', answerOption: OPTIONS, extension: [{ url: FHIR.answerOptionsToggleExpression, extension: [{ url: 'expression', valueExpression: { expression: 'true' } }] }, { url: FHIR.answerOptionsToggleExpression, extension: [{ url: 'option', valueCoding: { code: 'n1' } }] }] }] });
    expect(questDoc.tree[0]._optionToggles).toBeUndefined();
  });
});

describe('the options follow the toggles', () => {
  it('offers the options whose expression is true', () => {
    expect(codes(city(), qrWith('north'))).toEqual(['n1', 'n2']);
    expect(codes(city(), qrWith('south'))).toEqual(['s1']);
  });
  it('offers none while the answer the expressions read is missing', () => {
    expect(codes(city(), qrWith(null))).toEqual([]);
  });
  it('offers all the options when there is no toggle, no expression engine or no response', () => {
    const node = city();
    expect(codes({ ...node, _optionToggles: undefined }, qrWith('north'))).toEqual(['n1', 'n2', 's1']);
    expect(_evalAnswerOpts(node, { qr: qrWith('north') }, qrWith('north')).map((o) => o.code)).toEqual(['n1', 'n2', 's1']);
    expect(_evalAnswerOpts(node, { fp, env: {} }, undefined).map((o) => o.code)).toEqual(['n1', 'n2', 's1']);
  });
  it('does not hide an option because its expression fails', () => {
    const node = city();
    node._optionToggles = [{ options: [{ valueCoding: { code: 's1' } }], expression: { expression: '%nope.nothing(' } }];
    expect(codes(node, qrWith('north'))).toEqual(['n1', 'n2', 's1']);
  });
  it('reads an option that is a string or a number too', () => {
    importFHIR({ resourceType: 'Questionnaire', status: 'draft', item: [{ linkId: 'q', type: 'choice', text: 'Q', answerOption: [{ valueString: 'a' }, { valueInteger: 2 }], extension: [{ url: FHIR.answerOptionsToggleExpression, extension: [{ url: 'option', valueString: 'a' }, { url: 'option', valueInteger: 2 }, { url: 'expression', valueExpression: { expression: 'false' } }] }] }] });
    expect(codes(questDoc.tree[0], qrWith(null))).toEqual([]);
  });
});

describe('an answer that is no longer offered', () => {
  const opts = [{ code: 'n1' }, { code: 'n2' }];
  it('is dropped from a select or a radio', () => {
    expect(keepOffered({ itemType: 'select' }, 'n1', opts)).toBe('n1');
    expect(keepOffered({ itemType: 'select' }, 's1', opts)).toBeUndefined();
  });
  it('is taken out of a checklist, keeping what is still offered', () => {
    const node = { itemType: 'checklist' };
    expect(keepOffered(node, 'n1,s1', opts)).toBe('n1');
    expect(keepOffered(node, 's1', opts)).toBeUndefined();
    expect(keepOffered(node, 'n1,n2', opts)).toBe('n1,n2');
  });
  it('leaves an empty answer, and an answer that is not a plain code (open-choice), alone', () => {
    expect(keepOffered({ itemType: 'select' }, '', opts)).toBe('');
    expect(keepOffered({ itemType: 'select' }, undefined, opts)).toBeUndefined();
    expect(keepOffered({ itemType: 'open-choice' }, { text: 'free' }, opts)).toEqual({ text: 'free' });
    expect(keepOffered({ itemType: 'open-choice' }, 'my own town', opts)).toBe('my own town'); // typed text is no option
  });
  it.each([
    ['an external value set that may not be expanded yet', { _answerValueSet: 'http://example.org/vs' }],
    ['an answer expression', { _answerExpression: '%resource.item' }],
    ['a calculated value', { _calculatedExpr: '1' }],
    ['a read-only value', { _readOnly: true }],
  ])('is not dropped for %s', async (_n, extra) => {
    const { PreviewForm } = await import('../js/preview-form.js');
    const node = Object.assign(city(), extra);
    const store = { v: { city: 's1' }, get(id) { return this.v[id]; }, set(id, x) { this.v[id] = x; }, remove(id) { delete this.v[id]; } };
    const self = { _answerStore: store, _tree: [node], _lastCtx: { fp, qr: qrWith('north'), env: { resource: qrWith('north') } } };
    expect(PreviewForm.prototype._dropHiddenAnswers.call(self)).toBe(false);
    expect(store.v.city).toBe('s1');
  });
  it('is dropped by the form when the answer the options depend on changes', async () => {
    const { PreviewForm } = await import('../js/preview-form.js');
    const node = city();
    const store = { v: { city: 'n1' }, get(id) { return this.v[id]; }, set(id, x) { this.v[id] = x; }, remove(id) { delete this.v[id]; } };
    const self = { _answerStore: store, _tree: [node], _lastCtx: { fp, qr: qrWith('south'), env: { resource: qrWith('south') } } };
    expect(PreviewForm.prototype._dropHiddenAnswers.call(self)).toBe(true);
    expect(store.v.city).toBeUndefined();
    store.v.city = 's1';
    expect(PreviewForm.prototype._dropHiddenAnswers.call(self)).toBe(false); // still offered
    expect(store.v.city).toBe('s1');
  });
});

describe('option codes', () => {
  it('a zero, a coding that has only a display, and the code of a number are told as the option list tells them', () => {
    importFHIR({ resourceType: 'Questionnaire', status: 'draft', item: [{ linkId: 'q', type: 'choice', text: 'Q', answerOption: [{ valueInteger: 0 }, { valueCoding: { display: 'Only display' } }, { valueInteger: 7 }], extension: [{ url: FHIR.answerOptionsToggleExpression, extension: [{ url: 'option', valueInteger: 0 }, { url: 'option', valueCoding: { display: 'Only display' } }, { url: 'expression', valueExpression: { expression: 'false' } }] }] }] });
    expect(codes(questDoc.tree[0], qrWith(null))).toEqual(['7']);
  });
});
