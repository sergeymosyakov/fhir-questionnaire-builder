// @vitest-environment jsdom
// The "elements where…" leaf: a condition about the elements of the response, built with the and / or tree, read and written unchanged.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { createExprTreeEditor } from '../js/ui/modals/expr-tree/tree-editor.js';
import { createLeafEditor } from '../js/ui/modals/expr-tree/leaf-editor.js';
import { leafKind } from '../js/ui/modals/expr-blocks/leaves/index.js';
import { loadFhirpath } from './helpers/fhirpath-node.js';

const fp = loadFhirpath();
const items = [{ id: 'q1', label: 'q1', itemType: 'select', segments: ['q1'], answerAt: [] }];
const spelled = (items) => (condition, reduce = 'exists') => `%resource.${items}.where(${condition}).${reduce}()`;
const where = spelled('descendants().where(linkId.exists())');
const earlier = spelled('repeat(item)'); // as earlier releases wrote it
const squash = (t) => t.split(/('(?:\\.|[^'\\])*')/).map((p, i) => (i % 2 ? p : p.replace(/\s+/g, ''))).join('');

let hadScroll;
beforeAll(() => { hadScroll = 'scrollIntoView' in Element.prototype; if (!hadScroll) Element.prototype.scrollIntoView = () => {}; });
afterAll(() => { if (!hadScroll) delete Element.prototype.scrollIntoView; });

const tree = (expr) => {
  const t = createExprTreeEditor({ initialExpr: expr, items, fp, onChange: () => {} });
  document.body.appendChild(t.el);
  return t;
};
const pick = (root, testid, value, nth = 0) => {
  root.querySelectorAll(`[data-testid="${testid}"]`)[nth].click();
  document.querySelector(`[data-testid="csel-drop"] [data-val="${value}"]`).dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
};
const type = (input, value) => { input.value = value; input.dispatchEvent(new Event('input', { bubbles: true })); };

