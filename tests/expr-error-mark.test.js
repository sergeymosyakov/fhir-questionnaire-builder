// @vitest-environment jsdom
import { describe, it, expect } from 'vitest';
import { ItemNode } from '../js/nodes/item-node.js';

const rcWith = errors => ({ lastCtx: { exprErrors: new Map(Object.entries(errors)) } });

describe('failed expression mark on the preview row', () => {
  it('shows the message on the row and clears it when the expression works again', () => {
    const node = new ItemNode({ id: 'bmi', title: 'BMI' });
    node._previewEl = document.createElement('div');
    node._syncExprError(rcWith({ bmi: 'bad path' }));
    const mark = node._previewEl.querySelector('[data-testid="expr-error"]');
    expect(mark.textContent).toBe('\u26A0 Expression failed: bad path');
    expect(node._previewEl.classList.contains('lform-item--expr-error')).toBe(true);
    node._syncExprError(rcWith({}));
    expect(node._previewEl.querySelector('[data-testid="expr-error"]')).toBeNull();
    expect(node._previewEl.classList.contains('lform-item--expr-error')).toBe(false);
  });

  it('updates one mark in place instead of stacking them', () => {
    const node = new ItemNode({ id: 'bmi', title: 'BMI' });
    node._previewEl = document.createElement('div');
    node._syncExprError(rcWith({ bmi: 'a' }));
    node._syncExprError(rcWith({ bmi: 'b' }));
    expect(node._previewEl.querySelectorAll('.expr-error')).toHaveLength(1);
    expect(node._previewEl.querySelector('.expr-error').textContent).toContain('b');
  });

  const rowsOf = (...classes) => classes.map(c => {
    const el = document.createElement('div');
    el.className = c;
    el.dataset.previewId = 'bmi';
    document.body.append(el);
    return el;
  });

  it('a refresh updates every rendered copy of a repeating item and clears them on recovery', () => {
    document.body.innerHTML = '';
    const node = new ItemNode({ id: 'bmi', title: 'BMI' });
    const [a, b] = rowsOf('lform-item', 'lform-item');
    node._previewEl = b;
    node._syncExprError(rcWith({ bmi: 'x' }), true);
    expect(a.querySelector('.expr-error')).not.toBeNull();
    expect(b.querySelector('.expr-error')).not.toBeNull();
    node._syncExprError(rcWith({}), true);
    expect(document.querySelectorAll('.expr-error')).toHaveLength(0);
  });

  it('dimmed, disabled and table-cell rows never get the line', () => {
    document.body.innerHTML = '';
    const node = new ItemNode({ id: 'bmi', title: 'BMI' });
    const rows = rowsOf('lform-item lform-waiting', 'lform-item lform-disabled', 'lform-item gtable-cell-item');
    node._previewEl = rows[0];
    node._syncExprError(rcWith({ bmi: 'x' }), true);
    expect(document.querySelectorAll('.expr-error')).toHaveLength(0);
  });
});
