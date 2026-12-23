// @vitest-environment jsdom
// "+ Add another" / "×" on a repeating question inside a repeating group act on that group instance, not the root.
import { describe, it, expect, vi } from 'vitest';

const showAudit = vi.fn();
vi.mock('../js/ui/modals/explain-modal.js', () => ({ showAudit }));

const { ItemNode } = await import('../js/nodes/item-node.js');

function setup(path) {
  const writes = [];
  const rc = {
    instancePath: path,
    bus: { dispatch: () => {} },
    getValue: (id) => (id === 'x$$n' ? 1 : undefined),
    set: (id, v) => writes.push({ op: 'set', id, v, path: JSON.stringify(rc.instancePath) }),
    remove: (id) => writes.push({ op: 'remove', id, path: JSON.stringify(rc.instancePath) }),
    buildControl: () => document.createElement('input'),
    occursOf: (n) => ({ min: n._minOccurs, max: n._maxOccurs }),
    translations: {},
  };
  const node = new ItemNode({ title: 'x', itemType: 'text', repeats: true });
  node.id = 'x';
  const wrap = node._buildRepeatContainer(null, () => {}, rc);
  rc.instancePath = []; // the render is over: the context is back at the root
  return { wrap, writes };
}

describe('repeat container inside a repeating group', () => {
  it('add writes into the instance it was built for', () => {
    const { wrap, writes } = setup([{ g: 'g', index: 0 }]);
    wrap.querySelector('[data-testid="repeat-add-btn"]').click();
    expect(writes).toEqual([{ op: 'set', id: 'x$$n', v: 2, path: JSON.stringify([{ g: 'g', index: 0 }]) }]);
  });

  it('remove writes into the same instance', () => {
    const { wrap, writes } = setup([{ g: 'g', index: 0 }]);
    wrap.querySelector('[data-testid="repeat-remove-btn"]').click();
    expect(writes.length).toBeGreaterThan(0);
    expect(writes.every((w) => w.path === JSON.stringify([{ g: 'g', index: 0 }]))).toBe(true);
  });
});

describe('Show When explain click inside a repeating group', () => {
  it('reads the answers of the instance the hint was rendered for', () => {
    const seen = [];
    const rc = {
      showExplain: true,
      instancePath: [{ g: 'g', index: 1 }],
      getAll: () => { seen.push(JSON.stringify(rc.instancePath)); return []; },
    };
    const node = new ItemNode({ title: 'x', itemType: 'text' });
    node.enableWhen = [{ question: 'q', operator: '=', answerString: 'a' }];
    const hint = document.createElement('div');
    node._attachEnableWhenAudit(hint, rc);
    rc.instancePath = [];
    hint.click();
    expect(seen).toEqual([JSON.stringify([{ g: 'g', index: 1 }])]);
    expect(rc.instancePath).toEqual([]);
    expect(showAudit).toHaveBeenCalled();
  });
});
