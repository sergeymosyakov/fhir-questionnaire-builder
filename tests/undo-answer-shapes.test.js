// Which edits make undo drop a preview answer.
import { describe, it, expect } from 'vitest';
import { answerShapes, _unchanged } from '../js/ui/undo-redo.js';
import { subKey } from '../js/fhir/entries.js';

const choice = (option = {}, extra = {}) => [{ linkId: 'a', type: 'choice', answerOption: [{ valueCoding: { code: 'x', display: 'X' }, ...option }], ...extra }];
const shape = items => answerShapes(items).get('a');

describe('answerShapes', () => {
  it('ignores labels, translations and notes', () => {
    const translated = { _valueCoding: { _display: { extension: [{ url: 'http://hl7.org/fhir/StructureDefinition/translation' }] } } };
    expect(shape(choice(translated, { extension: [{ url: 'http://example.org/note', valueString: 'n' }] }))).toBe(shape(choice()));
  });

  it.each([
    ['the type', choice({}, { type: 'string' })],
    ['the options', choice({ valueCoding: { code: 'y' } })],
    ['the default', choice({}, { initial: [{ valueString: 'x' }] })],
  ])('sees a change of %s', (_name, items) => {
    expect(shape(items)).not.toBe(shape(choice()));
  });
});

describe('answers kept across undo', () => {
  it('leaves the sub-answers of a repeating question on their answer', () => {
    const rows = [];
    rows[1] = { dose: '2' };
    const shapes = new Map([['med', 's'], ['dose', 's']]);
    const kept = _unchanged({ med: ['a', 'b'], [subKey('med')]: rows }, shapes, shapes);
    expect(kept[subKey('med')][0]).toBeUndefined();
    expect(kept[subKey('med')][1]).toEqual({ dose: '2' });
  });
});
