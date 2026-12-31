// @vitest-environment jsdom
import { describe, it, expect } from 'vitest';
import { ChainEditor } from '../js/ui/modals/expr-value/chain-editor.js';
import { operandKind } from '../js/ui/modals/expr-blocks/operands/index.js';
import { createExprTreeEditor } from '../js/ui/modals/expr-tree/tree-editor.js';
import { createValueEditor } from '../js/ui/modals/expr-value/value-editor.js';
import { leafFromBlock } from '../js/ui/modals/expr-blocks/leaves/index.js';
import { decimalsArg } from '../js/ui/modals/expr-blocks/math-controls.js';
import { parseExpression } from '../js/fhir/expr-builder/parse.js';
import { emit } from '../js/fhir/expr-builder/emit.js';
import { keepFocus } from '../js/ui/keep-focus.js';
import { loadFhirpath } from './helpers/fhirpath-node.js';

const fp = loadFhirpath();
const item = (id, itemType = 'decimal') => ({ id, label: id, itemType, segments: ['g', id], answerAt: [] });
const items = [item('a'), item('b'), item('c', 'checkbox')];
const mk = (o = {}) => new ChainEditor({ items, allItems: items, variables: [], fp, onChange() {}, ...o });
const kctx = (c) => c._kindCtx();
const num = (value) => ({ kind: 'num', item: null, varName: '', value });

describe('round() argument', () => {
  it('is a whole number of decimals or nothing', () => {
    expect(decimalsArg('2')).toBe(2);
    expect(decimalsArg('0')).toBe(0);
    for (const bad of ['1.5', '-1', 'abc', '', null]) expect(decimalsArg(bad)).toBeNull();
  });
});

describe("today's date only combines with durations", () => {
  const today = (c) => new (operandKind('today'))(kctx(c));

  it('today plus a duration is fine', () => {
    const c = mk();
    c._operands = [today(c), new (operandKind('duration'))(kctx(c), { value: '10', unit: 'days' })];
    c._ops = ['+'];
    expect(emit(c.getBlock())).toBe('today() + 10 days');
  });

  it.each(['+', '-', '*', '/'])('today %s a plain number is incomplete, not an expression fhirpath cannot evaluate', (op) => {
    const c = mk();
    c._operands = [today(c), num('5')];
    c._ops = [op];
    expect(c.getBlock()).toBeNull();
  });

  it('a number minus today is incomplete too', () => {
    const c = mk();
    c._operands = [num('5'), today(c)];
    c._ops = ['-'];
    expect(c.getBlock()).toBeNull();
  });

  it('minus of today is incomplete', () => {
    const c = mk();
    const N = operandKind('negate');
    const n = new N({ ...kctx(c), alone: true });
    n.chain._operands = [today(c)];
    expect(n.toBlock()).toBeNull();
  });

  it('rounding today is incomplete', () => {
    const c = mk();
    const M = operandKind('math');
    const m = new M({ ...kctx(c), alone: true });
    m.chain._operands = [today(c)];
    expect(m.toBlock()).toBeNull();
  });
});

describe('element count comparison keeps the number as written', () => {
  const rt = (text) => {
    const block = parseExpression(text, fp);
    const row = leafFromBlock(block, items, {
      fp, createTree: (o) => createExprTreeEditor(o),
      createChain: (o = {}) => new ChainEditor({ items, allItems: items, variables: [], fp, onChange() {}, ...o }),
    });
    return emit(row.toBlock());
  };
  it.each([
    "%resource.descendants().where(linkId.exists()).where(linkId = 'a').count() >= 2.0",
    "%resource.descendants().where(linkId.exists()).where(linkId = 'a').count() < 12345678901234567890",
    "%resource.descendants().where(linkId.exists()).where(linkId = 'a').count() = 0.10000000000000000001",
  ])('%s', (text) => expect(rt(text)).toBe(text));
});

describe('keepFocus', () => {
  it('moves focus to the control that replaced the focused one inside a dialog', () => {
    const box = document.createElement('div');
    box.className = 'modal-box';
    box.innerHTML = '<button data-testid="x">a</button><button data-testid="x">b</button>';
    document.body.append(box);
    box.children[1].focus();
    keepFocus(() => { box.innerHTML = '<button data-testid="x">a</button><button data-testid="x">b</button>'; });
    expect(document.activeElement).toBe(box.children[1]);
    box.remove();
  });

  it('leaves focus alone when the redraw kept it where it was', () => {
    const box = document.createElement('div');
    box.className = 'modal-box';
    box.innerHTML = '<button data-testid="x">a</button><button data-testid="y">b</button>';
    document.body.append(box);
    box.children[0].focus();
    keepFocus(() => {});
    expect(document.activeElement).toBe(box.children[0]);
    box.remove();
  });
});

