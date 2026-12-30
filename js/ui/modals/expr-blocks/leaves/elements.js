// Leaf "any / no / how many elements of the response meet a condition": repeat(item).where(<condition on the element>), built with the and / or tree.
import { registerLeafKind } from './registry.js';
import { LeafKind } from './leaf-kind.js';
import { createCustomSelect } from '../../../custom-select.js';
import { compare, BlockKind } from '../../../../fhir/expr-builder/model.js';
import { emit, numberLiteral, numberLiteralText } from '../../../../fhir/expr-builder/emit.js';
import { keepFocus } from '../../../keep-focus.js';
import { parseExpressionIn } from '../../../../fhir/expr-builder/parse.js';
import { elements, ELEMENTS, ELEMENTS_REDUCE, ELEMENT_SCOPE } from '../../../../fhir/expr-builder/blocks/index.js';
import { ElementLeafEditor } from '../../expr-elements/index.js';
import { OP_LABEL, isNumber } from '../value-text.js';

const RESULTS = Object.entries(ELEMENTS_REDUCE).map(([value, label]) => ({ value, label }));

export class ElementsLeaf extends LeafKind {
  static id = 'elements';
  static switchLabel = 'elements where…';
  static available(ctx) { return !!ctx?.createTree; } // the condition is a tree: the host that owns the tree editor supplies it

  static create(items, from, ctx) { return new ElementsLeaf(items, ctx, '', 'exists', null); }

  static fromBlock(block, items, ctx) {
    if (block.kind === ELEMENTS) return block.reduce === 'count' ? null : new ElementsLeaf(items, ctx, emit(block.condition), block.reduce, null);
    const counted = block.kind === BlockKind.COMPARE && block.left?.kind === ELEMENTS && block.left.reduce === 'count'
      && block.right?.kind === BlockKind.LITERAL && block.right.dataType === 'number';
    return counted ? new ElementsLeaf(items, ctx, emit(block.left.condition), 'count', { op: block.op, value: numberLiteralText(block.right) }) : null;
  }

  constructor(items, ctx, conditionText, reduce, cmp) {
    super(items);
    this.ctx = ctx;
    this.conditionText = conditionText;
    this.unfinished = false;
    this.reduce = reduce;
    this.cmp = cmp ?? { op: '>=', value: '1' };
  }

  // What the controls do not model stays as written (a raw block, so it is never lost); no condition yet, or one that is not FHIRPath, is incomplete.
  _condition() {
    if (this.unfinished || !this.conditionText.trim()) return null;
    try { this.ctx.fp.parse(this.conditionText); } catch { return null; }
    return parseExpressionIn(ELEMENT_SCOPE, this.conditionText, this.ctx.fp);
  }

  toBlock() {
    const condition = this._condition();
    if (!condition) return null;
    if (this.reduce !== 'count') return elements(condition, this.reduce);
    return isNumber(this.cmp.value) ? compare(this.cmp.op, elements(condition, 'count'), numberLiteral(this.cmp.value)) : null;
  }

  render(host, { notify, rerender }) {
    const result = createCustomSelect({
      items: RESULTS,
      value: this.reduce,
      className: 'sc-trigger--sm',
      testid: 'eb-elements-result',
      ariaLabel: 'What to find out about the elements',
      onChange: (v) => { this.reduce = v; keepFocus(rerender); notify(); },
    });
    const head = document.createElement('div');
    head.className = 'eb-pipe-row';
    head.append(result.el);
    if (this.reduce === 'count') head.append(...this._countControls(notify));
    const where = document.createElement('span');
    where.className = 'eb-pipe-lbl';
    where.textContent = 'the condition:';
    head.append(where);
    this._notify = notify;
    this.tree ??= this._createTree(); // kept over redraws, so a row still being filled in is not lost
    const col = document.createElement('div');
    col.className = 'eb-repeat eb-elements';
    col.dataset.testid = 'eb-elements';
    col.append(head, this.tree.el);
    host.append(col);
  }

  _createTree() {
    let ready = false; // the tree reports once while it is built; that is not an edit
    const tree = this.ctx.createTree({
      initialExpr: this.conditionText,
      items: this.items,
      fp: this.ctx.fp,
      results: false,
      createLeaf: (opts) => new ElementLeafEditor(opts),
      onChange: () => { if (!ready) return; this.conditionText = tree.getCompleteExpr(); this.unfinished = tree.isIncomplete(); this.changed(); }, // an empty row means nothing yet
    });
    ready = true;
    return tree;
  }

  _countControls(notify) {
    const op = createCustomSelect({
      items: Object.entries(OP_LABEL).map(([value, label]) => ({ value, label })),
      value: this.cmp.op,
      className: 'sc-trigger--sm',
      testid: 'eb-elements-op',
      ariaLabel: 'Compare the number',
      onChange: (v) => { this.cmp.op = v; notify(); },
    });
    const num = document.createElement('input');
    num.type = 'number';
    num.className = 'eb-val-inp';
    num.dataset.testid = 'eb-elements-count';
    num.setAttribute('aria-label', 'Number of elements');
    num.value = this.cmp.value;
    num.addEventListener('input', () => { this.cmp.value = num.value; notify(); });
    return [op.el, num];
  }
}

registerLeafKind(ElementsLeaf);
