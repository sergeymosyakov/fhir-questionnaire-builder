// @vitest-environment jsdom
// Which constraint messages the Translate dialog lists.
import { describe, it, expect } from 'vitest';
import { constraintMessagesOf } from '../js/ui/modals/translate-modal.js';

const node = { id: 'age', constraint: [{ key: 'c1', human: 'Too old' }, { key: 'c2', human: '' }, { key: 'c3' }, { key: '', human: 'No key' }] };

describe('constraintMessagesOf', () => {
  it('lists the rules that have a key and a message', () => {
    expect(constraintMessagesOf(node)).toEqual([{ key: 'age__c1', human: 'Too old' }]);
  });
  it('also lists a rule with no message when the language already has a translation of it, so it can be seen and cleared', () => {
    expect(constraintMessagesOf(node, { msgs: { age__c2: 'Vieux', age__c3: '' } })).toEqual([
      { key: 'age__c1', human: 'Too old' }, { key: 'age__c2', human: '' },
    ]);
  });
  it('is quiet about a node without rules or a store without messages', () => {
    expect(constraintMessagesOf({ id: 'x' })).toEqual([]);
    expect(constraintMessagesOf(node, {})).toEqual([{ key: 'age__c1', human: 'Too old' }]);
  });
});
