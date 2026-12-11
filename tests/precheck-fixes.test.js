// @vitest-environment jsdom
// Regression tests for the whole-repo precheck findings.
import { describe, it, expect, vi } from 'vitest';

vi.mock('../js/answer-store.js', () => ({ answerStore: { data: {}, get: () => undefined, getAll: () => [] } }));

vi.mock('../js/storage/storage.js', () => ({ setItem: vi.fn(async () => {}), getItem: vi.fn(async () => null) }));

const { branchingToEnableWhen } = await import('../js/fhir/converters/redcap/branching-logic.js');
const { nextChildId } = await import('../js/builder/builder-helpers.js');
const { EventState, AppEvents } = await import('../js/events.js');
const { PanelResizer } = await import('../js/ui/panel-resizer.js');

describe('REDCap branching: parentheses and quotes', () => {
  it('unwraps a fully parenthesised AND', () => {
    const r = branchingToEnableWhen("([a]='1' AND [b]='2')");
    expect(r.enableBehavior).toBe('all');
    expect(r.enableWhen.map(e => [e.question, e.answerCoding.code])).toEqual([['a', '1'], ['b', '2']]);
  });
  it('does not split on AND inside a quoted value', () => {
    const r = branchingToEnableWhen("[a]='Rock AND Roll'");
    expect(r.enableWhen).toHaveLength(1);
    expect(r.enableWhen[0].answerCoding.code).toBe('Rock AND Roll');
  });
  it('refuses nested logic instead of mangling it', () => {
    expect(branchingToEnableWhen("[a]='x' AND ([b]='1' OR [c]='2')")).toBeNull();
  });
});

describe('nextChildId', () => {
  it('avoids an id used deeper in the tree', () => {
    EventState._set(AppEvents.APP_CONTEXT_READY, { questDoc: { tree: [{ id: '1', children: [{ id: '2', children: [] }] }] } });
    expect(nextChildId('', [{ id: '1' }])).toBe('3');
    EventState._set(AppEvents.APP_CONTEXT_READY, undefined);
  });
  it('skips an id that is still taken after a delete', () => {
    expect(nextChildId('', [{ id: '2' }])).toBe('3');
    expect(nextChildId('1.', [{ id: '1.2' }])).toBe('1.3');
  });
  it('uses length+1 when free', () => {
    expect(nextChildId('', [])).toBe('1');
  });
});

describe('PanelResizer', () => {
  it('a bare click saves nothing', () => {
    document.body.innerHTML = '<div data-mount="left-panel"></div><div data-mount="panel-resizer"></div>';
    const panel = document.querySelector('[data-mount="left-panel"]');
    panel.getBoundingClientRect = () => ({ width: 400 });
    new PanelResizer({ storageKey: 'k' });
    document.querySelector('[data-mount="panel-resizer"]').dispatchEvent(new MouseEvent('mousedown', { clientX: 10 }));
    document.dispatchEvent(new MouseEvent('mouseup'));
    expect(panel.style.getPropertyValue('--saved-panel-width')).toBe('');
  });

});
