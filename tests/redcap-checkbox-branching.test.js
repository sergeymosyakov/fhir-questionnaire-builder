// REDCap branching on one checkbox option: [field(3)] = '1'.
import { describe, it, expect } from 'vitest';
import { branchingToEnableWhen, enableWhenToBranching } from '../js/fhir/converters/redcap/branching-logic.js';
import { parseCSV } from '../js/fhir/converters/redcap/parse-csv.js';
import { toFHIR } from '../js/fhir/converters/redcap/to-fhir.js';
import { fromFHIR } from '../js/fhir/converters/redcap/from-fhir.js';

const H = 'Variable / Field Name,Form Name,Section Header,Field Type,Field Label,"Choices, Calculations, OR Slider Labels",Field Note,Text Validation Type OR Show Slider Number,Text Validation Min,Text Validation Max,Identifier?,Branching Logic (Show field only if...),Required Field?,Custom Alignment,Question Number (surveys only),Matrix Group Name,Matrix Ranking?,Field Annotation';
const row = (v, type, label, choices, branch) => [v, 'f', '', type, label, `"${choices}"`, '', '', '', '', '', `"${branch}"`, '', '', '', '', '', ''].join(',');
const csv = [H, row('sym', 'checkbox', 'Symptoms', '1, Fever | 3, Cough', ''), row('detail', 'text', 'Detail', '', "[sym(3)] = '1'")].join('\n');

describe('checkbox option branching', () => {
  it('a ticked option becomes an enableWhen on the checkbox item', () => {
    expect(branchingToEnableWhen("[sym(3)] = '1'")).toEqual({
      enableWhen: [{ question: 'sym', operator: '=', answerCoding: { code: '3' } }], enableBehavior: 'all',
    });
    expect(branchingToEnableWhen("[sym(3)] <> '0'").enableWhen[0].answerCoding.code).toBe('3');
  });
  it('an unticked option has no enableWhen form', () => {
    expect(branchingToEnableWhen("[sym(3)] = '0'")).toBeNull();
    expect(branchingToEnableWhen("[sym(3)] <> '1'")).toBeNull();
  });
  it('combines with other clauses', () => {
    const r = branchingToEnableWhen("[sym(1)] = '1' OR [sym(3)] = '1'");
    expect(r.enableBehavior).toBe('any');
    expect(r.enableWhen.map(e => e.answerCoding.code)).toEqual(['1', '3']);
  });
  it('a repeating choice shown as a drop-down is a checkbox on export: a dropdown takes one answer', () => {
    const ctrl = [{ url: 'http://hl7.org/fhir/StructureDefinition/questionnaire-itemControl', valueCodeableConcept: { coding: [{ code: 'drop-down' }] } }];
    const choice = [{ valueCoding: { code: '3', display: 'Cough' } }];
    const q = (extension) => ({ resourceType: 'Questionnaire', item: [{ linkId: 'f', type: 'group', item: [
      { linkId: 'sym', type: 'choice', text: 'S', repeats: true, extension, answerOption: choice },
      { linkId: 'detail', type: 'string', text: 'D', enableWhen: [{ question: 'sym', operator: '=', answerCoding: { code: '3' } }] },
    ] }] });
    expect(fromFHIR(q([]))).toContain("[sym(3)] = '1'");
    expect(fromFHIR(q(ctrl))).toContain("[sym(3)] = '1'");
  });
  it('survives CSV -> FHIR -> CSV', () => {
    const q = toFHIR(parseCSV(csv));
    const ew = q.item[0].item.find(i => i.linkId === 'detail').enableWhen;
    expect(ew).toEqual([{ question: 'sym', operator: '=', answerCoding: { code: '3' } }]);
    expect(fromFHIR(q)).toContain("[sym(3)] = '1'");
  });
});

describe('answered / not answered branching', () => {
  it("[q] <> '' is exists true, [q] = '' is exists false", () => {
    expect(branchingToEnableWhen("[q] <> ''").enableWhen).toEqual([{ question: 'q', operator: 'exists', answerBoolean: true }]);
    expect(branchingToEnableWhen("[q] = ''").enableWhen).toEqual([{ question: 'q', operator: 'exists', answerBoolean: false }]);
  });
  it('exports exists back to the same form', () => {
    expect(enableWhenToBranching([{ question: 'q', operator: 'exists', answerBoolean: true }], 'all')).toBe("[q] <> ''");
    expect(enableWhenToBranching([{ question: 'q', operator: 'exists', answerBoolean: false }], 'all')).toBe("[q] = ''");
  });
  it('accepts double quotes, no spaces and !=', () => {
    expect(branchingToEnableWhen('[q] = ""').enableWhen[0].answerBoolean).toBe(false);
    expect(branchingToEnableWhen("[q]<>''").enableWhen[0].answerBoolean).toBe(true);
    expect(branchingToEnableWhen("[q] != ''").enableWhen[0].answerBoolean).toBe(true);
  });
  it('an empty-value test on a checkbox option has no enableWhen form', () => {
    expect(branchingToEnableWhen("[sym(3)] = ''")).toBeNull();
  });
  it('mixes with other clauses', () => {
    const r = branchingToEnableWhen("[a] <> '' AND [b] = '2'");
    expect(r.enableWhen.map(e => e.operator)).toEqual(['exists', '=']);
  });
});
