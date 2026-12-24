// REDCap action tags and field notes, both ways.
import { describe, it, expect } from 'vitest';
import { parseCSV } from '../js/fhir/converters/redcap/parse-csv.js';
import { toFHIR } from '../js/fhir/converters/redcap/to-fhir.js';
import { fromFHIR } from '../js/fhir/converters/redcap/from-fhir.js';
import { scanTags } from '../js/fhir/converters/redcap/action-tags.js';
import { FHIR } from '../js/fhir/urls/fhir.js';

const HEAD = 'Variable / Field Name,Form Name,Field Type,Field Label,"Choices, Calculations, OR Slider Labels",Text Validation Type OR Show Slider Number,Field Note,Field Annotation';
const cell = (s) => `"${s.replace(/"/g, '""')}"`;
const load = (...rows) => toFHIR(parseCSV([HEAD, ...rows.map(([name, type, annotation = '', choices = '', validation = '', note = '']) => [name, 'f', type, name, cell(choices), validation, cell(note), cell(annotation)].join(','))].join('\n')), {});
const find = (items, id) => { for (const i of items || []) { if (i.linkId === id) return i; const f = find(i.item, id); if (f) return f; } };
const rows = (q) => Object.fromEntries(parseCSV(fromFHIR(q)).map((r) => [r.variable, r]));
const hidden = (item) => item.extension.some((e) => e.url === FHIR.hidden);

describe('REDCap action tags', () => {
  it('reads the tags at the top level of an annotation', () => {
    const tags = scanTags('@HIDDEN-SURVEY it\'s a note @IF([a]="1", @HIDDEN, "") @DEFAULT = "x y" @CHARLIMIT=5');
    expect(tags.map((t) => [t.name, t.value])).toEqual([['HIDDEN-SURVEY', null], ['IF', null], ['DEFAULT', 'x y'], ['CHARLIMIT', '5']]);
  });
  it('turns them into settings of the question', () => {
    const q = load(['a', 'text', '@HIDDEN @READONLY @CHARLIMIT=10 @DEFAULT="hi"'], ['d', 'text', '@TODAY', '', 'date_ymd'],
      ['c', 'checkbox', "@DEFAULT='1,3'", '1, One | 2, Two | 3, Three'], ['y', 'yesno', '@DEFAULT="0"'], ['n', 'text', '@DEFAULT="7"', '', 'integer']);
    const a = find(q.item, 'a');
    expect([hidden(a), a.readOnly, a.maxLength, a.initial]).toEqual([true, true, 10, [{ valueString: 'hi' }]]);
    expect(find(q.item, 'd').extension.find((e) => e.url === FHIR.initialExpression).valueExpression.expression).toBe('today()');
    expect(find(q.item, 'c').answerOption.map((o) => !!o.initialSelected)).toEqual([true, false, true]);
    expect([find(q.item, 'y').initial, find(q.item, 'n').initial]).toEqual([[{ valueBoolean: false }], [{ valueInteger: 7 }]]);
  });
  it('writes an untouched annotation as it was, also the parts it does not read', () => {
    const notes = ['@HIDDEN-SURVEY @IF([a]="1", @HIDDEN, "")', "free text  @DEFAULT='x' @READONLY", '@DEFAULT="not a number"'];
    const q = load(['a', 'text', notes[0]], ['b', 'text', notes[1]], ['c', 'text', notes[2], '', 'integer']);
    expect([rows(q).a.annotation, rows(q).b.annotation, rows(q).c.annotation]).toEqual(notes);
  });
  it('keeps @READONLY on a calculation', () => {
    const q = load(['a', 'calc', '@READONLY', '1 + 1']);
    expect(rows(q).a.annotation).toBe('@READONLY');
  });
  it('follows the builder: changed, removed and added settings', () => {
    const q = load(['a', 'text', '@HIDDEN note @DEFAULT="old" @CHARLIMIT=10'], ['b', 'text']);
    const a = find(q.item, 'a');
    a.extension = a.extension.filter((e) => e.url !== FHIR.hidden);
    a.initial = [{ valueString: 'new' }];
    delete a.maxLength;
    Object.assign(find(q.item, 'b'), { readOnly: true, maxLength: 3 });
    expect(rows(q).a.annotation).toBe('note @DEFAULT="new"');
    expect(rows(q).b.annotation).toBe('@READONLY @CHARLIMIT=3');
  });
  it('keeps tags of a questionnaire stored before they were applied', () => {
    const q = load(['a', 'text', '@HIDDEN @READONLY']);
    const a = find(q.item, 'a');
    a.extension = a.extension.filter((e) => e.url.endsWith('annotation'));
    delete a.readOnly;
    expect(rows(q).a.annotation).toBe('@HIDDEN @READONLY');
  });
});

