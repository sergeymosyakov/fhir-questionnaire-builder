// Which edits make undo drop a preview answer.
import { describe, it, expect } from 'vitest';
import { answerShapes } from '../js/ui/undo-redo.js';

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
