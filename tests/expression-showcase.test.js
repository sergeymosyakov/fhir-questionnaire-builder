// The Expression Builder Showcase sample: every expression is built from blocks (none left as text), and the form gives the results it describes.
import { describe, it, expect, vi } from 'vitest';
import fs from 'node:fs';
import { loadFhirpath } from './helpers/fhirpath-node.js';

const _listeners = {};
globalThis.document = {
  dispatchEvent(e) { (_listeners[e.type] || []).forEach((fn) => fn(e)); },
  addEventListener(type, fn) { (_listeners[type] = _listeners[type] || []).push(fn); },
  removeEventListener(type, fn) { _listeners[type] = (_listeners[type] || []).filter((f) => f !== fn); },
};
vi.mock('../js/ui/toast.js', () => ({ showError: vi.fn(), showWarn: vi.fn(), showInfo: vi.fn() }));
vi.mock('../js/builder/index.js', () => ({ renderTree: vi.fn() }));
const { loadForm } = await import('../js/fhir/check/load-form.js');
const { createRunner } = await import('../js/fhir/check/scenario-runner.js');
const { parseExpression } = await import('../js/fhir/expr-builder/parse.js');
const { emit } = await import('../js/fhir/expr-builder/emit.js');
const { BlockKind } = await import('../js/fhir/expr-builder/model.js');
const { joinCodes } = await import('../js/fhir/checklist-codec.js');

const fp = loadFhirpath();
const text = fs.readFileSync('sampledata/expression-builder-showcase.fhir.json', 'utf8');
const sample = JSON.parse(text);

const expressions = [];
const walk = (items) => (items || []).forEach((it) => {
  for (const e of it.extension || []) if (e.valueExpression?.expression) expressions.push({ id: it.linkId, kind: e.url.split('-').pop(), text: e.valueExpression.expression });
  walk(it.item);
});
walk(sample.item);

describe('every expression of the showcase is built from blocks', () => {
  it('has calculations and a Show When rule', () => {
    expect(expressions.filter((e) => e.kind === 'calculatedExpression').length).toBeGreaterThanOrEqual(12);
    expect(expressions.some((e) => e.kind === 'enableWhenExpression')).toBe(true);
  });
  it.each(expressions.map((e) => [`${e.id} (${e.kind})`, e]))('%s opens as blocks and is written back unchanged', (_name, e) => {
    const block = parseExpression(e.text, fp);
    expect(block.kind).not.toBe(BlockKind.RAW);
    expect(emit(block)).toBe(e.text);
  });
});

describe('the form gives the results its design notes describe', () => {
  const form = loadForm(text);
  const runner = createRunner({ ...form, fp });
  const run = (answers) => runner.run(answers);
  const NEARLY = 'LA6571-9';
  const NOT_AT_ALL = 'LA6568-5';

  it('BMI, its category and the nutrition note', () => {
    expect(run({ 'weight-kg': 60, 'height-cm': 170 }).gave).toMatchObject({ bmi: '20.8', 'bmi-band': 'Healthy weight', 'bmi-note': null, summary: '20.8' });
    expect(run({ 'weight-kg': 50, 'height-cm': 180 }).gave).toMatchObject({ bmi: '15.4', 'bmi-band': 'Underweight' });
    expect(run({ 'weight-kg': 50, 'height-cm': 180 }).gave['bmi-note']).toContain('nutrition');
    expect(run({ 'weight-kg': 100, 'height-cm': 170 }).gave['bmi-band']).toBe('Obese');
  });

  it('keeps the kilograms above the goal only when they are not negative', () => {
    expect(run({ 'weight-kg': 80, 'goal-weight-kg': 70 }).gave['to-lose-kg']).toBe('10');
    expect(run({ 'weight-kg': 60, 'goal-weight-kg': 70 }).gave['to-lose-kg']).toBeNull();
  });

  it('the mood score is empty until every question is answered, then bands', () => {
    expect(run({ 'mood-1': NEARLY, 'mood-2': NEARLY }).gave['mood-total']).toBeNull();
    expect(run({ 'mood-1': NOT_AT_ALL, 'mood-2': NOT_AT_ALL, 'mood-3': 'LA6569-3' }).gave).toMatchObject({ 'mood-total': '1', 'mood-severity': 'Low' });
    expect(run({ 'mood-1': NEARLY, 'mood-2': NEARLY, 'mood-3': NEARLY }).gave).toMatchObject({ 'mood-total': '9', 'mood-severity': 'High' });
  });

  it('works the age out from the date of birth', () => {
    expect(run({ dob: '1980-01-02' }).gave.age).toBe(String(new Date().getFullYear() - 1980));
  });

  it('flags a sleep problem by the text of the question (the response the form evaluates carries it)', () => {
    expect(run({ 'mood-3': 'LA6569-3' }).gave['sleep-flag']).toBe('Sleep problem reported');
    expect(run({ 'mood-3': NOT_AT_ALL }).gave['sleep-flag']).toBeNull();
    expect(run({ 'mood-1': NEARLY }).gave['sleep-flag']).toBeNull(); // another question, whatever the answer
  });

  it('keeps the question text out of the response it hands on (a reference file saves it)', () => {
    const result = run({ 'mood-3': 'LA6569-3' });
    expect(result.gave['sleep-flag']).toBe('Sleep problem reported'); // the text was there to evaluate
    expect(JSON.stringify(result.qr)).not.toContain('"text"');
  });

  it('adds the risk points of the conditions that are met', () => {
    expect(run({ smoker: true, 'alcohol-units': 20, dob: '1940-06-15' }).gave['risk-points']).toBe('4'); // 65 or older for decades
    expect(run({ smoker: false, 'alcohol-units': 5, dob: '2000-01-01' }).gave['risk-points']).toBe('0');
  });

  it('lists and counts the symptoms without "none", each once', () => {
    const symptoms = joinCodes(['headache', 'fatigue', 'none', 'headache']);
    expect(run({ symptoms }).gave).toMatchObject({ 'symptom-list': 'headache, fatigue', 'symptom-count': '2' });
  });

  it('gives the date six months after the last visit', () => {
    expect(run({ 'last-visit': '2026-01-15' }).gave['next-checkup']).toBe('2026-07-15');
  });

  it('recommends a follow-up when at least two mood answers are "nearly every day" (the count of elements that meet a condition)', () => {
    expect(run({ 'mood-1': NEARLY, 'mood-2': NEARLY, 'mood-3': NOT_AT_ALL }).gave.referral).toBe('Suggest a follow-up visit');
    expect(run({ 'mood-1': NEARLY, 'mood-2': NOT_AT_ALL, 'mood-3': NOT_AT_ALL }).gave.referral).toBeNull();
  });

  describe('the follow-up note is asked when any element meets the condition, or the person smokes', () => {
    const asked = (answers) => 'followup-note' in run({ ...answers, 'followup-note': 'x' }).answers;
    it.each([
      ['nothing answered', {}, false],
      ['a mood question answered "nearly every day"', { 'mood-2': NEARLY }, true],
      ['a mood question answered less', { 'mood-2': 'LA6569-3' }, false],
      ['alcohol above 14', { 'alcohol-units': 20 }, true],
      ['alcohol at 14', { 'alcohol-units': 14 }, false],
      ['a smoker', { smoker: true }, true],
    ])('%s', (_name, answers, expected) => {
      expect(asked(answers)).toBe(expected);
    });
  });
});
