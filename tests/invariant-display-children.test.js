import { describe, it, expect } from 'vitest';
import { itemInvariants } from '../js/fhir/invariants/index.js';

const display = (children) => ({ type: 'item', itemType: 'display', children });

describe('que-1: nested items on a display item', () => {
  it('is reported, because the export leaves them out', () => {
    const issues = itemInvariants.issues(display([{ id: 'c' }]));
    expect(issues).toHaveLength(1);
    expect(issues[0].message).toMatch(/que-1.*omitted from the export/);
  });
  it('is silent for a display item without children and for a question with children', () => {
    expect(itemInvariants.issues(display([]))).toEqual([]);
    expect(itemInvariants.issues({ type: 'item', itemType: 'text', children: [{ id: 'c' }] })).toEqual([]);
  });
});
