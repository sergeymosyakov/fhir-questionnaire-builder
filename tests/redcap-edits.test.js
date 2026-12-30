// REDCap export after edits in the builder: what was changed is written, not what was imported.
import { describe, it, expect } from 'vitest';

import { loadFhirpath } from './helpers/fhirpath-node.js';

loadFhirpath();
globalThis.document = globalThis.document || { addEventListener: () => {} };

import { parseCSV } from '../js/fhir/converters/redcap/parse-csv.js';
import { toFHIR } from '../js/fhir/converters/redcap/to-fhir.js';
import { fromFHIR } from '../js/fhir/converters/redcap/from-fhir.js';
import { REDCapCompatValidator } from '../js/fhir/validators/redcap-compat.js';
import { FHIR } from '../js/fhir/urls/fhir.js';

const HEAD = 'Variable / Field Name,Form Name,Section Header,Field Type,Field Label,"Choices, Calculations, OR Slider Labels",Text Validation Type OR Show Slider Number,Branching Logic (Show field only if...)';
const CSV = [HEAD,
  'a,intake,Body,text,A,,integer,',
  'b,intake,,text,B,,,[a] > 1',
  'c,intake,,text,C,,,datediff([a]) > 1',
  'd,intake,,calc,D,[a] * 2,,',
  'e,intake,,calc,E,"datediff([a], today, \'y\')",,',
].join('\n');
const load = () => toFHIR(parseCSV(CSV), {});
const find = (items, id) => { for (const i of items || []) { if (i.linkId === id) return i; const f = find(i.item, id); if (f) return f; } };
const out = (q) => Object.fromEntries(parseCSV(fromFHIR(q)).map((r) => [r.variable, r]));
const issues = async (q) => (await new REDCapCompatValidator()._run(q, [], {})).map((i) => `${i.nodeId}: ${i.message}`);
const when = (n) => [{ question: 'a', operator: '>', answerDecimal: n }];
const calc = (q, id) => find(q.item, id).extension.find((e) => e.url === FHIR.calculatedExpression);

