// @vitest-environment jsdom
// Nodes inside a repeat entry evaluate their constraints and explain on that entry's response.
import { describe, it, expect, vi } from 'vitest';

const show = vi.fn();
vi.mock('../js/ui/modals/explain-modal.js', () => ({ show, showAudit: vi.fn() }));

const { ItemNode } = await import('../js/nodes/item-node.js');
const { GroupNode } = await import('../js/nodes/group-node.js');
const { withLatestCtx, usablePending } = await import('../js/preview/render-ctx.js');

const P0 = [{ id: 'meds', idx: 0 }];
const P1 = [{ id: 'meds', idx: 1 }];
const qrs = new Map([[JSON.stringify(P0), 'qr-0'], [JSON.stringify(P1), 'qr-1']]);
const constraint = [{ key: 'c', severity: 'error', expression: 'x' }];

function rcFor(path, extra = {}) {
  const calls = [];
  const formPaths = [];
  return {
    calls,
    formPaths,
    instancePath: path,
    ctx: { fp: {}, qr: 'whole', envVars: { v: 1, whole: 'whole' } },
    cEnv: {},
    envVars: {},
    lastCtx: { fp: {} },
    qrAt(p) { return p?.length ? (this.ctx.qrs ?? qrs).get(JSON.stringify(p)) : this.ctx.qr; },
    evalConstraints: (node, fp, qr) => { calls.push({ id: node.id, qr }); return true; },
    calcFormOk: (node, path) => { formPaths.push(path); return true; },
    showsCheckIcon: () => true,
    hasEnforceableRule: () => true,
    showExplain: true,
    previewMode: 'clinician',
    visible: [],
    ...extra,
  };
}
const item = (props = {}) => Object.assign(new ItemNode({ title: 't', itemType: 'integer' }), { id: 'dose', constraint }, props);

describe('ItemNode in a repeat entry', () => {
  it('judges the condition icon on its own entry', () => {
    const rc = rcFor(P1);
    item()._evalCondition({ ok: true }, rc);
    expect(rc.calls).toEqual([{ id: 'dose', qr: 'qr-1' }]);
  });
  it('judges the constraint badge on its own entry', () => {
    const rc = rcFor(P0);
    item()._buildConstraintBadge(document.createElement('div'), rc);
    expect(rc.calls).toEqual([{ id: 'dose', qr: 'qr-0' }]);
  });
  it.each(['Enter', ' '])('opens the explanation from the keyboard (%j)', async (key) => {
    const { BaseNode } = await import('../js/nodes/base-node.js');
    const run = vi.fn();
    const el = document.createElement('span');
    BaseNode.asButton(el, run);
    expect([el.getAttribute('role'), el.getAttribute('tabindex')]).toEqual(['button', '0']);
    el.dispatchEvent(new KeyboardEvent('keydown', { key: 'a' }));
    expect(run).not.toHaveBeenCalled();
    el.dispatchEvent(new KeyboardEvent('keydown', { key }));
    expect(run).toHaveBeenCalledTimes(1);
  });

  it('explains the constraint on the entry it was built for, even after the render has moved on', () => {
    show.mockClear();
    const rc = rcFor(P1);
    const row = document.createElement('div');
    item()._buildConstraintBadge(row, rc);
    rc.instancePath = [];
    row.querySelector('.preview-constraint-badge').click();
    expect(show).toHaveBeenCalledWith('x', rc.lastCtx.fp, 'qr-1', { resource: 'qr-1', v: 1, whole: 'whole' });
  });
});

describe('the constraint badge follows the answers without a rebuild', () => {
  it('repaints when the constraint starts or stops passing', () => {
    let ok = false;
    const rc = rcFor(P0, { evalConstraints: () => ok });
    const row = document.createElement('div');
    const node = item();
    node._buildConstraintBadge(row, rc);
    document.body.appendChild(row);
    const badge = row.querySelector('.preview-constraint-badge');
    expect(badge.classList.contains('preview-constraint-badge--fail')).toBe(true);
    ok = true;
    node.refreshConstraintBadge(rc);
    expect(badge.classList.contains('preview-constraint-badge--fail')).toBe(false);
    expect(badge.dataset.tipTitle).toBe('Has constraint');
    ok = false;
    node.refreshConstraintBadge(rc);
    expect(badge.classList.contains('preview-constraint-badge--fail')).toBe(true);
    expect(badge.dataset.tipTitle).toBe('Constraint: FAIL');
    row.remove();
  });
  it('does nothing for an item without a badge or one that left the page', () => {
    expect(() => item({ constraint: [] }).refreshConstraintBadge(rcFor(P0))).not.toThrow();
    const rc = rcFor(P0, { evalConstraints: () => { throw new Error('must not be asked'); } });
    const node = item();
    node._buildConstraintBadge(document.createElement('div'), rcFor(P0));
    expect(() => node.refreshConstraintBadge(rc)).not.toThrow();
  });
});

