// ── Boolean leaf editor for a question ────────────────────────────────────────
// Edits a single leaf of a condition tree that is about a question of the form. If the leaf parses into a known
// shape (question compare / exists / a library kind) it shows friendly controls; otherwise the raw leaf text stays
// editable. The shell (text mode, dirty state) is LeafEditorBase.
import { createCustomSelect } from '../../custom-select.js';
import { rawOptsToPairs } from '../../../utils.js';
import { itemRef, literal, compare, exists, BlockKind } from '../../../fhir/expr-builder/model.js';
import { emitEdited, numberLiteral, numberLiteralText } from '../../../fhir/expr-builder/emit.js';
import { parseForEditing } from '../../../fhir/expr-builder/parse.js';
import { valueAccessor } from '../../../fhir/expr-builder/value-paths.js';
import { findItemBySegments } from '../../../fhir/expr-builder/flatten-items.js';
import { createQuestionSelect } from '../expr-blocks/question-select.js';
import { leafKinds, leafFromBlock, LeafKind } from '../expr-blocks/leaves/index.js';
import { LeafEditorBase, mkLink } from './leaf-editor-base.js';
import { OP_LABEL } from '../expr-blocks/value-text.js';

const NUM_OPS = ['=', '!=', '>', '<', '>=', '<='];
const EXISTS_OPS = [{ value: 'answered', label: 'has answer' }, { value: 'empty', label: 'has no answer' }];

// A recognised leaf → row state, else null (leaf stays as text).
// A literal the question's own control could hold; anything else is left as text rather than rewritten (e.g. a
// number box compared with a word would become NaN).
function literalFits(itemType, literalBlock) {
  if (itemType === 'integer' || itemType === 'decimal') return literalBlock.dataType === 'number' && Number.isFinite(literalBlock.value);
  if (itemType === 'checkbox') return literalBlock.dataType === 'boolean';
  return literalBlock.dataType === 'string';
}

function blockToRow(block, items, ctx) {
  if (!block) return null;
  if (block.kind === BlockKind.EXISTS && block.target?.kind === BlockKind.ITEM_REF) {
    const item = findItemBySegments(items, block.target.segments);
    // `accessor` keeps the exact part of the answer the expression looks at, so applying never rewrites it.
    return item ? { item, mode: 'exists', op: '=', value: '', existsValue: block.negate ? 'empty' : 'answered', accessor: block.target.value } : null;
  }
  if (block.kind === BlockKind.COMPARE && block.left?.kind === BlockKind.ITEM_REF && block.right?.kind === BlockKind.LITERAL) {
    const item = findItemBySegments(items, block.left.segments);
    return item && literalFits(item.itemType, block.right) ? { item, mode: 'compare', op: block.op, value: numberLiteralText(block.right), existsValue: 'answered', accessor: block.left.value } : null;
  }
  return leafFromBlock(block, items, ctx);
}

function compareOpsFor(t) {
  if (t === 'integer' || t === 'decimal') return NUM_OPS;
  if (t === 'checkbox') return ['='];
  if (t === 'select' || t === 'radio' || t === 'open-choice' || t === 'checklist') return ['=', '!='];
  if (t === 'text' || t === 'string' || t === 'url') return ['=', '!='];
  return [];
}

function valueLiteral(row, t) {
  if (t === 'integer' || t === 'decimal') return numberLiteral(row.value);
  if (t === 'checkbox') return literal('boolean', row.value !== 'false');
  return literal('string', row.value ?? '');
}

function rowToBlock(row) {
  if (row instanceof LeafKind) return row.toBlock();
  if (!row.item) return null;
  const seg = row.item.segments;
  const at = row.item.answerAt;
  if (row.mode === 'exists') return exists(itemRef(seg, row.accessor ?? '', at), row.existsValue === 'empty');
  const accessor = row.accessor ?? valueAccessor(row.item.itemType); // '' is kept: the expression compared the answer itself
  if (row.accessor === undefined && !accessor) return null;
  const t = row.item.itemType;
  if ((t === 'integer' || t === 'decimal') && (String(row.value ?? '').trim() === '' || !Number.isFinite(Number(row.value)))) return null; // no number yet: not a condition
  return compare(row.op, itemRef(seg, accessor, at), valueLiteral(row, row.item.itemType));
}

export class QuestionLeafEditor extends LeafEditorBase {
  constructor(opts) {
    super(opts);
    this.kindCtx = { createChain: opts.createChain, createTree: opts.createTree, fp: opts.fp };
    this.start();
  }

  parseRow(text) {
    this.read = this.fp ? parseForEditing(text, this.fp) : null;
    return blockToRow(this.read, this.items, this.kindCtx);
  }

  rowToExpr(row) {
    const b = rowToBlock(row);
    return b ? emitEdited(this.read, b) : '';
  }

  // An empty leaf starts in friendly mode so it can be built from scratch.
  rowAvailable() { return this.items.length > 0; }
  blankRow() { return { item: null, mode: 'compare', op: '=', value: '', existsValue: 'answered' }; }

  rowStarted(row) { return row instanceof LeafKind || !!row.item; }

