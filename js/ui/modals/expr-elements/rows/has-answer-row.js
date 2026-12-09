// "has an answer" / "has no answer" for the element.
import { registerElementRow, ElementRow } from '../element-row.js';
import { exists, BlockKind } from '../../../../fhir/expr-builder/model.js';
import { elementAnswer, ELEMENT_ANSWER } from '../../../../fhir/expr-builder/blocks/index.js';

export class HasAnswerRow extends ElementRow {
  static id = 'has-answer';
  static label = 'has an answer';

  static fromBlock(block) {
    return block.kind === BlockKind.EXISTS && block.target?.kind === ELEMENT_ANSWER ? new HasAnswerRow(block.negate) : null;
  }

  static create() { return new HasAnswerRow(false); }

  constructor(negate) {
    super();
    this.negate = negate;
  }

  toBlock() { return exists(elementAnswer(), this.negate); }

  render(host, { notify }) {
    host.append(this.pick([{ value: 'has', label: 'has an answer' }, { value: 'none', label: 'has no answer' }], this.negate ? 'none' : 'has', 'eb-el-has', 'Has an answer', (v) => { this.negate = v === 'none'; notify(); }));
  }
}

registerElementRow(HasAnswerRow);
