// "an answer (text | whole number | number | yes/no | choice code)  <op>  <value>": any answer of the element meets the test.
import { registerElementRow, ElementRow } from '../element-row.js';
import { literal } from '../../../../fhir/expr-builder/model.js';
import { numberText } from '../../../../fhir/expr-builder/emit.js';
import { elementAnswerIs, ELEMENT_ANSWER_IS, ANSWER_VALUES, ANSWER_TYPE_WORDS } from '../../../../fhir/expr-builder/blocks/index.js';
import { OP_LABEL, COMPARE_OPS, isNumber, fitValue } from '../../expr-blocks/value-text.js';
import { keepFocus } from '../../../keep-focus.js';

// The operators that make sense for what the answer holds, by the member after `answer.`.
const VALUES = {
  valueString: { ops: ['=', '!='] },
  valueInteger: { ops: COMPARE_OPS },
  valueDecimal: { ops: COMPARE_OPS },
  valueBoolean: { ops: ['=', '!='] },
  'valueCoding.code': { ops: ['=', '!='] },
};
const typeOf = (value) => ANSWER_VALUES[value];
const textOf = (right) => (right.dataType === 'number' ? numberText(right.value) : String(right.value));

export class AnswerCompareRow extends ElementRow {
  static id = 'answer-compare';
  static label = 'an answer';

  // Claims only what toBlock writes back exactly: an empty text is an incomplete test, not a recognised one.
  static fromBlock(block) {
    if (block.kind !== ELEMENT_ANSWER_IS || !VALUES[block.value]?.ops.includes(block.op)) return null;
    return block.right.value === '' ? null : new AnswerCompareRow(block.value, block.op, textOf(block.right));
  }

  static create() { return new AnswerCompareRow('valueInteger', '=', ''); }

  constructor(value, op, text) {
    super();
    Object.assign(this, { value, op, text });
  }

  toBlock() {
    const type = typeOf(this.value);
    if (this.text === '' || (type === 'number' && !isNumber(this.text))) return null;
    return elementAnswerIs(this.value, this.op, literal(type, type === 'number' ? Number(this.text) : type === 'boolean' ? this.text === 'true' : this.text));
  }

  render(host, { notify, rerender }) {
    const type = typeOf(this.value);
    host.append(
      this.pick(Object.keys(VALUES).map((value) => ({ value, label: ANSWER_TYPE_WORDS[value] })), this.value, 'eb-el-answer-kind', 'What the answer holds', (v) => {
        this.value = v;
        if (!VALUES[v].ops.includes(this.op)) this.op = '=';
        this.text = fitValue(this.text, typeOf(v));
        keepFocus(rerender); notify();
      }),
      this.pick(VALUES[this.value].ops.map((o) => ({ value: o, label: OP_LABEL[o] })), this.op, 'eb-el-op', 'How to compare', (v) => { this.op = v; notify(); }),
    );
    if (type === 'boolean') {
      this.text = fitValue(this.text, type);
      host.append(this.pick([{ value: 'true', label: 'true' }, { value: 'false', label: 'false' }], this.text, 'eb-el-value', 'Compare with', (v) => { this.text = v; notify(); }));
      return;
    }
    const input = document.createElement('input');
    input.type = type === 'number' ? 'number' : 'text';
    input.className = 'eb-val-inp';
    input.dataset.testid = 'eb-el-value';
    input.setAttribute('aria-label', 'Compare with');
    input.value = this.text;
    input.addEventListener('input', () => { this.text = input.value; notify(); });
    host.append(input);
  }
}

registerElementRow(AnswerCompareRow);
