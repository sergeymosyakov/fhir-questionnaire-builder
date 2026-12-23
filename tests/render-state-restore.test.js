// @vitest-environment jsdom
import { describe, it, expect, vi } from 'vitest';
import { GroupNode } from '../js/nodes/group-node.js';

function makeRc() {
  const rc = {
    resultMap: 'root-map', visible: 'root-visible', instancePath: [],
    instanceCount: () => 2, addInstance: vi.fn(), removeInstance: vi.fn(), occursOf: (n) => ({ min: n._minOccurs, max: n._maxOccurs }),
    evalChildren: () => [], bus: {},
  };
  return rc;
}

describe('repeating group render', () => {
  it('restores the render context when a child throws', () => {
    const group = new GroupNode({ id: 'g', title: 'G' });
    group.repeats = true;
    vi.spyOn(group, '_appendChildRows').mockImplementation(() => { throw new Error('child failed'); });
    const rc = makeRc();
    expect(() => group._renderInstances(document.createElement('div'), rc)).toThrow('child failed');
    expect(rc.resultMap).toBe('root-map');
    expect(rc.visible).toBe('root-visible');
    expect(rc.instancePath).toEqual([]);
  });
});