describe('REDCap export of an edited import', () => {
  it('writes the imported logic, formulas and names while nothing changed', async () => {
    const r = out(load());
    expect([r.b.branchingLogic, r.c.branchingLogic, r.d.choices, r.e.fieldType]).toEqual(['[a] > 1', 'datediff([a]) > 1', '[a] * 2', 'calc']);
    expect(r.e.choices).toBe("datediff([a], today, 'y')");
    expect([r.a.form, r.a.sectionHeader]).toEqual(['intake', 'Body']);
    expect(await issues(load())).toEqual([]);
  });
  it('writes a changed or removed condition', () => {
    const q = load();
    find(q.item, 'b').enableWhen = when(5);
    expect(out(q).b.branchingLogic).toBe('[a] > 5');
    delete find(q.item, 'b').enableWhen;
    expect(out(q).b.branchingLogic).toBe('');
  });
  it('replaces never-applied logic with conditions made in the builder, and says so', async () => {
    const q = load();
    find(q.item, 'c').enableWhen = when(5);
    expect(out(q).c.branchingLogic).toBe('[a] > 5');
    expect((await issues(q)).join()).toMatch(/c: .*replaced/);
  });
  it('writes a changed formula, names one REDCap cannot say, and a removed one is no calc', async () => {
    const q = load();
    calc(q, 'd').valueExpression.expression = '1 + 1';
    expect(out(q).d.choices).toBe('1 + 1');
    calc(q, 'd').valueExpression.expression = '%patient.age';
    expect([out(q).d.fieldType, out(q).d.choices]).toEqual(['text', '']);
    expect((await issues(q)).join()).toMatch(/d: .*filled in by hand: %patient\.age/);
    find(q.item, 'd').extension = find(q.item, 'd').extension.filter((e) => e.url !== FHIR.calculatedExpression);
    expect(out(q).d.fieldType).toBe('text');
  });
  it('writes renamed forms and sections', () => {
    const q = load();
    q.item[0].text = 'visit';
    q.item[0].item[0].text = 'Vitals';
    const r = out(q);
    expect([r.a.form, r.a.sectionHeader]).toEqual(['visit', 'Vitals']);
  });
  it('writes a date condition with its date', () => {
    const q = load();
    find(q.item, 'b').enableWhen = [{ question: 'a', operator: '>', answerDate: '2020-01-01' }];
    expect(out(q).b.branchingLogic).toBe("[a] > '2020-01-01'");
  });
  it('rewrites an option condition when its question changes between radio and checkbox', () => {
    const csv = `${HEAD}\nr,f,,radio,R,"1, One | 2, Two",,\nk,f,,checkbox,K,"1, One | 2, Two",,\nx,f,,text,X,,,[r] = '1'\ny,f,,text,Y,,,[k(1)] = '1'`;
    const q = toFHIR(parseCSV(csv), {});
    expect([out(q).x.branchingLogic, out(q).y.branchingLogic]).toEqual(["[r] = '1'", "[k(1)] = '1'"]);
    find(q.item, 'r').repeats = true;
    delete find(q.item, 'k').repeats;
    expect([out(q).x.branchingLogic, out(q).y.branchingLogic]).toEqual(["[r(1)] = '1'", "[k] = '1'"]);
  });
  it('writes no condition it cannot say, and says so', async () => {
    const q = load();
    find(q.item, 'b').enableWhen = [{ question: 'a', operator: '=', answerQuantity: { value: 1 } }];
    expect(out(q).b.branchingLogic).toBe('[a] = 1');
    find(q.item, 'b').enableWhen = [{ question: 'a', operator: '=', answerAttachment: {} }];
    expect(out(q).b.branchingLogic).toBe('');
    expect((await issues(q)).join()).toMatch(/b: .*show-when condition/);
  });
  it('a formula that never became FHIRPath leaves with a change of type', () => {
    const q = load();
    find(q.item, 'e').type = 'integer';
    expect(out(q).e.fieldType).toBe('text');
  });
  it('says so when such a formula is left out; a dropdown that repeats is a checkbox', async () => {
    const q = load();
    find(q.item, 'e').type = 'integer';
    Object.assign(find(q.item, 'a'), { type: 'choice', repeats: true, answerOption: [{ valueCoding: { code: '1', display: 'One' } }], extension: [{ url: FHIR.itemControl, valueCodeableConcept: { coding: [{ code: 'drop-down' }] } }] });
    const all = (await issues(q)).join('\n');
    expect(all).toMatch(/e: .*formula is not written/);
    expect(all).toMatch(/a: .*does not use .*the control/);
    expect(out(q).a.fieldType).toBe('checkbox');
  });
  it('reports a value set, a reference and option scores on an imported field', async () => {
    const q = load();
    const a = find(q.item, 'b');
    Object.assign(a, { type: 'choice', answerValueSet: 'http://vs', answerOption: undefined });
    find(q.item, 'd').type = 'reference';
    Object.assign(find(q.item, 'a'), { type: 'choice', answerOption: [{ valueCoding: { code: '1' }, extension: [{ url: 'http://x' }] }] });
    const all = (await issues(q)).join('\n');
    expect(all).toMatch(/b: .*answerValueSet/);
    expect(all).toMatch(/d: .*reference/);
    expect(all).toMatch(/a: .*scores/);
  });
  it('writes a choice with a free answer as a field with an option for it', () => {
    const q = load();
    Object.assign(find(q.item, 'a'), { type: 'open-choice' });
    expect([out(q).a.fieldType, out(q).a.choices, out(q).a_other.branchingLogic]).toEqual(['radio', 'other, Other', "[a] = 'other'"]);
    find(q.item, 'a').extension = [{ url: FHIR.itemControl, valueCodeableConcept: { coding: [{ code: 'drop-down' }] } }];
    expect(out(q).a.fieldType).toBe('dropdown');
  });
  it('names what it does not write, on imported questions too', async () => {
    const q = load();
    Object.assign(find(q.item, 'a'), { readOnly: true, initial: [{ valueInteger: 1 }], maxLength: 3 });
    find(q.item, 'a').extension = [{ url: FHIR.hidden, valueBoolean: true }];
    q.item[0].enableWhen = when(1);
    q.publisher = 'P';
    const all = (await issues(q)).join('\n');
    expect(all).toMatch(/a: .*the maximum length/); // a number has no @CHARLIMIT
    expect(all).not.toMatch(/a: .*(hidden flag|read-only|initial value)/);
    expect(out(q).a.annotation.replace(/ @FHIR-(ITEM|FORM|GROUP)="[^"]*"/g, '')).toBe('@HIDDEN @READONLY @DEFAULT="1"');
    expect(all).not.toMatch(/intake: /);
    expect(out(q).a.branchingLogic).toBe('[a] > 1');
    expect(all).toMatch(/publisher/);
  });
});
