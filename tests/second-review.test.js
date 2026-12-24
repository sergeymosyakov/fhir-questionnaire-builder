// REDCap variable names on export, and settings cleared while the cloud could not be read.
import { describe, it, expect } from 'vitest';
import { parseCSV } from '../js/fhir/converters/redcap/parse-csv.js';
import { toFHIR } from '../js/fhir/converters/redcap/to-fhir.js';
import { fromFHIR } from '../js/fhir/converters/redcap/from-fhir.js';
import { validateCSV } from '../js/fhir/converters/redcap/validate.js';
import { SupabaseConfigProvider } from '../js/fhir/server-config.js';

const HEAD = 'Variable / Field Name,Form Name,Section Header,Field Type,Field Label,"Choices, Calculations, OR Slider Labels",Branching Logic (Show field only if...),Text Validation Type OR Show Slider Number';
const row = (name, type, { label = name, choices = '', branch = '' } = {}) => `${name},f,,${type},"${label}","${choices}","${branch}",`;
const roundTrip = (...rows) => parseCSV(fromFHIR(toFHIR(parseCSV([HEAD, ...rows].join('\n')), { issues: [] })));
const LONG = 'patient_body_weight_at_baseline_kg';

describe('REDCap variable names on export', () => {
  it('keeps a name longer than 26 characters that REDCap accepts, and what refers to it', () => {
    const [weight, note, double] = roundTrip(row(LONG, 'text'), row('note', 'text', { branch: `[${LONG}] > 90` }), row('double', 'calc', { choices: `[${LONG}]*2` }));
    expect(weight.variable).toBe(LONG);
    expect(note.branchingLogic).toBe(`[${LONG}] > 90`);
    expect(double.choices).toBe(`[${LONG}]*2`);
  });

  it('renames an invalid name everywhere it is referred to', () => {
    const [weight, note, double] = roundTrip(row('Weight_KG', 'text'), row('note', 'text', { label: 'You weigh [Weight_KG]', branch: '[Weight_KG] > 90' }), row('double', 'calc', { choices: '[Weight_KG]*2' }));
    expect(weight.variable).toBe('weight_kg');
    expect(note.branchingLogic).toBe('[weight_kg] > 90');
    expect(note.fieldLabel).toBe('You weigh [weight_kg]');
    expect(double.choices).toBe('[weight_kg]*2');
  });

  it('renames piping with a modifier or a hyphenated name', () => {
    const [a, b, note] = roundTrip(row('Weight_KG', 'text'), row('body-weight', 'text'), row('note', 'text', { label: '[Weight_KG:value] [body-weight] [1]', branch: '[Weight_KG:value] > 1' }));
    expect([a.variable, b.variable]).toEqual(['weight_kg', 'body_weight']);
    expect(note.fieldLabel).toBe('[weight_kg:value] [body_weight] [1]');
    expect(note.branchingLogic).toBe('[weight_kg:value] > 1');
  });

  it('leaves bracketed text alone', () => {
    const q = { item: [{ linkId: 'Yes', type: 'string', text: 'Yes' }, { linkId: 'b', type: 'choice', text: 'Choose [Yes]', answerOption: [{ valueCoding: { code: '1', display: 'Pick [Yes]' } }] }] };
    const [, built] = parseCSV(fromFHIR(q));
    expect([built.fieldLabel, built.choices]).toEqual(['Choose [Yes]', '1, Pick [Yes]']);
    const [, note] = roundTrip(row('Note', 'text'), row('b', 'text', { label: '[Note: see below]' }));
    expect(note.fieldLabel).toBe('[Note: see below]');
  });

  it('only warns on import about a name over 26 characters', () => {
    const severities = (name) => validateCSV(parseCSV([HEAD, row(name, 'text')].join('\n'))).map((i) => i.severity);
    expect(severities(LONG)).toEqual(['warning']);
    expect(severities('a'.repeat(101))).toEqual(['error']);
  });
});

describe('a setting cleared before the stored ones were read', () => {
  it('stays cleared after the merge', () => {
    const p = new SupabaseConfigProvider();
    p.set('fhirBaseUrl', null);
    p.set('nlmApiBaseUrl', 'https://new.example');
    expect((p.rebase({ fhirBaseUrl: 'https://old.example', sdcServerUrl: 'https://sdc.example' }), p.toJSON()))
      .toEqual({ nlmApiBaseUrl: 'https://new.example', sdcServerUrl: 'https://sdc.example' });
  });

  it('is no longer cleared once set again or reloaded', () => {
    const p = new SupabaseConfigProvider();
    p.set('fhirBaseUrl', null);
    p.set('fhirBaseUrl', 'https://again.example');
    p.rebase({});
    expect(p.get('fhirBaseUrl')).toBe('https://again.example');
    p.set('fhirBaseUrl', null);
    p.hydrate({});
    p.rebase({ fhirBaseUrl: 'https://old.example' });
    expect(p.get('fhirBaseUrl')).toBe('https://old.example');
  });
});
