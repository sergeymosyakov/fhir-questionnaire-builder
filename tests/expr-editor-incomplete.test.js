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
const { emit } = await import('../js/fhir/expr-builder/emit.js');
const { raw, literal } = await import('../js/fhir/expr-builder/model.js');
const { iif } = await import('../js/fhir/expr-builder/blocks/index.js');
const { loadFhirpath } = await import('./helpers/fhirpath-node.js');
const { _rc } = await import('../js/preview/render-ctx.js');

const fp = loadFhirpath();
Element.prototype.scrollIntoView ||= () => {}; // jsdom has none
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

  describe('a condition whose number was cleared', () => {
    const both = [...numItems, ...treeItems];
    const LIMIT = `${R('n', 'valueInteger')} > 5`;
    const open = (initialExpr, resultKind = 'boolean') => {
      const onInsert = vi.fn();
      expressionBuilderModal.open({ tree: both, resultKind, initialExpr, onInsert });
      return onInsert;
    };
    const click = (testid, at = 0) => expressionBuilderModal.body.querySelectorAll(`[data-testid=${testid}]`)[at].click();
    const setNumber = (v) => {
      const input = expressionBuilderModal.body.querySelector('[data-testid=eb-leaf-value-input]');
      input.value = v;
      input.dispatchEvent(new Event('input'));
    };
    const expectWarned = (onInsert) => {
      expressionBuilderModal._apply();
      expect(onInsert).not.toHaveBeenCalled();
      expect(warn).toHaveBeenCalledTimes(1);
    };

    it.each([['beside another', `${LIMIT} and ${COND}`], ['alone', LIMIT]])('is not dropped in silence: %s', (_name, expr) => {
      const onInsert = open(expr);
      setNumber('');
      expectWarned(onInsert);
      setNumber('7');
      expressionBuilderModal._apply();
      expect(onInsert).toHaveBeenCalledWith(expr.replace('> 5', '> 7'));
    });

    it('nor after a look at it as text and a redraw of the tree', () => {
      const onInsert = open(`${LIMIT} and ${COND}`);
      setNumber('');
      click('eb-leaf-to-text');
      click('eb-add-condition');
      expectWarned(onInsert);
    });

    it.each([[false], [true]])('nor inside a condition about the elements of the response (outer tree redrawn: %s)', (redraw) => {
      const onInsert = open("%resource.repeat(item).where(linkId = 'a' and answer.where(valueInteger = 3).exists()).exists()");
      const input = [...expressionBuilderModal.body.querySelectorAll('[data-testid=eb-elements] input')].find((i) => i.value === '3');
      input.value = '';
      input.dispatchEvent(new Event('input'));
      if (redraw) click('eb-add-condition');
      expectWarned(onInsert);
    });

    it('nor inside an If', () => {
      const onInsert = open(`iif(${LIMIT} and ${COND}, 1, 2)`, 'value');
      setNumber('');
      expectWarned(onInsert);
    });

    it('nor in a new row where a question was picked', () => {
      const onInsert = open(COND);
      click('eb-add-condition');
      const editorRow = expressionBuilderModal.body.querySelectorAll('[data-testid=eb-leaf]')[1];
      editorRow.querySelector('[data-testid=eb-leaf-item]').click();
      document.querySelector('[data-testid=csel-drop] [data-val="n"]').dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
      expectWarned(onInsert);
    });

    it('nor when the text of another condition is applied', () => {
      const onInsert = open(`${LIMIT} and ${COND}`);
      setNumber('');
      click('eb-leaf-to-text', 1);
      const text = expressionBuilderModal.body.querySelector('[data-testid=eb-leaf-text]');
      text.value = COND.replace('true', 'false');
      text.dispatchEvent(new Event('input'));
      click('eb-apply-all');
      expectWarned(onInsert);
      setNumber('7');
      expressionBuilderModal._apply();
      expect(onInsert).toHaveBeenCalledWith(`${LIMIT.replace('5', '7')} and ${COND.replace('true', 'false')}`);
    });

    const setText = (testid, v) => {
      const input = expressionBuilderModal.body.querySelector(`[data-testid=${testid}]`);
      input.value = v;
      input.dispatchEvent(new Event('input'));
    };
    const REPEAT = "%resource.descendants().where(linkId='n').answer.valueInteger";
    const FILTERED = `${REPEAT}.where($this > 5).count()`;

    it.each([
      ['alone', FILTERED, 'value'],
      ['inside a calculation', `${FILTERED} + 1`, 'value'],
      ['inside a condition', `${FILTERED} > 2`, 'boolean'],
    ])('nor a filter whose value was cleared: %s', (_name, expr, kind) => {
      const onInsert = open(expr, kind);
      setText('eb-pipe-cmp-value', '');
      expectWarned(onInsert);
      setText('eb-pipe-cmp-value', '7');
      expressionBuilderModal._apply();
      expect(onInsert).toHaveBeenCalledWith(expr.replace('> 5', '> 7'));
    });

    it('nor a filter whose last value was removed', () => {
      const onInsert = open("%resource.repeat(item).where(linkId='t').answer.valueString.where($this in ('a')).count()", 'value');
      click('eb-pipe-set-chip-rm');
      expectWarned(onInsert);
    });

    it('a filter that was added and not touched is left out', () => {
      const onInsert = open(FILTERED, 'value');
      click('eb-pipe-add-filter');
      expressionBuilderModal._apply();
      expect(onInsert).toHaveBeenCalledWith(FILTERED);
    });

    it('the value a repeat is compared with survives an unfinished filter', () => {
      open(`${REPEAT}.where($this > 5).first() > 2`);
      setText('eb-pipe-cmp-value', '');
      expect(expressionBuilderModal.body.querySelector('[data-testid=eb-repeat-value]').value).toBe('2');
    });

    describe('edit as text', () => {
      const rawShown = () => !!expressionBuilderModal.body.querySelector('[data-testid=eb-raw-input]');
      const expectStays = () => {
        click('eb-edit-as-text');
        expect(rawShown()).toBe(false);
        expect(warn).toHaveBeenCalledTimes(1);
        expect(warn.mock.calls[0][0]).toMatch(/unfinished/);
      };

      it.each([
        ['a condition', `${LIMIT} and ${COND}`, 'boolean', 'eb-leaf-value-input'],
        ['a filter', FILTERED, 'value', 'eb-pipe-cmp-value'],
        ['a number', `${R('n', 'valueInteger')} + 1`, 'value', 'eb-operand-num'],
        ['the only number', '5', 'value', 'eb-operand-num'],
      ])('waits for %s that was cleared', (_name, expr, kind, box) => {
        open(expr, kind);
        setText(box, '');
        expectStays();
      });

      it('waits for a new condition that was begun', () => {
        open('');
        click('eb-leaf-item');
        document.querySelector('[data-testid=csel-drop] [data-val="n"]').dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
        expectStays();
      });

      it.each([['boolean', null], ['value', 'eb-choose-number']])('opens at once when nothing was built yet: %s', (kind, choose) => {
        open('', kind);
        if (choose) click(choose);
        click('eb-edit-as-text');
        expect(rawShown()).toBe(true);
        expect(warn).not.toHaveBeenCalled();
      });
    });

    describe('"Apply" of one row inside NOT', () => {
      const expr = `${LIMIT} and not(${COND})`;
      const applyRow = (text) => {
        const onInsert = open(expr);
        click('eb-leaf-to-text', 1);
        setText('eb-leaf-text', text);
        click('eb-leaf-apply');
        return onInsert;
      };

      it.each([
        ['another value', COND.replace('true', 'false'), COND.replace('true', 'false')],
        ['a group', `${COND} or ${LIMIT}`, `${COND} or ${LIMIT}`],
      ])('changes that row only: %s', (_name, text, inside) => {
        const onInsert = applyRow(text);
        expressionBuilderModal._apply();
        expect(onInsert).toHaveBeenCalledWith(`${LIMIT} and (${inside}).not()`);
      });

      it('with its text emptied leaves the others and warns', () => {
        const onInsert = applyRow('');
        expect(expressionBuilderModal.body.querySelector('[data-testid=eb-leaf-value-input]').value).toBe('5');
        expectWarned(onInsert);
      });
    });

    it('text with "or" typed into one condition keeps its parentheses without "Apply changes"', () => {
      const onInsert = open(`${LIMIT} and ${COND}`);
      click('eb-leaf-to-text', 1);
      setText('eb-leaf-text', "b = false or t = 'x'");
      expressionBuilderModal._apply();
      expect(onInsert).toHaveBeenCalledWith(`${LIMIT} and (b = false or t = 'x')`);
    });

    it('a new, only condition can be removed once it was begun', () => {
      const onInsert = open('');
      const remove = () => expressionBuilderModal.body.querySelector('[data-testid=eb-remove-node]');
      expect(remove()).toBeNull();
      expressionBuilderModal.body.querySelector('[data-testid=eb-leaf-item]').click();
      document.querySelector('[data-testid=csel-drop] [data-val="n"]').dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
      expect(remove()).not.toBeNull();
      expectWarned(onInsert);
      remove().click();
      expressionBuilderModal._apply();
      expect(onInsert).toHaveBeenCalledWith('');
    });

    it('can be removed, which clears the expression', () => {
      const onInsert = open(LIMIT);
      setNumber('');
      click('eb-remove-node');
      expressionBuilderModal._apply();
      expect(onInsert).toHaveBeenCalledWith('');
      expect(warn).not.toHaveBeenCalled();
    });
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

describe('a condition row shown as text', () => {
  const tree = (initialExpr) => createExprTreeEditor({ initialExpr, items, fp, onChange: () => {} });
  const q = (el, id) => el.querySelector(`[data-testid="${id}"]`);
  const last = (ed) => [...ed.el.querySelectorAll('[data-testid=eb-leaf]')].at(-1);

  it('that was only begun still counts as unfinished', () => {
    const ed = tree(COND);
    q(ed.el, 'eb-add-condition').click();
    q(last(ed), 'eb-leaf-item').click();
    document.querySelector('[data-testid=csel-drop] [data-val="n"]').dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    expect(ed.isIncomplete()).toBe(true);
    q(last(ed), 'eb-leaf-to-text').click();
    expect(ed.isIncomplete()).toBe(true);
    q(ed.el, 'eb-add-condition').click(); // draws every row again
    expect(ed.isIncomplete()).toBe(true);
  });
  it('that nobody touched does not', () => {
    const ed = tree(COND);
    q(ed.el, 'eb-add-condition').click();
    q(last(ed), 'eb-leaf-to-text').click();
    expect(ed.isIncomplete()).toBe(false);
  });
  it('keeps the line break that ends a comment', () => {
    const expr = '%a // why\nand %b';
    const ed = tree(expr);
    const box = q(ed.el, 'eb-leaf-text');
    expect(box.value).toBe(expr);
    expect(box.rows).toBe(3);
    box.value = expr + ' ';
    box.dispatchEvent(new Event('input'));
    expect(ed.getExpr()).toBe(expr);
  });
  it.each([`${R('n', 'valueInteger')} > 5 // check`, `${R('n', 'valueInteger')} /* years */ > 5`])('is not turned into controls, which have no place for its comment: %s', (expr) => {
    const ed = tree(expr);
    expect(q(ed.el, 'eb-leaf-text').value).toBe(expr);
    expect(ed.getExpr()).toBe(expr);
  });
  it('a comment inside iif() does not swallow the rest', () => {
    const text = emit(iif(raw('%a // why'), literal('number', 1), literal('number', 2)));
    expect(text).toBe('iif(%a // why\n, 1, 2)');
    expect(fp.evaluate({}, text, { a: true })).toEqual([1]);
    expect(emit(raw('%a // why'))).toBe('%a // why');
  });
});

it('Explain shows the error of a condition the engine refuses, whatever its parts give', async () => {
  const { show, hide } = await import('../js/ui/modals/explain-modal.js');
  const top = (expr) => { show(expr, fp, {}, { b: false }); const row = [...document.querySelectorAll('[data-testid=explain-row]')][0]; const seen = [row.querySelector('.explain-icon').textContent, !!row.querySelector('.explain-error')]; hide(); return seen; };
  expect(top('not(%b)')).toEqual(['?', true]);
  expect(top('(%b).not()')).toEqual(['\u2713', false]);
});

describe('a comment in an expression that is opened in the builder', () => {
  const N = R('n', 'valueInteger');
  const text = (el) => [...el.querySelectorAll('[data-testid=eb-leaf-text]')].map((box) => box.value);

  it('keeps a value expression as text', () => {
    expect(createValueEditor({ items, allItems: items, variables: [], fp, initialExpr: '1 /* x */ + 2', onChange: () => {}, onEditAsText: () => {} }).seeded).toBe(false);
  });
  it.each(['1 /* x */ + 2', `${N} /* years */ > 5`, `%resource.repeat(item).where(linkId='n').answer.valueInteger.distinct().count() // how many`])('Apply gives it back as it was: %s', (expr) => {
    const onInsert = vi.fn();
    expressionBuilderModal.open({ tree: ['n', 'n2'].map((id) => ({ id, type: 'item', itemType: 'integer', title: id, children: [] })), resultKind: 'value', initialExpr: expr, onInsert });
    expressionBuilderModal._apply();
    expect(onInsert).toHaveBeenCalledWith(expr);
  });
  it('stays in the condition over a set of questions', () => {
    const expr = `%resource.item.where(linkId='b' or linkId='n').answer.valueBoolean.allTrue() // all`;
    expect(text(createExprTreeEditor({ initialExpr: expr, items, fp, onChange: () => {} }).el)).toEqual([expr]);
  });
  it('typed in a condition about the elements stays', () => {
    const ed = createExprTreeEditor({ initialExpr: "%resource.repeat(item).where(linkId = 'a').exists()", items, fp, onChange: () => {} });
    const inside = ed.el.querySelector('[data-testid=eb-elements]');
    inside.querySelector('[data-testid=eb-leaf-to-text]').click();
    const box = inside.querySelector('[data-testid=eb-leaf-text]');
    box.value = "linkId = 'a' // the first";
    box.dispatchEvent(new Event('input'));
    expect(ed.getExpr()).toBe("%resource.descendants().where(linkId.exists()).where(linkId = 'a' // the first\n).exists()");
    inside.querySelector('[data-testid=eb-leaf-apply]').click();
    expect(ed.getExpr()).toBe("%resource.descendants().where(linkId.exists()).where(linkId = 'a' // the first\n).exists()");
  });
  it('typed in the condition of an "if" stays', () => {
    const ed = createValueEditor({ items, allItems: items, variables: [], fp, initialExpr: `iif(${COND}, 1, 2)`, onChange: () => {}, onEditAsText: () => {} });
    ed.el.querySelector('[data-testid=eb-leaf-to-text]').click();
    const box = ed.el.querySelector('[data-testid=eb-leaf-text]');
    box.value = `${COND} // ticked`;
    box.dispatchEvent(new Event('input'));
    expect(ed.getExpr()).toBe(`iif(${COND} // ticked\n, 1, 2)`);
  });
  it('with Windows line breaks is unchanged once the edit is taken back', () => {
    const ed = createLeafEditor({ expr: '%a // w\r\nand %b', items, fp, onChange: () => {} });
    const box = ed.el.querySelector('[data-testid=eb-leaf-text]');
    for (const value of ['%a // w\nand %b!', '%a // w\nand %b']) { box.value = value; box.dispatchEvent(new Event('input')); }
    expect(ed.isDirty()).toBe(false);
  });
});
