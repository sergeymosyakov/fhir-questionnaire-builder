import { describe, it, expect } from 'vitest';
import { importQRAnswers } from '../js/fhir/qr-import.js';

const tree = [{ id: 'a', children: [] }, { id: 'c', children: [] }];
const qr = (item) => ({ resourceType: 'QuestionnaireResponse', status: 'completed', item });
const load = (item) => { const values = {}; importQRAnswers(qr(item), values, tree); return values; };

describe('importQRAnswers', () => {
  it('two items with the same linkId add up instead of the later one replacing the earlier', () => {
    expect(load([
      { linkId: 'a', answer: [{ valueString: 'one' }] },
      { linkId: 'a', answer: [{ valueString: 'two' }] },
    ])).toEqual({ a: ['one', 'two'] });
  });

  it('a coding with a code keeps using the code', () => {
    expect(load([{ linkId: 'c', answer: [{ valueCoding: { code: 'm', display: 'Mild' } }] }])).toEqual({ c: ['m'] });
  });

  it('reports an answer whose coding has only a display, instead of dropping it silently', () => {
    const values = {};
    const result = importQRAnswers(qr([{ linkId: 'c', answer: [{ valueCoding: { display: 'Mild' } }] }]), values, tree);
    expect(values).toEqual({});
    expect(result.skipped).toEqual(['c']);
  });

  it('reports nothing for ordinary answers', () => {
    const result = importQRAnswers(qr([{ linkId: 'c', answer: [{ valueCoding: { code: 'm' } }] }]), {}, tree);
    expect(result.skipped).toEqual([]);
  });
});
