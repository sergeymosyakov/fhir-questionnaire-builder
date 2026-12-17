// @vitest-environment jsdom
import { describe, it, expect } from 'vitest';
import { GroupNode } from '../js/nodes/group-node.js';
import { TextNode } from '../js/nodes/text-node.js';

const group = () => {
  const g = new GroupNode({ title: 'G' });
  g.children.push(new TextNode({ title: 'c' }));
  return g;
};

describe('collapse toggles expose their state', () => {
  it('builder button has a name and tracks aria-expanded', () => {
    const g = group();
    const btn = g._buildCollapseBtn(document.createElement('div'));
    expect(btn.getAttribute('aria-label')).toBeTruthy();
    expect(btn.getAttribute('aria-expanded')).toBe('true');
    btn.click();
    expect(btn.getAttribute('aria-expanded')).toBe('false');
    btn.click();
    expect(btn.getAttribute('aria-expanded')).toBe('true');
  });

  it('preview toggle has a name and reflects the collapsed state', () => {
    const g = group();
    const row = document.createElement('div');
    g._buildPreviewCollapseToggle(row);
    const open = row.querySelector('.preview-collapse-toggle');
    expect(open.getAttribute('aria-label')).toBeTruthy();
    expect(open.getAttribute('aria-expanded')).toBe('true');

    g._previewCollapsed = true;
    const row2 = document.createElement('div');
    g._buildPreviewCollapseToggle(row2);
    expect(row2.querySelector('.preview-collapse-toggle').getAttribute('aria-expanded')).toBe('false');
  });
});