describe('any-answered mode select', () => {
  it('has an accessible name', () => {
    const R = (id) => `%resource.item.where(linkId='g').item.where(linkId='${id}').answer`;
    const block = parseExpression(`(${R('a')} | ${R('b')}).exists()`, fp);
    const row = leafFromBlock(block, items, { fp, createTree: (o) => createExprTreeEditor(o), createChain: (o = {}) => mk(o) });
    const host = document.createElement('div');
    row.render(host, { notify() {}, rerender() {} });
    expect(host.querySelector('[data-testid=eb-any-mode]').getAttribute('aria-label')).toBeTruthy();
  });
});

describe('existing expressions the chain cannot rebuild stay text', () => {
  const R = (id) => `%resource.item.where(linkId='g').item.where(linkId='${id}').answer.valueDecimal`;
  const withDate = [...items, item('d', 'date')]; // a duration needs a date question in the form
  const seeded = (initialExpr) => createValueEditor({ items: withDate, allItems: withDate, variables: [], fp, initialExpr });

  it.each(['today() - 5', '-today()', 'today() * 2', 'round(today() + 1 day)'])('%s is not loaded into the value editor', (text) => {
    expect(seeded(text).seeded).toBeFalsy();
  });

  it('today() plus a duration and an ordinary sum still load', () => {
    expect(seeded('today() + 10 days').seeded).toBe(true);
    expect(seeded(`${R('a')} + ${R('b')}`).seeded).toBe(true);
  });

  it('the builder opens an unloadable expression as text and keeps it', async () => {
    const { expressionBuilderModal } = await import('../js/ui/modals/expression-builder-modal.js');
    const { _rc } = await import('../js/preview/render-ctx.js');
    _rc.ctx = { fp };
    const tree = items.map((it) => ({ id: it.id, type: 'item', itemType: it.itemType, title: it.id, children: [] }));
    expressionBuilderModal.open({ tree, resultKind: 'value', initialExpr: 'today() * 2', onInsert() {} });
    expect(expressionBuilderModal._strategy).toBe('raw');
    expect(expressionBuilderModal._rawText).toBe('today() * 2');
  });

  it('a condition on an unrebuildable value is kept by the tree, not dropped', () => {
    const text = 'today() * 2 > 5';
    const tree = createExprTreeEditor({ initialExpr: text, items, fp, onChange() {} });
    expect(tree.getCompleteExpr()).toBe(text);
  });
});

describe('result wrapping', () => {
  const durationChain = 'today() + 10 days';
  const seededWith = (wrapFn, wrapArg = '') => {
    const withDate = [...items, item('d', 'date')];
    const ve = createValueEditor({ items: withDate, allItems: withDate, variables: [], fp, initialExpr: durationChain });
    ve._wrapFn = wrapFn; ve._wrapArg = wrapArg;
    return ve;
  };

  it('rounding a today-based result is incomplete', () => {
    expect(seededWith('round').getExpr()).toBe('');
  });

  it('round() with decimals that are not a whole number is incomplete, with a whole number it is built', () => {
    const ve = createValueEditor({ items, allItems: items, variables: [], fp, initialExpr: '%resource.item.where(linkId=\'g\').item.where(linkId=\'a\').answer.valueDecimal * 2' });
    ve._wrapFn = 'round';
    ve._wrapArg = '1.5';
    expect(ve.getExpr()).toBe('');
    ve._wrapArg = '2';
    expect(ve.getExpr()).toMatch(/\.round\(2\)$|round\(.*, ?2\)$/);
  });
});

describe('a wrapped expression that cannot be rebuilt stays text', () => {
  const withDate = [...items, item('d', 'date')];
  const R = (id) => `%resource.item.where(linkId='g').item.where(linkId='${id}').answer.valueDecimal`;
  const seeded = (initialExpr) => createValueEditor({ items: withDate, allItems: withDate, variables: [], fp, initialExpr });

  it.each([
    '(today() + 1 day).round(1)',
    `(${R('a')} + ${R('b')}).round(1.5)`,
    `(${R('a')} + ${R('b')}).round(-1)`,
  ])('%s is not loaded', (text) => {
    expect(seeded(text).seeded).toBe(false);
  });

  it('an ordinary rounded sum still loads and writes back the same text', () => {
    const text = `(${R('a')} + ${R('b')}).round(1)`;
    const ve = seeded(text);
    expect(ve.seeded).toBe(true);
    expect(ve.getExpr()).toBe(text);
  });
});
