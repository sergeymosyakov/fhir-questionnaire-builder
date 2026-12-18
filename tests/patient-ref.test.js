import { describe, it, expect } from 'vitest';
import { asPatientRef } from '../js/ui/patient-ref.js';

describe('asPatientRef', () => {
  it.each([
    ['Patient/123', 'Patient/123'],
    ['  Patient/abc-1.2 ', 'Patient/abc-1.2'],
    ['Group/7', 'Group/7'],
    ['123', 'Patient/123'],
    ['example', 'Patient/example'],
    ['my_id:1', 'Patient/my_id:1'],
    ['Patient/my_id:1', 'Patient/my_id:1'],
  ])('%j -> %j', (text, ref) => expect(asPatientRef(text)).toBe(ref));

  it.each(['', '   ', 'John Smith', 'Smith/John Paul', 'a/b/c', 'patient/1', 'Patient/'])('%j is not a reference', (text) => {
    expect(asPatientRef(text)).toBe('');
  });
});
