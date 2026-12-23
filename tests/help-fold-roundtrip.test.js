// A help child folded into its parent's _helpText must round-trip without changing id or meaning.
import { describe, it, expect, vi } from 'vitest';

globalThis.CustomEvent = class CustomEvent {
  constructor(type, init) { this.type = type; this.detail = init?.detail; }
};
const _listeners = {};
globalThis.document = {
  dispatchEvent(e) { (_listeners[e.type] || []).forEach(fn => fn(e)); },
  addEventListener(type, fn) { (_listeners[type] = _listeners[type] || []).push(fn); },
};
const questDoc = { tree: [], meta: {}, rawFhir: null, variables: [], contained: [], translations: {} };
vi.mock('../js/ui/toast.js', () => ({ showError: vi.fn(), showWarn: vi.fn(), showInfo: vi.fn() }));
vi.mock('../js/builder/index.js', () => ({ renderTree: vi.fn() }));

const { importFHIR } = await import('../js/fhir/import.js');
const { buildFHIRObject } = await import('../js/fhir/export.js');
const { FHIR } = await import('../js/fhir/urls/fhir.js');
const { AppEvents, EventState } = await import('../js/events.js');
EventState._set(AppEvents.APP_CONTEXT_READY, { questDoc });

const HELP_CTRL = { url: FHIR.itemControl, valueCodeableConcept: { coding: [{ system: FHIR.itemControlCS, code: 'help' }] } };
const help = (extra = {}) => ({ linkId: 'q1_help', type: 'display', text: 'Hint', extension: [HELP_CTRL], ...extra });
const cycle = (items) => {
  importFHIR({ resourceType: 'Questionnaire', status: 'draft', title: 't', item: items });
  return buildFHIRObject();
};
const ids = (items) => items.flatMap(i => [i.linkId, ...ids(i.item || [])]);

describe('help child folded into _helpText', () => {
  it('keeps its own linkId instead of rewriting it to <parent>-help', () => {
    const q = cycle([{ linkId: 'q1', type: 'string', text: 'Q', item: [help()] }]);
    expect(q.item[0].item[0].linkId).toBe('q1_help');
  });

  it('falls back to a unique id when the preserved linkId now collides', () => {
    const q = cycle([
      { linkId: 'q1', type: 'string', text: 'Q', item: [help({ linkId: 'dup' })] },
      { linkId: 'dup', type: 'string', text: 'Other' },
    ]);
    const all = ids(q.item);
    expect(new Set(all).size).toBe(all.length);
    expect(q.item[1].linkId).toBe('dup');
  });

  it('two parents whose help children share a linkId are not exported with duplicate ids', () => {
    const q = cycle([
      { linkId: 'a', type: 'string', text: 'A', item: [help({ linkId: 'h' })] },
      { linkId: 'b', type: 'string', text: 'B', item: [help({ linkId: 'h' })] },
    ]);
    const all = ids(q.item);
    expect(new Set(all).size).toBe(all.length);
  });

  it('a help child with a modifierExtension is not folded away (its meaning would change)', () => {
    const mod = [{ url: 'http://example.org/mod', valueBoolean: true }];
    const q = cycle([{ linkId: 'q1', type: 'string', text: 'Q', item: [help({ modifierExtension: mod })] }]);
    expect(q.item[0].item[0].modifierExtension).toEqual(mod);
    expect(q.item[0].item[0].linkId).toBe('q1_help');
  });

  it('a help child carrying other content (enableWhen, extra extension) is kept as a real child', () => {
    const extra = { url: 'http://example.org/other', valueString: 'x' };
    const q = cycle([
      { linkId: 'q0', type: 'boolean', text: 'Gate' },
      { linkId: 'q1', type: 'string', text: 'Q', item: [help({
        enableWhen: [{ question: 'q0', operator: '=', answerBoolean: true }],
        extension: [HELP_CTRL, extra],
      })] },
    ]);
    const child = q.item[1].item[0];
    expect(child.enableWhen).toEqual([{ question: 'q0', operator: '=', answerBoolean: true }]);
    expect(child.extension).toContainEqual(extra);
  });

  const tr = (lang, content) => ({ url: FHIR.translation, extension: [{ url: 'lang', valueCode: lang }, { url: 'content', valueString: content }] });

  it('a translated help child folds too, and keeps its translations and id', () => {
    const q = cycle([{ linkId: 'q1', type: 'string', text: 'Q', item: [help({ linkId: 'q1-help', _text: { extension: [tr('fr', 'Aide')] } })] }]);
    expect(questDoc.tree[0]).toMatchObject({ _helpText: 'Hint', _helpLinkId: 'q1-help', children: [] });
    expect(q.item[0].item[0]).toMatchObject({ linkId: 'q1-help', text: 'Hint' });
    expect(q.item[0].item[0]._text.extension).toEqual([tr('fr', 'Aide')]);
  });

  it('keeps the translations when the question is renamed', () => {
    cycle([{ linkId: 'q1', type: 'string', text: 'Q', item: [help({ linkId: 'q1-help', _text: { extension: [tr('fr', 'Aide')] } })] }]);
    questDoc.tree[0].id = 'renamed';
    expect(buildFHIRObject().item[0].item[0]._text.extension).toEqual([tr('fr', 'Aide')]);
  });

  it('shows the help text in the language of the preview, else as written', () => {
    cycle([{ linkId: 'q1', type: 'string', text: 'Q', item: [help({ _text: { extension: [tr('fr', 'Aide')] } })] }]);
    const node = questDoc.tree[0];
    expect(node.helpText({ activeLanguage: 'fr', translations: questDoc.translations })).toBe('Aide');
    expect(node.helpText({ activeLanguage: 'de', translations: questDoc.translations })).toBe('Hint');
    expect(node.helpText({})).toBe('Hint');
  });

  it('a help child with formatted text stays a real child', () => {
    const _text = { extension: [{ url: FHIR.renderingXhtml, valueString: '<b>Hint</b>' }] };
    const q = cycle([{ linkId: 'q1', type: 'string', text: 'Q', item: [help({ _text })] }]);
    expect(questDoc.tree[0]._helpText).toBeFalsy();
    expect(q.item[0].item[0]._text).toEqual(_text);
  });

  it('imports a help child whose _text is null', () => {
    expect(importFHIR({ resourceType: 'Questionnaire', status: 'draft', item: [{ linkId: 'q1', type: 'string', text: 'Q', item: [help({ _text: null })] }] })).toBe(true);
  });

  it('a plain help child still folds and re-exports with the default id', () => {
    const q = cycle([{ linkId: 'q1', type: 'string', text: 'Q', item: [help({ linkId: 'q1-help' })] }]);
    expect(q.item[0].item).toHaveLength(1);
    expect(q.item[0].item[0]).toMatchObject({ linkId: 'q1-help', text: 'Hint' });
  });
});