  // A row of a library kind (several questions, …) draws itself.
  renderCustomRow() {
    const { row } = this;
    const host = document.createElement('span');
    host.className = 'eb-leaf-custom';
    row.render(host, { notify: () => this.notify(), rerender: () => this.render() });
    const back = row.backLabel ? mkLink(row.backLabel, 'eb-leaf-kind-back', () => { this.row = { item: row.firstItem(), mode: 'compare', op: '=', value: '', existsValue: 'answered' }; this.render(); this.notify(); }) : null;
    this.el.append(this.toTextIcon(), host, ...(back ? [back] : []));
  }

  renderRow() {
    if (this.row instanceof LeafKind) { this.renderCustomRow(); return; }
    const itemSel = createQuestionSelect({
      items: this.items,
      value: this.row.item?.id,
      testid: 'eb-leaf-item',
      decorate: (it) => ({ title: it.label, tipBody: 'linkId: ' + it.id }),
      onChange: (id) => { this.row.item = this.items.find((it) => it.id === id) || null; this.row.accessor = undefined; setItemTip(); this.row.mode = 'compare'; this.row.op = '='; this.row.value = ''; this.render(); this.notify(); },
    });
    // Titles often share a long prefix and get truncated — full title + linkId on hover.
    const idChip = document.createElement('span');
    idChip.className = 'eb-leaf-id';
    idChip.dataset.testid = 'eb-leaf-id';
    const setItemTip = () => {
      const { item } = this.row;
      if (item) { itemSel.el.dataset.tipTitle = item.label; itemSel.el.dataset.tipBody = 'linkId: ' + item.id; idChip.textContent = item.id; } else { delete itemSel.el.dataset.tipTitle; delete itemSel.el.dataset.tipBody; idChip.textContent = ''; }
    };
    setItemTip();
    const opWrap = document.createElement('span');
    const valWrap = document.createElement('span');
    const switches = leafKinds().filter((Kind) => Kind.switchLabel && Kind.available(this.kindCtx)).map((Kind) => mkLink(Kind.switchLabel, 'eb-leaf-kind-' + Kind.id, () => { this.row = Kind.create(this.items, this.row, this.kindCtx); this.render(); this.notify(); }));
    this.el.append(this.toTextIcon(), itemSel.el, idChip, opWrap, valWrap, ...switches);
    this.renderOpVal(opWrap, valWrap);
  }

  renderOpVal(opWrap, valWrap) {
    const { row } = this;
    opWrap.innerHTML = '';
    valWrap.innerHTML = '';
    if (!row.item) return;
    const t = row.item.itemType;
    const opItems = [
      ...compareOpsFor(t).map((o) => ({ value: 'cmp|' + o, label: OP_LABEL[o] || o })),
      ...EXISTS_OPS.map((e) => ({ value: 'ex|' + e.value, label: e.label })),
    ];
    const opSel = createCustomSelect({
      items: opItems,
      value: row.mode === 'exists' ? 'ex|' + row.existsValue : 'cmp|' + row.op,
      className: 'sc-trigger--sm',
      testid: 'eb-leaf-op',
      onChange: (v) => {
        const [kind, rest] = v.split('|');
        const before = row.mode;
        if (kind === 'ex') { row.mode = 'exists'; row.existsValue = rest; } else { row.mode = 'compare'; row.op = rest; }
        if (row.mode !== before) row.accessor = undefined; // the other mode reads a different part of the answer
        this.renderOpVal(opWrap, valWrap); this.notify();
      },
    });
    opWrap.appendChild(opSel.el);
    if (row.mode !== 'compare') return;
    valWrap.appendChild(this.buildValueInput(t));
  }

  buildValueInput(t) {
    const { row } = this;
    if (t === 'checkbox') {
      const sel = createCustomSelect({
        items: [{ value: 'true', label: 'Yes (checked)' }, { value: 'false', label: 'No (unchecked)' }],
        value: row.value === 'false' ? 'false' : 'true',
        className: 'sc-trigger--sm', testid: 'eb-leaf-value-select',
        onChange: (v) => { row.value = v; this.notify(); },
      });
      row.value = row.value === 'false' ? 'false' : 'true';
      return sel.el;
    }
    if ((t === 'select' || t === 'radio' || t === 'open-choice' || t === 'checklist') && row.item._rawAnswerOptions?.length) {
      const opts = rawOptsToPairs(row.item._rawAnswerOptions).map(({ code, display }) => ({ value: code, label: display || code }));
      const sel = createCustomSelect({
        items: opts.length ? opts : [{ value: '', label: '\u2014' }],
        value: row.value || (opts[0]?.value ?? ''),
        className: 'sc-trigger--sm', testid: 'eb-leaf-value-select',
        onChange: (v) => { row.value = v; this.notify(); },
      });
      if (!row.value) row.value = opts[0]?.value ?? '';
      return sel.el;
    }
    const inp = document.createElement('input');
    inp.type = (t === 'integer' || t === 'decimal') ? 'number' : 'text';
    inp.className = 'eb-val-inp';
    inp.dataset.testid = 'eb-leaf-value-input';
    inp.value = row.value || '';
    inp.addEventListener('input', () => { row.value = inp.value; this.notify(); });
    return inp;
  }
}

/** The editor of a leaf about a question: the controls or the text, whichever it can show. */
export function createLeafEditor(opts) {
  return new QuestionLeafEditor(opts);
}
