// A default left over from another answer type is read as the plain value it carries.
import { describe, it, expect } from 'vitest';
import { fittingDefault } from '../js/fhir/open-choice-value.js';

describe('fittingDefault', () => {
  it('keeps the object on the type it belongs to', () => {
    const ref = { reference: 'Patient/1' };
    expect(fittingDefault('reference', ref)).toBe(ref);
    const coding = { system: 's', code: 'a' };
    expect(fittingDefault('select', coding)).toBe(coding);
  });
  it('reads the plain value elsewhere, and nothing when there is none', () => {
    expect(fittingDefault('text', { reference: 'Patient/1' })).toBe('Patient/1');
    expect(fittingDefault('integer', { value: 0, unit: 'kg' })).toBe(0);
    expect(fittingDefault('text', { code: 'a' })).toBe('a');
    expect(fittingDefault('text', { identifier: { value: '1' } })).toBe('');
    expect(fittingDefault('text', { unit: 'kg' })).toBe('');
  });
});
