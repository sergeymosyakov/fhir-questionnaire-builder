// @vitest-environment jsdom
// What the expression editors hand back while a row is still being filled in.
import { describe, it, expect, vi, beforeEach } from 'vitest';

const warn = vi.fn();
vi.mock('../js/ui/toast.js', () => ({ showError: vi.fn(), showWarn: (m) => warn(m), showInfo: vi.fn() }));

const { createExprTreeEditor } = await import('../js/ui/modals/expr-tree/tree-editor.js');
const { createLeafEditor } = await import('../js/ui/modals/expr-tree/leaf-editor.js');
const { createValueEditor } = await import('../js/ui/modals/expr-value/value-editor.js');
const { expressionBuilderModal } = await import('../js/ui/modals/expression-builder-modal.js');
const { EXPR_SECTIONS } = await import('../js/ui/modals/expression-sections/registry.js');
await import('../js/ui/modals/expression-sections/index.js');
const { loadFhirpath } = await import('./helpers/fhirpath-node.js');
const { _rc } = await import('../js/preview/render-ctx.js');

const fp = loadFhirpath();
const items = [
  { id: 'n', label: 'n', itemType: 'integer', segments: ['n'], answerAt: [] },
  { id: 'b', label: 'b', itemType: 'checkbox', segments: ['b'], answerAt: [] },
  { id: 't', label: 't', itemType: 'text', segments: ['t'], answerAt: [] },
];
const R = (id, acc) => `%resource.item.where(linkId='${id}').answer.${acc}`;
const COND = `${R('b', 'valueBoolean')} = true`;

beforeEach(() => { warn.mockClear(); _rc.ctx = { fp }; });

describe('tree editor', () => {
  it('an added, still empty condition is not part of the complete expression', () => {
    const tree = createExprTreeEditor({ initialExpr: COND, items, fp, onChange() {} });
    tree.el.querySelector('[data-testid=eb-add-condition]').click();
    expect(tree.getCompleteExpr()).toBe(COND);
    tree.el.querySelector('[data-testid=eb-add-group]').click();
    expect(tree.getCompleteExpr()).toBe(COND);
  });
});

describe('leaf editor', () => {
  it('Infinity and blanks are not numbers', () => {
    const leaf = createLeafEditor({ expr: '', items, fp, onChange() {}, onDirtyChange() {} });
    leaf.row.item = items[0];
    for (const v of ['Infinity', '1e999', '   ']) { leaf.row.value = v; expect(leaf.getExpr()).toBe(''); }
  });

  it('a number comparison with no number yet is not a condition (it used to become = 0)', () => {
    const leaf = createLeafEditor({ expr: '', items, fp, onChange() {}, onDirtyChange() {} });
    leaf.row.item = items[0];
    expect(leaf.getExpr()).toBe('');
    leaf.row.value = 'abc';
    expect(leaf.getExpr()).toBe('');
    leaf.row.value = '0';
    expect(leaf.getExpr()).toBe(`${R('n', 'valueInteger')} = 0`);
  });

  it('a blank text comparison is still a valid condition', () => {
    const leaf = createLeafEditor({ expr: '', items, fp, onChange() {}, onDirtyChange() {} });
    leaf.row.item = items[2];
    expect(leaf.getExpr()).toBe(`${R('t', 'valueString')} = ''`);
  });
});

describe('If operand', () => {
  it('an empty condition added to the If is left out of the value expression', () => {
    const ve = createValueEditor({ items, allItems: items, variables: [], fp, initialExpr: `iif(${COND}, 1, 2)` });
    ve.el.querySelector('[data-testid=eb-add-condition]').click();
    const expr = ve.getExpr();
    expect(expr).toBe(`iif(${COND}, 1, 2)`);
    expect(expr).not.toMatch(/and\s*,/);
  });
});

describe('builder modal Apply', () => {
  const treeItems = [{ id: 'b', type: 'item', itemType: 'checkbox', title: 'B', children: [] }];

  it('inserts the finished conditions only', () => {
    const onInsert = vi.fn();
    expressionBuilderModal.open({ tree: treeItems, resultKind: 'boolean', initialExpr: COND, onInsert });
    expressionBuilderModal.body.querySelector('[data-testid=eb-add-condition]').click();
    expressionBuilderModal._apply();
    expect(onInsert).toHaveBeenCalledWith(COND);
  });

  const SEEDED = `${R('n', 'valueInteger')} + 1`;
  const numItems = [{ id: 'n', type: 'item', itemType: 'integer', title: 'N', children: [] }];

  it('an incomplete value editor does not erase the existing expression', () => {
    const onInsert = vi.fn();
    expressionBuilderModal.open({ tree: numItems, resultKind: 'value', initialExpr: SEEDED, onInsert });
    expressionBuilderModal._valueEditor.getExpr = () => ''; // an operand was left unfilled
    expressionBuilderModal._apply();
    expect(onInsert).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0][0]).toMatch(/clear the text/);
    expect(expressionBuilderModal._valueEditor).not.toBeNull(); // still open, work kept
  });

  it('a condition tree emptied on purpose clears the expression', () => {
    const onInsert = vi.fn();
    expressionBuilderModal.open({ tree: treeItems, resultKind: 'boolean', initialExpr: COND, onInsert });
    expressionBuilderModal._treeEditor.getCompleteExpr = () => '';
    expressionBuilderModal._apply();
    expect(onInsert).toHaveBeenCalledWith('');
    expect(warn).not.toHaveBeenCalled();
  });

  it('nothing built yet inserts nothing and says so', () => {
    const onInsert = vi.fn();
    expressionBuilderModal.open({ tree: numItems, resultKind: 'value', initialExpr: '', onInsert });
    expressionBuilderModal._apply();
    expect(onInsert).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledTimes(1);
  });
});

