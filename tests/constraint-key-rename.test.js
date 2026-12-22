// @vitest-environment jsdom
// Renaming the key of a constraint in its dialog moves the translations of its message to the new key.
import { describe, it, expect, beforeEach } from 'vitest';
import { constraintModal } from '../js/ui/modals/constraint-modal.js';
import { AppEvents, EventState } from '../js/events.js';

let translations;
let node;
const open = (rules) => {
  node = { id: 'age', constraint: rules, applyPatch(p) { Object.assign(this, p); } };
  constraintModal.open(node, null, () => {});
};
const draft = () => constraintModal._pending.draft;

beforeEach(() => {
  translations = { fr: { msgs: { age__c1: 'Trop âgé', age__other: 'Autre' } }, de: { msgs: { age__c1: 'Zu alt' } }, es: {} };
  EventState._set(AppEvents.APP_CONTEXT_READY, { questDoc: { translations } });
});

describe('constraint key rename', () => {
  it('moves the translated messages of the rule in every language', () => {
    open([{ key: 'c1', severity: 'error', human: 'Too old', expression: 'true' }]);
    draft()[0].key = 'c2';
    constraintModal._apply();
    expect(translations.fr.msgs).toEqual({ age__c2: 'Trop âgé', age__other: 'Autre' });
    expect(translations.de.msgs).toEqual({ age__c2: 'Zu alt' });
    expect(node.constraint[0]).toEqual({ key: 'c2', severity: 'error', human: 'Too old', expression: 'true' }); // the bookkeeping is not stored
  });
  it('typing through other keys ends with the last one only', () => {
    open([{ key: 'c1', severity: 'error', human: 'Too old', expression: 'true' }]);
    for (const k of ['c', 'c2', 'c22', 'c3']) draft()[0].key = k;
    constraintModal._apply();
    expect(Object.keys(translations.fr.msgs).sort()).toEqual(['age__c3', 'age__other']);
  });
  it('a rename onto an orphan translation replaces it with the translation of the renamed rule', () => {
    translations.fr.msgs.age__c2 = 'Orpheline';
    open([{ key: 'c1', severity: 'error', human: 'a', expression: 'true' }]);
    draft()[0].key = 'c2';
    constraintModal._apply();
    expect(translations.fr.msgs).toEqual({ age__c2: 'Trop âgé', age__other: 'Autre' });
  });
  it('two rules that swap keys swap their translations', () => {
    translations.fr.msgs = { age__a: 'A-fr', age__b: 'B-fr' };
    open([{ key: 'a', severity: 'error', human: 'a', expression: 'true' }, { key: 'b', severity: 'error', human: 'b', expression: 'true' }]);
    draft()[0].key = 'b';
    draft()[1].key = 'a';
    constraintModal._apply();
    expect(translations.fr.msgs).toEqual({ age__b: 'A-fr', age__a: 'B-fr' });
  });
  it('a chain a→b, b→c moves each translation one step', () => {
    translations.fr.msgs = { age__a: 'A-fr', age__b: 'B-fr' };
    open([{ key: 'a', severity: 'error', human: 'a', expression: 'true' }, { key: 'b', severity: 'error', human: 'b', expression: 'true' }]);
    draft()[1].key = 'c';
    draft()[0].key = 'b';
    constraintModal._apply();
    expect(translations.fr.msgs).toEqual({ age__b: 'A-fr', age__c: 'B-fr' });
  });
  it('the translations of a removed rule are dropped, so a new rule with that key does not inherit them', () => {
    open([{ key: 'c1', severity: 'error', human: 'Too old', expression: 'true' }, { key: 'other', severity: 'error', human: 'x', expression: 'true' }]);
    draft().splice(0, 1);
    constraintModal._apply();
    expect(translations.fr.msgs).toEqual({ age__other: 'Autre' });
    expect(translations.de.msgs).toEqual({});
  });
  it('a rule that keeps its key keeps its translation', () => {
    open([{ key: 'c1', severity: 'error', human: 'Too old', expression: 'true' }]);
    draft()[0].human = 'Older than allowed';
    constraintModal._apply();
    expect(translations.fr.msgs.age__c1).toBe('Trop âgé');
  });
  it('a dialog that is cancelled moves nothing', () => {
    open([{ key: 'c1', severity: 'error', human: 'Too old', expression: 'true' }]);
    draft()[0].key = 'c2';
    constraintModal._cancel();
    expect(translations.fr.msgs).toHaveProperty('age__c1');
  });
});
