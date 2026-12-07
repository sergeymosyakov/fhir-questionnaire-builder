// Structural comparison: key order is not a difference; gone, new and changed fields are, with their path.
import { describe, it, expect } from 'vitest';
import { compareStructure } from '../js/fhir/check/structure.js';

const q = (item, extra = {}) => ({ resourceType: 'Questionnaire', status: 'draft', item, ...extra });

describe('compareStructure', () => {
  const a = q([{ linkId: 'a', type: 'string', text: 'A', extension: [{ url: 'u1', valueInteger: 1 }, { url: 'u2', valueString: 'x' }] }, { linkId: 'b', type: 'integer' }]);

  it('same content in another key order differs by nothing', () => {
    const b = q([{ extension: [{ valueInteger: 1, url: 'u1' }, { valueString: 'x', url: 'u2' }], text: 'A', type: 'string', linkId: 'a' }, { type: 'integer', linkId: 'b' }], { status: 'draft' });
    const r = compareStructure(a, b);
    expect(r).toEqual({ removed: [], added: [], changed: [], reordered: [] });
  });

  it('reports a lost extension by its url', () => {
    const b = structuredClone(a);
    b.item[0].extension.pop();
    expect(compareStructure(a, b).removed).toEqual([{ path: 'item[linkId=a].extension[url=u2]', before: { url: 'u2', valueString: 'x' } }]);
  });

  it('reports an added field and a changed value', () => {
    const b = structuredClone(a);
    b.item[0].maxLength = 5;
    b.item[0].text = 'B';
    const r = compareStructure(a, b);
    expect(r.added).toEqual([{ path: 'item[linkId=a].maxLength', after: 5 }]);
    expect(r.changed).toEqual([{ path: 'item[linkId=a].text', before: 'A', after: 'B' }]);
  });

  it('a moved item is a reorder, not a rewrite', () => {
    const b = q([a.item[1], a.item[0]]);
    const r = compareStructure(a, b);
    expect(r.removed).toEqual([]);
    expect(r.changed).toEqual([]);
    expect(r.reordered).toEqual(['item']);
  });

  it('extension order is not a difference', () => {
    const b = structuredClone(a);
    b.item[0].extension.reverse();
    expect(compareStructure(a, b)).toEqual({ removed: [], added: [], changed: [], reordered: [] });
  });

  it('plain arrays are compared by position', () => {
    const x = { coding: [{ code: '1' }, { code: '2' }] };
    const y = { coding: [{ code: '1' }] };
    expect(compareStructure(x, y).removed).toEqual([{ path: 'coding[1]', before: { code: '2' } }]);
  });

  it('repeated extension urls are matched in turn', () => {
    const x = { extension: [{ url: 'u', valueString: '1' }, { url: 'u', valueString: '2' }] };
    const y = { extension: [{ url: 'u', valueString: '1' }] };
    expect(compareStructure(x, y).removed.map((e) => e.path)).toEqual(['extension[url=u#2]']);
  });

  describe('why a difference is not a loss', () => {
    const cat = (x, y, kind) => compareStructure(x, y)[kind].map((e) => e.category ?? null);
    it('a default that is not written is normalised', () => {
      expect(cat(q([{ linkId: 'a', required: false, repeats: false }]), q([{ linkId: 'a' }]), 'removed')).toEqual(['normalised', 'normalised']);
    });
    it('a lost value that is not a default stays to review', () => {
      expect(cat(q([{ linkId: 'a', required: true }]), q([{ linkId: 'a' }]), 'removed')).toEqual([null]);
    });
    it('what every export stamps on the root is normalised', () => {
      expect(cat(q([]), q([], { id: 'x', title: 'T', date: 'd', meta: { lastUpdated: 'now' } }), 'added')).toEqual(['normalised', 'normalised', 'normalised', 'normalised']);
    });
    it('minOccurs on an item that is not required is an R4 rule', () => {
      const ext = { url: 'http://hl7.org/fhir/StructureDefinition/questionnaire-minOccurs', valueInteger: 1 };
      const [e] = compareStructure(q([{ linkId: 'a', repeats: true, extension: [ext] }]), q([{ linkId: 'a', repeats: true }])).removed;
      expect(e.category).toBe('rule');
      expect(cat(q([{ linkId: 'a', required: true, extension: [ext] }]), q([{ linkId: 'a', required: true }]), 'removed')).toEqual([null]);
    });
    it('displayCategory removed where the version does not allow it is a rule, elsewhere it stays to review', () => {
      const ext = { url: 'http://hl7.org/fhir/StructureDefinition/questionnaire-displayCategory', valueString: 'x' };
      const lost = (type, version) => compareStructure(q([{ linkId: 'a', type, extension: [ext] }]), q([{ linkId: 'a', type }]), { version }).removed.map((e) => e.category ?? null);
      expect(lost('display', 'R4')).toEqual(['rule']);
      expect(lost('group', 'R4')).toEqual([null]);
      expect(lost('group', 'R4B')).toEqual(['rule']);
      expect(lost('display', 'R4B')).toEqual([null]);
      expect(lost('display', 'R5')).toEqual([null]);
    });
    it('a slider step rounded to a different number is not explained', () => {
      const step = (v) => ({ url: 'http://hl7.org/fhir/StructureDefinition/questionnaire-sliderStepValue', [Number.isInteger(v) ? 'valueInteger' : 'valueDecimal']: v });
      const r = compareStructure(q([{ linkId: 'a', type: 'integer', extension: [step(2.6)] }]), q([{ linkId: 'a', type: 'integer', extension: [step(7)] }]));
      expect([...r.removed, ...r.added].map((e) => e.category ?? null)).toEqual(['rule', null]);
    });
    it('an item that loses its text while it has a code is not explained', () => {
      expect(cat(q([{ linkId: 'a', text: 'T', code: [{ code: '1' }] }]), q([{ linkId: 'a', code: [{ code: '1' }] }]), 'removed')).toEqual([null]);
    });
    it('an item that loses its initial value is not explained', () => {
      expect(cat(q([{ linkId: 'a', initial: [{ valueInteger: 1 }] }]), q([{ linkId: 'a' }]), 'removed')).toEqual([null]);
    });
    it('a code on a display item is an R4 rule', () => {
      expect(cat(q([{ linkId: 'a', type: 'display', code: [{ code: '1' }] }]), q([{ linkId: 'a', type: 'display' }]), 'removed')).toEqual(['rule']);
    });
    it('choice written as coding and the version marker are normalised', () => {
      const marker = { url: 'https://x/StructureDefinition/builder-target-version', valueCode: '5.0.0' };
      const r = compareStructure(q([{ linkId: 'a', type: 'choice' }]), q([{ linkId: 'a', type: 'coding' }], { extension: [marker] }));
      expect([...r.changed, ...r.added].map((e) => e.category)).toEqual(['normalised', 'normalised']);
    });
    it('an older field name written the R4 way is normalised', () => {
      const r = compareStructure(q([{ linkId: 'a', option: [{ valueString: 'x' }], initialInteger: 0 }]), q([{ linkId: 'a', answerOption: [{ valueString: 'x' }], initial: [{ valueInteger: 0 }] }]));
      expect([...r.removed, ...r.added].every((e) => e.category === 'normalised')).toBe(true);
    });
  });
});