describe('Expressions modal sections keep the language of an untouched expression', () => {
  const calc = () => EXPR_SECTIONS.find((s) => s.constructor.name === 'CalcSection');
  const init = () => EXPR_SECTIONS.find((s) => s.constructor.name === 'InitSection');

  it('calculated: an untouched CQL expression stays CQL, an edited one becomes FHIRPath', () => {
    const node = { _calculatedExpr: 'AgeInMonths', _calculatedExprLanguage: 'text/cql-identifier' };
    calc().commit({ calcExpr: 'AgeInMonths' }, node);
    expect(node._calculatedExprLanguage).toBe('text/cql-identifier');
    calc().commit({ calcExpr: '1 + 1' }, node);
    expect(node._calculatedExprLanguage).toBeUndefined();
  });

  it('initial: the same, and Copy to… carries the language only when the text is unchanged', () => {
    const node = { _initialExpr: 'AgeInMonths', _initialExprLanguage: 'text/cql-identifier' };
    init().commit({ initExpr: 'AgeInMonths' }, node);
    expect(node._initialExprLanguage).toBe('text/cql-identifier');
    expect(init().buildPatch({ initExpr: 'AgeInMonths' }, node)).toEqual({ _initialExpr: 'AgeInMonths', _initialExprLanguage: 'text/cql-identifier' });
    expect(init().buildPatch({ initExpr: 'today()' }, node)).toEqual({ _initialExpr: 'today()', _initialExprLanguage: null });
  });
});

describe('number spelling in the editors', () => {
  const leafFor = (expr) => createLeafEditor({ expr, items, fp, onChange() {}, onDirtyChange() {} });

  it('a decimal written as 1.50 is shown as typed and written back unchanged', () => {
    const expr = `${R('n', 'valueInteger')} > 1.50`;
    const leaf = leafFor(expr);
    expect(leaf.row.value).toBe('1.50');
    expect(leaf.getExpr()).toBe(expr);
  });

  it('a number typed as 2.0 keeps its spelling, one typed as 2 stays plain', () => {
    const leaf = leafFor('');
    leaf.row.item = items[0];
    leaf.row.value = '2.0';
    expect(leaf.getExpr()).toBe(`${R('n', 'valueInteger')} = 2.0`);
    leaf.row.value = '2';
    expect(leaf.getExpr()).toBe(`${R('n', 'valueInteger')} = 2`);
  });

  it('an exponent form is written as a plain number (FHIRPath has no exponent)', () => {
    const leaf = leafFor('');
    leaf.row.item = items[0];
    leaf.row.value = '1e3';
    expect(leaf.getExpr()).toBe(`${R('n', 'valueInteger')} = 1000`);
  });
});

describe('gallery', () => {
  it('does not offer the item the expression is being written for', async () => {
    const { expressionGalleryModal } = await import('../js/ui/modals/expression-gallery-modal.js');
    const tree = [
      { id: 'self', type: 'item', itemType: 'integer', title: 'Self', children: [] },
      { id: 'other', type: 'item', itemType: 'integer', title: 'Other', children: [] },
    ];
    expressionGalleryModal.open({ tree, excludeId: 'self', onInsert() {} });
    expect(expressionGalleryModal._allItems.map((i) => i.id)).toEqual(['other']);
  });
});

describe('pipeline compare filters follow the source', () => {
  it('a numeric filter becomes a text filter when the source is switched to a text question', async () => {
    const { createPipelineEditor } = await import('../js/ui/modals/expr-pipeline/pipeline-editor.js');
    const ed = createPipelineEditor({ items, initialBlock: null, defaultReduce: '' });
    ed._source = { linkId: 'n', accessor: 'valueInteger' };
    ed._filters.push({ op: 'compare', cmp: '=', value: '5', dataType: 'number' });
    expect(ed.getExpr()).toContain('.where($this = 5)');
    ed._source = { linkId: 't', accessor: 'valueString' };
    ed._coerceFilterOps();
    expect(ed._filters[0].dataType).toBe('string');
    expect(ed.getExpr()).toContain(".where($this = '5')");
  });

  it('a text filter turned numeric keeps a numeric value and drops a word', async () => {
    const { createPipelineEditor } = await import('../js/ui/modals/expr-pipeline/pipeline-editor.js');
    const ed = createPipelineEditor({ items, initialBlock: null, defaultReduce: '' });
    ed._source = { linkId: 't', accessor: 'valueString' };
    ed._filters.push({ op: 'compare', cmp: '=', value: 'yes', dataType: 'string' });
    ed._source = { linkId: 'n', accessor: 'valueInteger' };
    ed._coerceFilterOps();
    expect(ed._filters[0]).toMatchObject({ dataType: 'number', value: '' });
  });
});