describe('GroupNode in a repeat entry', () => {
  const group = (props = {}) => Object.assign(new GroupNode({ title: 'g' }), { id: 'g', children: [], ...props });
  it('judges a calculated group\'s own constraint on its entry', () => {
    const rc = rcFor(P1);
    group({ _calculatedExpr: '1', constraint })._evalCondition({}, rc);
    expect(rc.calls).toEqual([{ id: 'g', qr: 'qr-1' }]);
  });
  it('judges each descendant on the entry its result belongs to', () => {
    const g = group();
    const kid = (id, path) => ({ node: Object.assign(new ItemNode({ title: id, itemType: 'integer' }), { id, constraint, children: [] }), ok: true, path });
    const rc = rcFor(P0, { visible: [kid('a', P0), kid('b', P1)] });
    g.children = rc.visible.map((r) => r.node);
    g._evalCondition({}, Object.assign(rc, { showsCheckIcon: () => true }));
    const seen = Object.fromEntries(rc.calls.map((c) => [c.id, c.qr]));
    expect(seen).toEqual({ a: 'qr-0', b: 'qr-1' });
    expect(rc.formPaths).toEqual([P0, P1]); // required/format rules read the entry too
  });
  it('decides whether a half-filled quantity matters on the entry it sits in', () => {
    const rc = rcFor([], { hasEnforceableRule: () => false });
    const qty = Object.assign(new ItemNode({ title: 'q' }), { id: 'q', itemType: 'quantity', children: [] });
    const icon = document.createElement('span');
    const g = group();
    rc.groupIconMap = new Map([['g\u0000x', { icon, descendants: [{ node: qty, ok: true, path: P1 }], node: g, path: P1 }]]);
    GroupNode.updateAll(rc);
    expect(rc.formPaths).toContain(P1);
  });
  it('refreshIcon re-judges a calculated group on the entry it was registered for', () => {
    const rc = rcFor([]);
    const icon = document.createElement('span');
    const g = group({ _calculatedExpr: '1', constraint });
    rc.groupIconMap = new Map([['g\u0000x', { icon, descendants: [], node: g, path: P1 }]]);
    GroupNode.updateAll(rc);
    expect(rc.calls).toEqual([{ id: 'g', qr: 'qr-1' }]);
  });
});

describe('group icons of the entries of a repeat', () => {
  it('each entry keeps its own icon, judged on its own answers', () => {
    const rc = rcFor([]);
    const g = Object.assign(new GroupNode({ title: 'g' }), { id: 'g', children: [], _calculatedExpr: '1', constraint });
    const icon0 = document.createElement('span');
    const icon1 = document.createElement('span');
    rc.groupIconMap = new Map([['g\u0000a', { icon: icon0, descendants: [], node: g, path: P0 }], ['g\u0000b', { icon: icon1, descendants: [], node: g, path: P1 }]]);
    GroupNode.updateAll(rc);
    expect(rc.calls).toEqual([{ id: 'g', qr: 'qr-0' }, { id: 'g', qr: 'qr-1' }]);
  });
});

describe('group icon registration', () => {
  it('registers one record per entry, with the path it was rendered for', () => {
    const rc = rcFor(P0, { groupIconMap: new Map() });
    const g = Object.assign(new GroupNode({ title: 'g' }), { id: 'g', children: [item()], _previewCollapsed: true });
    const icon0 = document.createElement('span');
    g._renderChildren({ _iconEl: icon0 }, document.createElement('div'), rc);
    rc.instancePath = P1;
    const icon1 = document.createElement('span');
    g._renderChildren({ _iconEl: icon1 }, document.createElement('div'), rc);
    expect(rc.groupIconMap.size).toBe(2);
    expect([...rc.groupIconMap.values()].map((e) => [e.icon, e.path])).toEqual([[icon0, P0], [icon1, P1]]);
  });
});

describe('a stashed evaluation context', () => {
  it('is used while no entry was added or removed after it was built', () => {
    const ctx = { entryChanges: 2 };
    expect(usablePending(ctx, 2)).toBe(ctx);
  });
  it('is dropped once an entry was added or removed: it indexes entries that moved', () => {
    expect(usablePending({ entryChanges: 2 }, 3)).toBeNull();
  });
  it('is nothing when there is none', () => {
    expect(usablePending(null, 0)).toBeNull();
    expect(usablePending(undefined, 0)).toBeNull();
  });
});

describe('group icons while typing', () => {
  it('re-judge on the newest evaluation context, not the one the last render used', () => {
    const rc = rcFor([]);
    const icon = document.createElement('span');
    const g = Object.assign(new GroupNode({ title: 'g' }), { id: 'g', children: [], _calculatedExpr: '1', constraint });
    rc.groupIconMap = new Map([['g\u0000x', { icon, descendants: [], node: g, path: P1 }]]);
    const latest = { fp: {}, qr: 'newer', envVars: {}, qrs: new Map([[JSON.stringify(P1), 'newer-qr-1']]) };
    GroupNode.updateAll(withLatestCtx(rc, latest));
    expect(rc.calls).toEqual([{ id: 'g', qr: 'newer-qr-1' }]);
    expect(rc.ctx.qr).toBe('whole'); // the render's own context is left alone
  });
  it('keeps the render context when there is no newer one', () => {
    const rc = rcFor([]);
    expect(withLatestCtx(rc, null)).toBe(rc);
  });
});
