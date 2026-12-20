// @vitest-environment jsdom
// Removing a row in the Answer Type dialog must not drop focus to the page.
import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../js/ui/toast.js', () => ({ showError: vi.fn(), showWarn: vi.fn(), showInfo: vi.fn() }));

const { QuestDocument } = await import('../js/fhir/quest-document.js');
const { AnswerStore } = await import('../js/answer-store.js');
const { AppEvents, EventState } = await import('../js/events.js');
const { importFHIR } = await import('../js/fhir/import.js');
const { FHIR } = await import('../js/fhir/urls/fhir.js');
await import('../js/nodes/index.js');
const { answerTypeModal } = await import('../js/ui/modals/answer-type/modal.js');

let questDoc, answerStore;
beforeEach(() => {
  questDoc = new QuestDocument();
  answerStore = new AnswerStore();
  EventState._set(AppEvents.APP_CONTEXT_READY, { questDoc, answerStore });
});

const open = (item) => {
  importFHIR({ resourceType: 'Questionnaire', status: 'draft', item: [item] }, { questDoc });
  answerTypeModal.open(questDoc.tree[0], null, () => {}, questDoc, answerStore);
};
const q = (id) => [...document.querySelectorAll(`[data-testid="${id}"]`)];

describe('row removal keeps focus inside the dialog', () => {
  it('unit options: focus moves to the next row, then to Add when none is left', () => {
    open({ linkId: 'w', type: 'quantity', text: 'W', extension: [
      { url: FHIR.unitOption, valueCoding: { code: 'kg', display: 'kg' } },
      { url: FHIR.unitOption, valueCoding: { code: 'g', display: 'g' } }] });
    q('uo-del-btn')[0].focus();
    q('uo-del-btn')[0].click();
    expect(q('uo-row')).toHaveLength(1);
    expect(document.activeElement).toBe(q('uo-del-btn')[0]);
    q('uo-del-btn')[0].click();
    expect(document.activeElement).toBe(q('uo-add-btn')[0]);
  });

  it('choice columns: focus moves to the next row, then to Add when none is left', () => {
    open({ linkId: 's', type: 'choice', text: 'S', answerOption: [{ valueString: 'a' }], extension: [
      { url: FHIR.choiceColumn, extension: [{ url: 'path', valueString: 'a' }] },
      { url: FHIR.choiceColumn, extension: [{ url: 'path', valueString: 'b' }] }] });
    q('cc-del-btn')[0].focus();
    q('cc-del-btn')[0].click();
    expect(q('cc-row')).toHaveLength(1);
    expect(document.activeElement).toBe(q('cc-del-btn')[0]);
    q('cc-del-btn')[0].click();
    expect(document.activeElement).toBe(q('cc-add-btn')[0]);
  });
});
