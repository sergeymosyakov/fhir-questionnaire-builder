// @vitest-environment jsdom
// Which formulas a paste asks to review: those that depend on how many elements there are, not one about a named question.
import { describe, it, expect } from 'vitest';
import { CopyPaste } from '../js/ui/copy-paste.js';

const found = (expression) => new CopyPaste()._detectStructural([{ id: 'x', _calculatedExpr: expression }]).length === 1;

describe('formulas to review after a paste', () => {
  it.each(["%resource.descendants().where(linkId='a').answer.valueString.first()", "%resource.descendants().where(linkId in ('a' | 'b')).answer.exists()", "%resource.descendants().where(linkId.exists()).where(linkId = 'a').exists()"])('not %s', (e) => expect(found(e)).toBe(false));
  it.each(["%resource.descendants().where(linkId.startsWith('phq')).answer.valueInteger.sum()", "%resource.descendants().where(linkId != 'total').answer.first()", '%resource.descendants().answer.first()', '%resource.descendants().where(answer.exists()).exists()', "%resource.descendants().where(linkIdOther='a').exists()", "%resource.descendants().where(linkId='a').answer.count()"])('%s', (e) => expect(found(e)).toBe(true));
});
