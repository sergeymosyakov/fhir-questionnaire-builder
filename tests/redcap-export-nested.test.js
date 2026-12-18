import { describe, it, expect } from 'vitest';
import { fromFHIR } from '../js/fhir/converters/redcap/from-fhir.js';
import { parseCSV } from '../js/fhir/converters/redcap/parse-csv.js';

const q = {
  resourceType: 'Questionnaire', status: 'draft',
  item: [{
    linkId: 'f', type: 'group', text: 'Form',
    item: [{
      linkId: 'q1', type: 'string', text: 'Name',
      item: [{ linkId: 'q1_help', type: 'display', text: 'Use legal name' }],
    }],
  }],
};

describe('REDCap export of items with children', () => {
  it('keeps the display child of a question as a descriptive row', () => {
    const rows = parseCSV(fromFHIR(q));
    expect(rows.map(r => r.variable)).toEqual(['q1', 'q1_help']);
    expect(rows[1].fieldType).toBe('descriptive');
    expect(rows[1].form).toBe('Form');
  });
});
