// @vitest-environment jsdom
// The Repeatable dialog: a calculated maximum is kept, and nothing is trimmed against the written number beside it.
import { describe, it, expect, vi } from 'vitest';
import { REPEATABLE_SECTIONS } from '../js/ui/modals/repeatable-sections/registry.js';
await import('../js/ui/modals/repeatable-sections/repeat.js');

const section = REPEATABLE_SECTIONS.find((s) => s.initPending);
const node = (extra = {}) => ({ id: 'rp', type: 'group', repeats: true, ...extra });
const store = (count = 4) => ({ instanceCount: vi.fn(() => count), removeInstance: vi.fn(), get: vi.fn(() => 0) });

describe('Repeatable dialog commit', () => {
  it('reads and writes the calculated limits, trimmed, and clears them with an empty field', () => {
    const n = node({ _maxOccursExpr: ' x ', _minOccursExpr: 'y' });
    const pending = section.initPending(n);
    expect(pending).toMatchObject({ draftMinExpr: 'y', draftMaxExpr: ' x ' });
    section.commit({ ...pending, draftMinExpr: '', draftMaxExpr: '  a + 1 ' }, n, null, store());
    expect(n._minOccursExpr).toBeUndefined();
    expect(n._maxOccursExpr).toBe('a + 1');
  });
  it('trims the entries against a written maximum', () => {
    const n = node();
    const a = store(4);
    section.commit({ ...section.initPending(n), draftMax: '2' }, n, null, a);
    expect(n._maxOccurs).toBe(2);
    expect(a.removeInstance).toHaveBeenCalledTimes(2);
  });
  it('does not trim against a written maximum while a calculated one is set', () => {
    const n = node();
    const a = store(4);
    section.commit({ ...section.initPending(n), draftMax: '2', draftMaxExpr: 'n' }, n, null, a);
    expect(n._maxOccurs).toBe(2);
    expect(a.removeInstance).not.toHaveBeenCalled();
  });
  it('is cleared when the item stops repeating', () => {
    const n = node({ _minOccursExpr: 'a', _maxOccursExpr: 'b', _minOccurs: 1, _maxOccurs: 3 });
    section.commit({ ...section.initPending(n), draftRepeats: false }, n, null, store());
    expect(['_minOccurs', '_maxOccurs', '_minOccursExpr', '_maxOccursExpr'].some((k) => k in n)).toBe(false);
  });
});
