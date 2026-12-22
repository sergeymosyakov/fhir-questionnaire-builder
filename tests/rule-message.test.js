// @vitest-environment jsdom
// The message of a constraint in the language shown.
import { describe, it, expect } from 'vitest';
import { BaseNode } from '../js/nodes/base-node.js';

const say = (rc, id, c) => BaseNode.prototype.constraintMessage.call({ id }, c, rc);
const rc = (lang, msgs) => ({ activeLanguage: lang, translations: { fr: { msgs } } });
const rule = { key: 'c1', human: 'Too old' };

describe('constraintMessage', () => {
  it('is the translation in the language shown', () => { expect(say(rc('fr', { age__c1: 'Trop âgé' }), 'age', rule)).toBe('Trop âgé'); });
  it('is the message as written when there is no language, no translation, a blank one or no store', () => {
    expect(say(rc('', { age__c1: 'Trop âgé' }), 'age', rule)).toBe('Too old');
    expect(say(rc('fr', {}), 'age', rule)).toBe('Too old');
    expect(say(rc('de', { age__c1: 'x' }), 'age', rule)).toBe('Too old');
    expect(say(rc('fr', { age__c1: '' }), 'age', rule)).toBe('Too old');
    expect(say(rc('fr', undefined), 'age', rule)).toBe('Too old');
    expect(say(null, 'age', rule)).toBe('Too old');
  });
});