describe('REDCap action tags: what is only kept', () => {
  it('a piped default, one over the limit, and a date with time', () => {
    const q = load(['a', 'text', '@DEFAULT="[b]"'], ['b', 'text', '@DEFAULT="abcdef" @CHARLIMIT=3'], ['c', 'text', '@DEFAULT="2020-01-01 10:00"', '', 'datetime_ymd']);
    expect(['a', 'b', 'c'].map((id) => find(q.item, id).initial)).toEqual([undefined, undefined, undefined]);
    expect(rows(q).a.annotation).toBe('@DEFAULT="[b]"');
  });
  it('a time is read and written the REDCap way', () => {
    const q = load(['a', 'text', '@DEFAULT="10:00"', '', 'time']);
    expect(find(q.item, 'a').initial).toEqual([{ valueTime: '10:00:00' }]);
    find(q.item, 'a').initial = [{ valueTime: '11:30:00' }];
    expect(rows(q).a.annotation).toBe('@DEFAULT="11:30"');
  });
  it('@READONLY on a required question with no value, but not on one that has a value', () => {
    const q = toFHIR(parseCSV([`${HEAD},Required Field?`, 'a,f,text,A,,,,@READONLY,y', 'b,f,text,B,,,,@READONLY @DEFAULT="x",y'].join('\n')), {});
    expect([find(q.item, 'a').readOnly, find(q.item, 'b').readOnly]).toEqual([undefined, true]);
    expect(rows(q).a.annotation).toBe('@READONLY');
  });
  it('apostrophes and brackets in free text hide no tag', () => {
    expect(scanTags("(patient's choice) @HIDDEN (unclosed @READONLY").map((t) => t.name)).toEqual(['HIDDEN', 'READONLY']);
    expect(scanTags(`@IF([a]="(", @HIDDEN, '') @READONLY`).map((t) => t.name)).toEqual(['IF', 'READONLY']);
  });
  it('reads no tag among the arguments of @IF', () => {
    for (const note of ["@IF ([a]='1', @HIDDEN, '')", "@IF([a]<>')', @HIDDEN, '') @READONLY"]) expect(scanTags(note).map((t) => t.name)).not.toContain('HIDDEN');
  });
  it('writes no default longer than the limit', () => {
    const q = load(['a', 'text', '@CHARLIMIT=3']);
    find(q.item, 'a').initial = [{ valueString: 'abcdef' }];
    expect(rows(q).a.annotation).toBe('@CHARLIMIT=3');
  });
  it('removes every copy of a tag taken out in the builder', () => {
    const q = load(['a', 'text', '@HIDDEN x @HIDDEN']);
    const a = find(q.item, 'a');
    a.extension = a.extension.filter((e) => e.url !== FHIR.hidden);
    expect(rows(q).a.annotation).toBe('x');
  });
  it('a help text with a condition of its own stays a field', () => {
    const q = load(['a', 'text', '', '', '', 'Read me']);
    find(q.item, 'a').item[0].enableWhen = [{ question: 'a', operator: 'exists', answerBoolean: true }];
    expect(Object.keys(rows(q))).toEqual(['a', 'a_help']); // "a-help" is not a REDCap name
    expect(rows(q).a.fieldNote).toBe('');
  });
});

describe('REDCap field note', () => {
  it('is the help text, both ways', () => {
    const q = load(['a', 'text', '', '', '', 'Read me']);
    const a = find(q.item, 'a');
    expect(a.item.map((c) => [c.linkId, c.type, c.text])).toEqual([['a-help', 'display', 'Read me']]);
    expect(rows(q)).toHaveProperty('a');
    expect(Object.keys(rows(q))).toEqual(['a']);
    expect(rows(q).a.fieldNote).toBe('Read me');
    a.item[0].text = 'Changed';
    expect(rows(q).a.fieldNote).toBe('Changed');
    delete a.item;
    expect(rows(q).a.fieldNote).toBe('');
  });
});