describe('elements where… as a leaf', () => {
  it.each([
    where("linkId = 'a'"),
    where("linkId = 'a'", 'empty'),
    where("linkId.startsWith('phq') and answer.where(valueInteger > 2).exists()"),
    where("(linkId.startsWith('phq') and answer.where(valueInteger > 2).exists()) or text.contains('Pain')"),
    where('answer.where(valueDecimal < 0.0000001).exists()'),
    where('answer.exists()'),
    where('answer.empty()'),
    where("answer.where(valueCoding.code = 'yes').exists()"),
    where('answer.where(valueBoolean = true).exists()'),
    `${where("linkId.startsWith('phq')", 'count')} >= 2`,
    `${earlier("linkId.startsWith('phq')", 'count')} >= 2`,
    earlier("linkId = 'a'"),
    earlier('answer.exists()', 'empty'),
  ])('opens %s as controls, not text, and writes it back unchanged', (expr) => {
    const t = tree(expr);
    expect(t.el.querySelector('[data-testid="eb-elements"]'), 'the elements leaf').not.toBeNull();
    expect(t.el.querySelector('[data-testid="eb-leaf-text"]'), 'no condition left as text').toBeNull();
    expect(squash(t.getExpr())).toBe(squash(expr));
  });

  it.each([
    where("linkId = 'a' and answer.valueInteger.sum() > 2"),
    where('answer.valueInteger > 2'), // not written per answer: an element with several answers would make it fail, so it stays as typed
  ])('keeps a condition it does not model as text, and writes it back as it was: %s', (expr) => {
    const t = tree(expr);
    expect(t.el.querySelector('[data-testid="eb-elements"]'), 'not the elements leaf').toBeNull();
    expect(t.el.querySelector('[data-testid="eb-leaf-text"]'), 'a text leaf').not.toBeNull();
    expect(squash(t.getExpr())).toBe(squash(expr));
  });

  it('keeps an empty text as text: the controls cannot write it back', () => {
    const t = tree(where("linkId.startsWith('') or text = 'x'"));
    const inside = t.el.querySelector('[data-testid="eb-elements"]');
    expect(inside.querySelector('[data-testid="eb-leaf-text"]'), 'the empty test stays text').not.toBeNull();
    expect(squash(t.getExpr())).toBe(squash(where("linkId.startsWith('') or text = 'x'")));
  });

  it.each(["answer.where(valueString = '').exists()", "answer.where(valueCoding.code = '').exists()", "linkId = ''"])('keeps an empty value in %s as text, as written', (condition) => {
    const expr = where(`${condition} or text = 'x'`);
    const t = tree(expr);
    expect(t.el.querySelector('[data-testid="eb-elements"] [data-testid="eb-leaf-text"]')).not.toBeNull();
    expect(squash(t.getExpr())).toBe(squash(expr));
  });

  it('writes a number the box shows in plain digits back as the number it was', () => {
    const t = tree(where('answer.where(valueDecimal < 0.0000001).exists()'));
    expect(t.el.querySelector('[data-testid="eb-el-value"]').value).toBe('0.0000001');
  });

  it('keeps its controls while a condition inside it is unfinished and the outer tree is redrawn', () => {
    const t = tree(where("linkId = 'a'"));
    t.el.querySelector('[data-testid="eb-elements"] [data-testid="eb-add-condition"]').click(); // an empty row: it means nothing yet
    expect(squash(t.getExpr())).toBe(squash(where("linkId = 'a'")));
    t.el.querySelector('[data-testid="eb-add-condition"]').click(); // the outer tree is rebuilt
    expect(t.el.querySelector('[data-testid="eb-elements"]'), 'still the elements leaf').not.toBeNull();
    expect(t.el.querySelector('[data-testid="eb-elements"] [data-testid="eb-leaf-text"]')).toBeNull();
  });

  it('does not fail without a FHIRPath engine: the leaf is text', () => {
    const t = createExprTreeEditor({ initialExpr: where("linkId = 'a'"), items, onChange: () => {} });
    expect(t.el.querySelector('[data-testid="eb-leaf-text"]')).not.toBeNull();
  });

  it('shows no true / false chips: the condition looks at one element, not at the form', () => {
    const t = tree(where("linkId = 'a'"));
    const chips = [...t.el.querySelectorAll('[data-testid="eb-elements"] [data-testid="eb-node-chip"]')];
    expect(chips.every((c) => c.textContent === '')).toBe(true);
  });

  it('is started from a question row, and built from scratch with its own controls', () => {
    const t = createExprTreeEditor({ initialExpr: '', items, fp, onChange: () => {} });
    document.body.appendChild(t.el);
    t.el.querySelector('[data-testid="eb-leaf-kind-elements"]').click();
    expect(t.el.querySelector('[data-testid="eb-elements"]')).not.toBeNull();
    expect(t.getExpr()).toBe(''); // nothing to compare with yet
    type(t.el.querySelector('[data-testid="eb-el-value"]'), 'phq-1');
    expect(t.getExpr()).toBe(where("linkId = 'phq-1'"));
    pick(t.el, 'eb-el-op', 'startsWith');
    expect(t.getExpr()).toBe(where("linkId.startsWith('phq-1')"));
    pick(t.el, 'eb-elements-result', 'count');
    type(t.el.querySelector('[data-testid="eb-elements-count"]'), '2');
    expect(t.getExpr()).toBe(`${where("linkId.startsWith('phq-1')", 'count')} >= 2`);
  });

  it('adds a second condition and switches all / any, and tests the answer', () => {
    const t = tree(where("linkId = 'a'"));
    t.el.querySelector('[data-testid="eb-elements"] [data-testid="eb-add-condition"]').click();
    const el = t.el.querySelector('[data-testid="eb-elements"]');
    pick(el, 'eb-el-what', 'answer-compare', 1);
    type(el.querySelectorAll('[data-testid="eb-el-value"]')[1], '3');
    expect(squash(t.getExpr())).toBe(squash(where("linkId = 'a' and answer.where(valueInteger = 3).exists()")));
    pick(el, 'eb-group-type', 'OR');
    expect(squash(t.getExpr())).toBe(squash(where("linkId = 'a' or answer.where(valueInteger = 3).exists()")));
  });

  it('is offered only where the host can nest a tree', () => {
    expect(leafKind('elements').available({})).toBe(false);
    expect(leafKind('elements').available({ createTree: createExprTreeEditor })).toBe(true);
    expect(createLeafEditor({ expr: where("linkId = 'a'"), items, fp, onChange: () => {} }).el.querySelector('[data-testid="eb-leaf-text"]')).not.toBeNull();
  });
});

describe('the tree editor leaves out what is not filled in yet', () => {
  const done = "%resource.item.where(linkId='q1').answer.valueBoolean";
  it('an empty row and an empty group mean nothing yet; a complete row stays', () => {
    const t = tree(done);
    t.el.querySelector('[data-testid="eb-add-group"]').click(); // a group holding one empty row
    expect(t.getExpr()).not.toBe(done);
    expect(t.getCompleteExpr()).toBe(done);
  });
  it('is empty when nothing is filled in', () => {
    expect(tree('').getCompleteExpr()).toBe('');
  });
});

describe('the only condition of a tree', () => {
  it('has a cross like any other, and removing it leaves an empty condition to start again from', () => {
    const t = tree("%resource.item.where(linkId='q1').answer.valueBoolean");
    const cross = t.el.querySelector('[data-testid="eb-remove-node"]');
    expect(cross, 'a cross on the only condition').not.toBeNull();
    cross.click();
    expect(t.getExpr()).toBe('');
    expect(t.el.querySelector('[data-testid="eb-leaf"]'), 'an empty condition is left').not.toBeNull();
    expect(t.el.querySelector('[data-testid="eb-remove-node"]'), 'nothing more to clear').toBeNull();
  });
});
