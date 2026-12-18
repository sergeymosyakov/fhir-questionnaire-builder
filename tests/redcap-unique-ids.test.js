// Every linkId a REDCap import produces is unique, whatever the forms and variables are called.
import { describe, it, expect } from 'vitest';
import { toFHIR } from '../js/fhir/converters/redcap/to-fhir.js';

const row = (variable, form) => ({
  variable, form, sectionHeader: '', fieldType: 'text', fieldLabel: variable, choices: '', fieldNote: '', textValidation: '',
  textValidationMin: '', textValidationMax: '', identifier: '', branchingLogic: '', required: '', alignment: '',
  questionNumber: '', matrixGroup: '', matrixRanking: '', annotation: '',
});
const ids = (items, out = []) => { for (const i of items || []) { out.push(i.linkId); ids(i.item, out); } return out; };

describe('REDCap import linkIds', () => {
  it('a variable named like its form keeps its id, the form group moves', () => {
    const q = toFHIR([row('demographics', 'Demographics'), row('age', 'Demographics')]);
    const all = ids(q.item);
    expect(new Set(all).size).toBe(all.length);
    expect(all).toContain('demographics');
    expect(q.item[0].linkId).not.toBe('demographics');
  });
  it('two forms that normalise to the same id stay distinct', () => {
    const q = toFHIR([row('a', 'My Form'), row('b', 'my_form')]);
    const all = ids(q.item);
    expect(new Set(all).size).toBe(all.length);
  });
  it('a variable in one form named like another form is not shadowed', () => {
    const q = toFHIR([row('visit', 'Intake'), row('x', 'Visit')]);
    const all = ids(q.item);
    expect(new Set(all).size).toBe(all.length);
    expect(all).toContain('visit');
  });
});
