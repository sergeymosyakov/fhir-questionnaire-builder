// @vitest-environment jsdom
// Applying a modal must not lose or corrupt what it does not show.
import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../js/ui/toast.js', () => ({ showError: vi.fn(), showWarn: vi.fn(), showInfo: vi.fn() }));

const { QuestDocument } = await import('../js/fhir/quest-document.js');
const { AnswerStore } = await import('../js/answer-store.js');
const { AppEvents, EventState } = await import('../js/events.js');
const { importFHIR } = await import('../js/fhir/import.js');
const { buildFHIRObject } = await import('../js/fhir/export.js');
const { FHIR } = await import('../js/fhir/urls/fhir.js');
await import('../js/nodes/index.js');
const { answerTypeModal } = await import('../js/ui/modals/answer-type/modal.js');
const { constraintModal } = await import('../js/ui/modals/constraint-modal.js');
const { STATES_SECTIONS } = await import('../js/ui/modals/states-sections/registry.js');
await import('../js/ui/modals/states-sections/index.js');

let questDoc, answerStore;
beforeEach(() => {
  questDoc = new QuestDocument();
  answerStore = new AnswerStore();
  EventState._set(AppEvents.APP_CONTEXT_READY, { questDoc, answerStore });
});

const load = (items) => {
  importFHIR({ resourceType: 'Questionnaire', status: 'draft', item: items }, { questDoc });
  return questDoc.tree[0];
};
const openAnswerType = (node) => answerTypeModal.open(node, null, () => {}, questDoc, answerStore);
const ext = (url, rest) => ({ url, ...rest });
const control = (code) => ext(FHIR.itemControl, { valueCodeableConcept: { coding: [{ system: FHIR.itemControlCS, code }] } });

describe('Answer Type — Apply keeps what the modal has no field for', () => {
  it('an embedded item media attachment survives an untouched Apply', () => {
    const node = load([{ linkId: 'q', text: 'T', type: 'string',
      extension: [ext(FHIR.itemMedia, { valueAttachment: { contentType: 'image/png', data: 'iVBORw0KGgo=', title: 'logo' } })] }]);
    openAnswerType(node);
    answerTypeModal._apply();
    expect(questDoc.tree[0]._itemMedia).toEqual({ contentType: 'image/png', data: 'iVBORw0KGgo=', title: 'logo' });
  });

  it('a media url edit keeps the other attachment fields only while the url is the same', () => {
    const node = load([{ linkId: 'q', text: 'T', type: 'string',
      extension: [ext(FHIR.itemMedia, { valueAttachment: { url: 'http://x/a.png', contentType: 'image/png', title: 'A' } })] }]);
    openAnswerType(node);
    answerTypeModal._apply();
    expect(questDoc.tree[0]._itemMedia).toEqual({ url: 'http://x/a.png', contentType: 'image/png', title: 'A' });
    openAnswerType(questDoc.tree[0]);
    answerTypeModal._pending.draftItemMediaUrl = 'http://x/b.png';
    answerTypeModal._apply();
    expect(questDoc.tree[0]._itemMedia).toEqual({ url: 'http://x/b.png', contentType: 'image/png' });
  });

  it('a unit option without a system or code does not make Apply throw', () => {
    const node = load([{ linkId: 'q', text: 'Wt', type: 'quantity',
      extension: [ext(FHIR.unitOption, { valueCoding: { code: 'kg', display: 'kg' } })] }]);
    openAnswerType(node);
    expect(() => answerTypeModal._apply()).not.toThrow();
    expect(questDoc.tree[0]._unitOptions).toEqual([{ system: undefined, code: 'kg', display: 'kg' }]);
  });

  it('the slider control does not outlive a change from a number to text', () => {
    const node = load([{ linkId: 'q', text: 'T', type: 'integer',
      extension: [ext(FHIR.sliderStepValue, { valueInteger: 5 }), control('slider')] }]);
    openAnswerType(node);
    answerTypeModal._pending.draftType = 'text';
    answerTypeModal._apply();
    const out = buildFHIRObject(questDoc).item[0];
    expect(questDoc.tree[0]._itemControl).toBeUndefined();
    expect(JSON.stringify(out)).not.toContain('slider');
  });

  it('lookup is dropped once the answer source is no longer an external value set', () => {
    const node = load([{ linkId: 'q', text: 'T', type: 'choice', answerValueSet: 'http://example.org/vs', extension: [control('lookup')] }]);
    expect(node._itemControl).toBe('lookup');
    openAnswerType(node);
    answerTypeModal._pending.draftSrc = 'options';
    answerTypeModal._pending.draftAVS = ''; // what the radio handler does
    answerTypeModal._apply();
    expect(questDoc.tree[0]._itemControl).toBeUndefined();
  });

  it('a blank expression source leaves an external value set and its lookup alone', () => {
    const node = load([{ linkId: 'q', text: 'T', type: 'choice', answerValueSet: 'http://example.org/vs', extension: [control('lookup')] }]);
    openAnswerType(node);
    answerTypeModal._pending.draftSrc = 'expression';
    answerTypeModal._pending.draftAVS = ''; // what the radio handler does
    answerTypeModal._pending.draftAnswerExpr = '';
    answerTypeModal._apply();
    expect(questDoc.tree[0]._answerValueSet).toBe('http://example.org/vs');
    expect(questDoc.tree[0]._itemControl).toBe('lookup');
  });

  it('an expression source left blank keeps the option scores', () => {
    const node = load([{ linkId: 'q', text: 'T', type: 'choice',
      answerOption: [{ valueCoding: { code: 'a', display: 'A' }, extension: [ext(FHIR.itemWeight, { valueDecimal: 2 })] }] }]);
    expect(node._optionWeights).toBeDefined();
    openAnswerType(node);
    answerTypeModal._pending.draftSrc = 'expression';
    answerTypeModal._pending.draftAnswerExpr = '';
    answerTypeModal._apply();
    expect(questDoc.tree[0]._optionWeights).toBeDefined();
    expect(questDoc.tree[0]._answerExpression).toBeUndefined();
  });
});

