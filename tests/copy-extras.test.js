// @vitest-environment jsdom
// A pasted copy keeps its translations and the contained resources it points to.
import { describe, it, expect } from 'vitest';
import { createItemNode } from '../js/nodes/index.js';
import { CopyPaste } from '../js/ui/copy-paste.js';
import { AppEvents, EventState } from '../js/events.js';

const load = (questDoc) => EventState._set(AppEvents.APP_CONTEXT_READY, { questDoc });
const vs = (code) => ({ resourceType: 'ValueSet', id: 'vs', status: 'active', compose: { include: [{ system: 'urn:x', concept: [{ code }] }] } });
const choice = () => {
  const n = createItemNode('choice', { id: 'q1', title: 'Q' });
  n._answerValueSet = '#vs';
  n._helpText = 'Hint';
  return n;
};
const source = () => ({
  tree: [choice()], contained: [vs('a')],
  translations: { fr: { title: '', items: { q1: 'Question', 'q1-help': 'Aide', q10: 'other' }, opts: { q1__a: 'Ah' } } },
});

describe('copy and paste', () => {
  it('gives the copy the translations of its source, under its own ids', () => {
    const doc = source();
    load(doc);
    const clipboard = new CopyPaste();
    clipboard.copy('q1');
    clipboard.paste('q1');
    const copy = doc.tree[1];
    expect(doc.translations.fr.items[copy.id]).toBe('Question');
    expect(doc.translations.fr.items[copy.helpKey]).toBe('Aide');
    expect(doc.translations.fr.opts[copy.id + '__a']).toBe('Ah');
    expect(Object.values(doc.translations.fr.items).filter(t => t === 'other')).toHaveLength(1);
    expect(doc.contained).toHaveLength(1);
  });

  it.each([
    ['a form without the resource', [], ['vs'], '#vs'],
    ['a form where the id means something else', [vs('b')], ['vs', 'vs-2'], '#vs-2'],
  ])('brings the contained value set into %s', (_name, contained, ids, ref) => {
    const doc = source();
    load(doc);
    const clipboard = new CopyPaste();
    clipboard.copy('q1');
    const other = { tree: [createItemNode('text', { id: 'z', title: 'Z' })], contained };
    load(other);
    clipboard._questDoc = other;
    clipboard.paste('z');
    expect(other.contained.map(r => r.id)).toEqual(ids);
    expect(other.tree[1]._answerValueSet).toBe(ref);
    expect(other.translations.fr.items[other.tree[1].id]).toBe('Question');
  });
});
