// "linkId / the question text  is | is not | starts with | ends with | contains  <text>".
import { registerElementRow, ElementRow } from '../element-row.js';
import { compare, literal, BlockKind } from '../../../../fhir/expr-builder/model.js';
import { elementField, elementMatch, ELEMENT_FIELD, ELEMENT_MATCH, ELEMENT_MATCHES } from '../../../../fhir/expr-builder/blocks/index.js';

const FIELDS = [{ value: 'linkId', label: 'linkId' }, { value: 'text', label: 'question text' }];
const OPS = [{ value: '=', label: 'is' }, { value: '!=', label: 'is not' }, ...Object.entries(ELEMENT_MATCHES).map(([value, label]) => ({ value, label }))];

export class FieldRow extends ElementRow {
  static id = 'field';
  static label = 'a text field';

  static fromBlock(block) {
    // Claims only what toBlock writes back exactly: an empty text is an incomplete test, not a recognised one.
    if (block.kind === ELEMENT_MATCH) return block.value === '' ? null : new FieldRow(block.field.field, block.fn, block.value);
    const isTest = block.kind === BlockKind.COMPARE && ['=', '!='].includes(block.op) && block.left?.kind === ELEMENT_FIELD && block.right?.kind === BlockKind.LITERAL && block.right.dataType === 'string';
    return isTest && block.right.value !== '' ? new FieldRow(block.left.field, block.op, block.right.value) : null;
  }

  static create() { return new FieldRow('linkId', '=', ''); }

  constructor(field, op, value) {
    super();
    Object.assign(this, { field, op, value });
  }

  toBlock() {
    if (this.value === '') return null;
    return this.op === '=' || this.op === '!=' ? compare(this.op, elementField(this.field), literal('string', this.value)) : elementMatch(this.field, this.op, this.value);
  }

  render(host, { notify }) {
    const input = document.createElement('input');
    input.type = 'text';
    input.className = 'eb-val-inp';
    input.dataset.testid = 'eb-el-value';
    input.setAttribute('aria-label', 'Text to compare with');
    input.value = this.value;
    input.addEventListener('input', () => { this.value = input.value; notify(); });
    host.append(
      this.pick(FIELDS, this.field, 'eb-el-field', 'Field of the element', (v) => { this.field = v; notify(); }),
      this.pick(OPS, this.op, 'eb-el-op', 'How to compare', (v) => { this.op = v; notify(); }),
      input,
    );
  }
}

registerElementRow(FieldRow);
