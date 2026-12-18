// @vitest-environment jsdom
import { describe, it, expect } from 'vitest';
import { ITEM_SECTIONS } from '../js/ui/modals/item-sections/registry.js';
await import('../js/ui/modals/item-sections/help-text.js');

const section = ITEM_SECTIONS.find(s => s.constructor.name === 'HelpTextSection');

describe('help text section', () => {
  it('clearing the text also drops the imported help linkId', () => {
    const node = { _helpText: 'Hint', _helpLinkId: 'q1_help' };
    section.commit({ helpText: '  ' }, node);
    expect(node).not.toHaveProperty('_helpText');
    expect(node).not.toHaveProperty('_helpLinkId');
  });
  it('keeps the linkId while the text stays', () => {
    const node = { _helpText: 'Hint', _helpLinkId: 'q1_help' };
    section.commit({ helpText: 'New' }, node);
    expect(node).toMatchObject({ _helpText: 'New', _helpLinkId: 'q1_help' });
  });
  it('the undo patch clears both when the text is cleared', () => {
    expect(section.buildPatch({ helpText: '' }, {})).toEqual({ _helpText: null, _helpLinkId: null });
    expect(section.buildPatch({ helpText: 'x' }, {})).toEqual({ _helpText: 'x' });
  });
});
