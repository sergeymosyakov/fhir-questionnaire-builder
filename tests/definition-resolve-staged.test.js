// @vitest-environment jsdom
// Resolve from profile is staged in the dialog: Cancel leaves the node alone, Apply applies it.
import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../js/ui/toast.js', () => ({ showError: vi.fn(), showWarn: vi.fn(), showInfo: vi.fn() }));

const { QuestDocument } = await import('../js/fhir/quest-document.js');
const { AnswerStore } = await import('../js/answer-store.js');
const { AppEvents, EventState } = await import('../js/events.js');
const { importFHIR } = await import('../js/fhir/import.js');
const { FHIR } = await import('../js/fhir/urls/fhir.js');
await import('../js/nodes/index.js');
const { ItemTypeChanger } = await import('../js/ui/item-type-changer.js');
const { codesModal } = await import('../js/ui/modals/codes-modal.js');
const { ITEM_SECTIONS } = await import('../js/ui/modals/item-sections/index.js');
new ItemTypeChanger();

let questDoc, answerStore;
beforeEach(() => {
  questDoc = new QuestDocument();
  answerStore = new AnswerStore();
  EventState._set(AppEvents.APP_CONTEXT_READY, { questDoc, answerStore });
});

const open = () => {
  importFHIR({ resourceType: 'Questionnaire', status: 'draft', item: [{
    linkId: 'n', type: 'integer', text: 'Old title',
    extension: [{ url: FHIR.minValue, valueInteger: 1 }, { url: FHIR.maxValue, valueInteger: 9 }],
  }] }, { questDoc });
  codesModal.open(questDoc.tree[0], document.createElement('a'), () => {});
  const section = ITEM_SECTIONS.find(s => s.constructor.name === 'DefinitionSection');
  const refs = { inpBT: document.createElement('input'), inpFT: document.createElement('input'), status: document.createElement('span') };
  section._applyResolved({ elementId: 'Patient.name.family', text: 'Family name', itemType: 'text', mandatory: true, maxLength: 60, fhirType: 'string' },
    codesModal._pending, refs);
  return refs;
};

describe('Resolve from profile', () => {
  it('Cancel after Resolve leaves the node untouched', () => {
    open();
    codesModal._cancel();
    const node = questDoc.tree[0];
    expect(node.title).toBe('Old title');
    expect(node.itemType).toBe('integer');
    expect(node.mandatory).toBeFalsy();
    expect(node._maxLength).toBeUndefined();
  });

  it('Apply applies title, constraints and the type, and cleans the old type\'s bounds', () => {
    const refs = open();
    expect(refs.status.textContent).toContain('applied with Apply');
    codesModal._apply();
    const node = questDoc.tree[0];
    expect(node.title).toBe('Family name');
    expect(node.itemType).toBe('text');
    expect(node.mandatory).toBe(true);
    expect(node._maxLength).toBe(60);
    expect(node._minValue).toBeUndefined();
    expect(node._maxValue).toBeUndefined();
  });
});
