// @vitest-environment jsdom
// An attached help text is offered for translation and editing under its help child's linkId.
import { describe, it, expect } from 'vitest';
import { TranslateModal } from '../js/ui/modals/translate-modal.js';
import { createItemNode } from '../js/nodes/index.js';
import { generateQuestionnaireDoc } from '../js/fhir/doc-generator.js';
import { renderDocAsText } from '../js/fhir/doc-render-text.js';
import { CopyPaste } from '../js/ui/copy-paste.js';
import { AppEvents, EventState } from '../js/events.js';

const node = () => {
  const n = createItemNode('text', { id: 'q1', title: 'Q' });
  n._helpText = 'Hint';
  return n;
};

describe('translated help text', () => {
  it('is a row of the review table, with its translation', () => {
    const modal = Object.create(TranslateModal.prototype);
    modal._questDoc = { meta: {}, tree: [node()], translations: { fr: { title: '', items: { 'q1-help': 'Aide' }, opts: {} } } };
    modal._renderReview = () => {};
    modal._loadExisting('fr');
    expect(modal._reviewRows).toContainEqual({ key: 'q1-help', original: 'Hint', translated: 'Aide' });
  });

  it('loses its translations when it is cleared, and keeps them while it has text', () => {
    const translations = { fr: { items: { 'q1-help': 'Aide' } } };
    EventState._set(AppEvents.APP_CONTEXT_READY, { questDoc: { tree: [], translations } });
    const n = node();
    n.applyPatch({ _helpText: 'Edited' });
    expect(translations.fr.items['q1-help']).toBe('Aide');
    n.applyPatch({ _helpText: null, _helpLinkId: null }); // Apply and Copy to… both clear this way
    expect(translations.fr.items).toEqual({});
  });

  it('leaves the translations of a real item that holds the help id', () => {
    const translations = { fr: { items: { 'q1-help': 'Qui vous a aidé ?' } } };
    const real = createItemNode('text', { id: 'q1-help', title: 'Who helped you?' });
    EventState._set(AppEvents.APP_CONTEXT_READY, { questDoc: { tree: [real], translations } });
    node().applyPatch({ _helpText: null });
    expect(translations.fr.items['q1-help']).toBe('Qui vous a aidé ?');
  });

  it('leaves the translations of another help text with the same id', () => {
    const translations = { fr: { items: { 'q1-help': 'Aide' } } };
    const renamed = createItemNode('text', { id: 'q9', title: 'Renamed' });
    Object.assign(renamed, { _helpText: 'Hint', _helpLinkId: 'q1-help' });
    const n = node();
    EventState._set(AppEvents.APP_CONTEXT_READY, { questDoc: { tree: [renamed, n], translations } });
    n.applyPatch({ _helpText: null });
    expect(translations.fr.items['q1-help']).toBe('Aide');
  });

  it('gets an id of its own in every pasted copy', () => {
    const source = node();
    source._helpLinkId = 'h';
    const tree = [source];
    EventState._set(AppEvents.APP_CONTEXT_READY, { questDoc: { tree, contained: [] } });
    const clipboard = new CopyPaste();
    clipboard.copy('q1');
    clipboard.paste('q1');
    clipboard.paste('q1');
    const keys = tree.map(n => n.helpKey);
    expect(new Set(keys).size).toBe(3);
  });

  it('is listed in the questionnaire documentation', () => {
    const doc = generateQuestionnaireDoc({ tree: [node()], questMeta: {}, values: {}, variables: [], contained: [], translations: { fr: { items: { 'q1-help': 'Aide' } } } });
    expect(doc.items[0].help).toMatchObject({ text: 'Hint', translations: [{ lang: 'fr', text: 'Aide' }] });
    const text = renderDocAsText(doc);
    expect(text).toContain('Help: Hint');
    expect(text).toContain('Aide');
  });
});
