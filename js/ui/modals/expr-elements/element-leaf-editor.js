// Leaf editor for a condition about one element of the response (its linkId, text, answer), not a question of the form.
import { LeafEditorBase } from '../expr-tree/leaf-editor-base.js';
import { createCustomSelect } from '../../custom-select.js';
import { emit } from '../../../fhir/expr-builder/emit.js';
import { parseExpressionIn } from '../../../fhir/expr-builder/parse.js';
import { ELEMENT_SCOPE } from '../../../fhir/expr-builder/blocks/index.js';
import { elementRows, elementRowFromBlock } from './element-row.js';
import { keepFocus } from '../../keep-focus.js';

export class ElementLeafEditor extends LeafEditorBase {
  constructor(opts) {
    super(opts);
    this.start();
  }

  parseRow(text) { return this.fp ? elementRowFromBlock(parseExpressionIn(ELEMENT_SCOPE, text, this.fp)) : null; }

  rowToExpr(row) {
    const block = row.toBlock();
    return block ? emit(block) : '';
  }

  blankRow() { return elementRows()[0].create(); }

  renderRow() {
    const kinds = elementRows();
    const what = createCustomSelect({
      items: kinds.map((Row) => ({ value: Row.id, label: Row.label })),
      value: kinds.find((Row) => this.row instanceof Row)?.id,
      className: 'sc-trigger--sm',
      testid: 'eb-el-what',
      ariaLabel: 'What to test',
      onChange: (id) => { this.row = kinds.find((Row) => Row.id === id).create(); keepFocus(() => this.render()); this.notify(); },
    });
    const host = document.createElement('span');
    host.className = 'eb-leaf-custom';
    this.row.render(host, { notify: () => this.notify(), rerender: () => this.render() });
    this.el.append(this.toTextIcon(), what.el, host);
  }
}
