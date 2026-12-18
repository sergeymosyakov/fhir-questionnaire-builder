import { describe, it, expect } from 'vitest';
import { parseCSV } from '../js/fhir/converters/redcap/parse-csv.js';
import { toFHIR } from '../js/fhir/converters/redcap/to-fhir.js';
import { fromFHIR } from '../js/fhir/converters/redcap/from-fhir.js';

const H = 'Variable / Field Name,Form Name,Section Header,Field Type,Field Label,"Choices, Calculations, OR Slider Labels",Field Note,Text Validation Type OR Show Slider Number,Text Validation Min,Text Validation Max,Identifier?,Branching Logic (Show field only if...),Required Field?,Custom Alignment,Question Number (surveys only),Matrix Group Name,Matrix Ranking?,Field Annotation';
const row = (v, valid, min = '', max = '', branch = '') => `${v},f,,text,Label ${v},,,${valid},${min},${max},,${branch},,,,,,`;
const cycle = (...rows) => {
  const q = toFHIR(parseCSV([H, ...rows].join('\n')));
  return { q, back: parseCSV(fromFHIR(q)) };
};

describe('REDCap text validation type round trip', () => {
  it.each(['integer', 'number', 'number_1dp', 'number_2dp', 'date_ymd', 'date_mdy', 'date_dmy', 'datetime_ymd', 'datetime_dmy', 'time', 'email', 'phone', 'zipcode', 'alpha_only'])('%s survives', (type) => {
    const { back } = cycle(row('v', type));
    expect(back[0].textValidation).toBe(type);
  });

  it('survives together with a branching extension', () => {
    const { back } = cycle(row('a', 'integer'), row('b', 'email', '', '', '[a] = 1'));
    expect(back.find(r => r.variable === 'b').textValidation).toBe('email');
  });

  it('plain types add no extension to the FHIR item', () => {
    const { q } = cycle(row('v', 'integer'), row('w', 'date_ymd'));
    expect(JSON.stringify(q)).not.toContain('text-validation');
  });

  it('a recorded type is dropped when the item type was edited away from it', () => {
    const { q } = cycle(row('v', 'date_dmy'));
    const item = q.item[0].item[0];
    item.type = 'integer'; // edited in the builder
    const back = parseCSV(fromFHIR(q));
    expect(back[0].textValidation).toBe('integer');
  });

  it('an item whose only REDCap extension is the validation type still exports a branching added in the builder', () => {
    const { q } = cycle(row('a', 'integer'), row('b', 'email'));
    const item = q.item[0].item.find(i => i.linkId === 'b');
    item.enableWhen = [{ question: 'a', operator: '=', answerInteger: 1 }];
    const back = parseCSV(fromFHIR(q));
    expect(back.find(r => r.variable === 'b').branchingLogic).toContain('[a]');
    expect(back.find(r => r.variable === 'b').textValidation).toBe('email');
  });
});
