// @vitest-environment jsdom
// Constraints, initial expressions and hidden questions reach the XLSForm file and come back unchanged.
import { describe, it, expect } from 'vitest';
import { toSheets, fromFHIR } from '../js/fhir/converters/xlsform/from-fhir.js';
import { toFHIR } from '../js/fhir/converters/xlsform/to-fhir.js';
import { parseXlsform } from '../js/fhir/converters/xlsform/parse.js';
import { rowsToObjects } from '../js/fhir/converters/xlsform/xlsx.js';
import { FHIR } from '../js/fhir/urls/fhir.js';
import { loadFhirpath } from './helpers/fhirpath-node.js';

const fp = loadFhirpath();
const answer = (id) => `%resource.repeat(item).where(linkId='${id}').answer`;
const rule = (key, severity, expression) => ({ url: FHIR.constraint, extension: [{ url: 'key', valueId: key }, { url: 'severity', valueCode: severity }, { url: 'expression', valueString: expression }, { url: 'human', valueString: key }] });
const initial = (expression, language = 'text/fhirpath') => ({ url: FHIR.initialExpression, valueExpression: { language, expression } });
const hidden = { url: FHIR.hidden, valueBoolean: true };
const form = (...item) => ({ resourceType: 'Questionnaire', status: 'draft', item: [{ linkId: 'n', text: 'N', type: 'integer' }, ...item] });
const row = (q, name) => rowsToObjects(toSheets(q, { fhirpath: fp }).survey).rows.find((r) => r.name === name);
const trip = (q) => toFHIR(parseXlsform(fromFHIR(q, { fhirpath: fp })));
const extensionsOf = (q, id) => q.item.find((i) => i.linkId === id).extension.filter((e) => !e.url.includes('xlsform'));

describe('FHIRPath constraints', () => {
  const extension = [rule('low', 'error', `${answer('a')}.valueInteger >= 3`), rule('odd', 'warning', `${answer('a')}.valueInteger < 9`), { url: FHIR.minValue, valueInteger: 1 }];
  const q = form({ linkId: 'a', text: 'A', type: 'integer', extension });

  it('the blocking rule and the limit are the constraint; a warning rule is not', () => {
    const made = row(q, 'a');
    expect(made.constraint).toContain('. >= 3');
    expect(made.constraint).toContain('. >= 1');
    expect(made.constraint).not.toContain('< 9');
    expect(made.constraint_message).toBe('low');
  });
  it('come back as they were', () => {
    expect(extensionsOf(trip(q), 'a')).toEqual(extension);
  });
});

describe('initial expressions', () => {
  it.each([
    ['a read-only question computes it', true, 'calculation'],
    ['an editable question starts with it', false, 'default'],
  ])('%s', (_, readOnly, column) => {
    const q = form({ linkId: 'a', text: 'A', type: 'integer', readOnly, extension: [initial(`${answer('n')}.valueInteger + 1`)] });
    expect(row(q, 'a')[column]).toContain('${n}');
    const back = trip(q);
    expect(extensionsOf(back, 'a')).toEqual(q.item[1].extension);
    expect(!!back.item[1].readOnly).toBe(readOnly);
  });
  it('one ODK cannot run is kept for the import back', () => {
    const q = form({ linkId: 'a', text: 'A', type: 'integer', extension: [initial('AgeInMonths', 'text/cql-identifier')] });
    expect(row(q, 'a').default || '').toBe('');
    expect(extensionsOf(trip(q), 'a')).toEqual(q.item[1].extension);
  });
});

describe('hidden questions and groups', () => {
  it.each(['string', 'boolean', 'integer', 'date'])('a hidden %s question is a hidden row and keeps its type', (type) => {
    const q = form({ linkId: 'a', text: 'A', type, extension: [hidden] });
    expect(row(q, 'a').type).toBe('hidden');
    const back = trip(q).item[1];
    expect(back.type).toBe(type);
    expect(extensionsOf(trip(q), 'a')).toEqual([hidden]);
  });
  it('a hidden group is hidden again after the import', () => {
    const q = form({ linkId: 'g', text: 'G', type: 'group', extension: [hidden], item: [{ linkId: 'c', text: 'C', type: 'string' }] });
    expect(extensionsOf(trip(q), 'g')).toEqual([hidden]);
  });
});
