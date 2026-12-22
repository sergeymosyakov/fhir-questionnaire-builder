// Group icon records are kept per repeat entry; rendering a repeat again forgets the entries it may have lost.
import { describe, it, expect } from 'vitest';
import { iconKey, pruneEntryIcons } from '../js/nodes/group-icons.js';

const P = (...idx) => idx.map((i, d) => ({ id: d === 0 ? 'meds' : 'doses', idx: i }));
const rcWith = (...records) => ({ groupIconMap: new Map(records.map(([id, path]) => [iconKey(id, path), { path }])) });

describe('pruneEntryIcons', () => {
  it('forgets every entry of the group and what sits inside them', () => {
    const rc = rcWith(['g', P(0)], ['g', P(1)], ['g', P(0, 0)], ['top', []]);
    pruneEntryIcons(rc, 'meds', []);
    expect([...rc.groupIconMap.keys()]).toEqual([iconKey('top', [])]);
  });
  it('keeps another group, and the same group under another parent entry', () => {
    const rc = rcWith(['g', P(0, 0)], ['g', P(0, 1)], ['g', P(1, 0)], ['other', [{ id: 'x', idx: 0 }]]);
    pruneEntryIcons(rc, 'doses', P(0));
    expect([...rc.groupIconMap.keys()].sort()).toEqual([iconKey('g', P(1, 0)), iconKey('other', [{ id: 'x', idx: 0 }])].sort());
  });
  it('keys differ by id and by entry', () => {
    expect(new Set([iconKey('g', P(0)), iconKey('g', P(1)), iconKey('h', P(0))]).size).toBe(3);
  });
});