describe('Constraints modal', () => {
  const open = () => {
    const node = load([{ linkId: 'q', text: 'T', type: 'string' }]);
    node.constraint = [];
    const setActive = vi.fn();
    constraintModal.open(node, {}, setActive);
    return { node, setActive };
  };

  it('Apply drops rows with nothing in them and keeps drafts', () => {
    const { node, setActive } = open();
    constraintModal._pending.draft.push({ key: '', severity: 'error', human: '', expression: '   ' });
    constraintModal._pending.draft.push({ key: 'draft-only', severity: 'error', human: 'm', expression: '' });
    constraintModal._pending.draft.push({ key: 'k1', severity: 'error', human: 'm', expression: 'true' });
    constraintModal._apply();
    expect(node.constraint.map(c => c.key)).toEqual(['draft-only', 'k1']);
    expect(setActive).toHaveBeenCalledWith(expect.anything(), true);
  });

  it('a modal left with only empty rows leaves the item without constraints', () => {
    const { node, setActive } = open();
    constraintModal._pending.draft.push({ key: '', severity: 'error', human: '', expression: '' });
    constraintModal._apply();
    expect(node.constraint).toEqual([]);
    expect(setActive).toHaveBeenCalledWith(expect.anything(), false);
  });
});

describe('States modal — Required', () => {
  const required = () => STATES_SECTIONS.find(s => s.constructor.name === 'RequiredSection');
  it('is offered for a question and not for a display item', () => {
    const q = load([{ linkId: 'q', text: 'T', type: 'string' }]);
    expect(required().isVisible(q)).toBe(true);
    const d = load([{ linkId: 'd', text: 'D', type: 'display' }]);
    expect(required().isVisible(d)).toBe(false);
  });
});

describe('Copy to… payloads', () => {
  it('the constraints payload has no blank rows', () => {
    const node = load([{ linkId: 'q', text: 'T', type: 'string' }]);
    node.constraint = [];
    constraintModal.open(node, {}, vi.fn());
    constraintModal._pending.draft.push({ key: '', severity: 'error', human: '', expression: '' });
    constraintModal._pending.draft.push({ key: 'k', severity: 'error', human: 'm', expression: 'true' });
    expect(constraintModal._buildPayload().constraint.map(c => c.key)).toEqual(['k']);
  });

  it('the states payload from a display item does not carry Required or the observation extract', async () => {
    const { statesModal } = await import('../js/ui/modals/states-modal.js');
    const node = load([{ linkId: 'd', text: 'D', type: 'display' }]);
    statesModal.open(node, {}, vi.fn());
    const payload = statesModal._buildPayload();
    expect(payload).not.toHaveProperty('mandatory');
    expect(payload).not.toHaveProperty('_observationExtract');
  });

  it('the states payload from a question still carries Required', async () => {
    const { statesModal } = await import('../js/ui/modals/states-modal.js');
    const node = load([{ linkId: 'q', text: 'Q', type: 'string', required: true }]);
    statesModal.open(node, {}, vi.fn());
    expect(statesModal._buildPayload().mandatory).toBe(true);
  });
});
