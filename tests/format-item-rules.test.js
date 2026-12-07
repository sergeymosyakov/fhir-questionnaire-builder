// What each FHIR version does with display category and slider step: the registered item rules, on the exported item and as a warning for the author.
import { describe, it, expect } from 'vitest';
import { itemRules } from '../js/fhir/formats/item-rule.js';
import '../js/fhir/formats/rules/index.js';
import { validateTree } from '../js/fhir/validate.js';
import { FHIR } from '../js/fhir/urls/fhir.js';

const category = { url: FHIR.displayCategory, valueCodeableConcept: { coding: [{ code: 'instructions' }] } };
const step = (v) => ({ url: FHIR.sliderStepValue, [Number.isInteger(v) ? 'valueInteger' : 'valueDecimal']: v });
const questionnaire = (type, extension) => ({ item: [{ linkId: 'a', type, extension }] });
const exported = (version, type, extension) => itemRules.enforce(questionnaire(type, extension), version).item[0];
const has = (item, url) => (item.extension || []).some((e) => e.url === url);

describe('displayCategory by version', () => {
  it('R4 drops it from a display item and keeps it elsewhere', () => {
    expect(has(exported('R4', 'display', [category]), FHIR.displayCategory)).toBe(false);
    expect(has(exported('R4', 'group', [category]), FHIR.displayCategory)).toBe(true);
  });
  it('R4B keeps it only on a display item', () => {
    expect(has(exported('R4B', 'display', [category]), FHIR.displayCategory)).toBe(true);
    expect(has(exported('R4B', 'group', [category]), FHIR.displayCategory)).toBe(false);
  });
  it('R5 keeps it everywhere', () => {
    expect(has(exported('R5', 'display', [category]), FHIR.displayCategory)).toBe(true);
    expect(has(exported('R5', 'group', [category]), FHIR.displayCategory)).toBe(true);
  });
  it('warns exactly where the export drops it', () => {
    const onDisplay = { itemType: 'display', _displayCategory: 'help' };
    const onGroup = { itemType: 'group', _displayCategory: 'help' };
    expect(itemRules.warnings(onDisplay, 'R4')).toHaveLength(1);
    expect(itemRules.warnings(onGroup, 'R4')).toHaveLength(0);
    expect(itemRules.warnings(onDisplay, 'R4B')).toHaveLength(0);
    expect(itemRules.warnings(onGroup, 'R4B')).toHaveLength(1);
    expect(itemRules.warnings(onDisplay, 'R5')).toHaveLength(0);
    expect(itemRules.warnings(onGroup, 'R5')).toHaveLength(0);
  });
});

describe('sliderStepValue by version', () => {
  it.each(['R4', 'R4B', 'R5'])('%s rounds a decimal step to a whole number, never zero', (version) => {
    expect(exported(version, 'integer', [step(0.4)]).extension).toEqual([step(1)]);
    expect(exported(version, 'integer', [step(2.6)]).extension).toEqual([step(3)]);
  });
  it('R4 and R4B drop the step from an item that is not an integer', () => {
    for (const version of ['R4', 'R4B']) expect(has(exported(version, 'decimal', [step(1)]), FHIR.sliderStepValue)).toBe(false);
    expect(has(exported('R4', 'integer', [step(1)]), FHIR.sliderStepValue)).toBe(true);
  });
  it('R5 keeps the step on any item', () => {
    expect(has(exported('R5', 'decimal', [step(1)]), FHIR.sliderStepValue)).toBe(true);
  });
  it('warns once about what the export does with a decimal step', () => {
    const onDecimal = { itemType: 'decimal', _sliderStep: 0.5 };
    const onInteger = { itemType: 'integer', _sliderStep: 0.5 };
    expect(itemRules.warnings(onDecimal, 'R5')).toEqual([expect.stringContaining('rounded to 1')]);
    expect(itemRules.warnings(onDecimal, 'R4')).toEqual([expect.stringContaining('omitted from the export')]);
    expect(itemRules.warnings(onInteger, 'R4')).toEqual([expect.stringContaining('rounded to 1')]);
    expect(itemRules.warnings({ itemType: 'integer', _sliderStep: 2 }, 'R4')).toHaveLength(0);
  });
  it('leaves items without these extensions alone', () => {
    expect(exported('R4', 'string', undefined)).toEqual({ linkId: 'a', type: 'string' });
  });
});

describe('the validator warns by the version of the questionnaire', () => {
  const tree = [{ id: 'd1', type: 'item', title: 'Info', itemType: 'display', _displayCategory: 'help' }];
  const warned = (fhirTarget) => validateTree(tree, {}, { fhirTarget }).some((i) => i.message.includes('questionnaire-displayCategory'));
  it('R4 warns, R5 does not, and no version means R4', () => {
    expect(warned('R4')).toBe(true);
    expect(warned('R5')).toBe(false);
    expect(validateTree(tree, {}, null).some((i) => i.message.includes('questionnaire-displayCategory'))).toBe(true);
  });
});
