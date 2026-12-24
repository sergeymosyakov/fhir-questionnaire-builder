// Undo history: a change that leaves the questionnaire as it was adds nothing to undo.
import { describe, it, expect, vi } from 'vitest';

const listeners = {};
globalThis.document = { addEventListener: (t, fn) => { (listeners[t] ||= []).push(fn); }, removeEventListener() {}, dispatchEvent() {} };
globalThis.window = { requestIdleCallback: (fn) => fn() };

const { AppEvents } = await import('../js/events.js');
const history = await import('../js/ui/history.js');

describe('history snapshots', () => {
  it('skips a snapshot identical to the current one', () => {
    vi.useFakeTimers();
    let doc = { title: 'a' };
    history.init({ buildFn: () => doc, importFn: () => {} });
    const fire = (type) => { listeners[type].forEach((fn) => fn({})); vi.advanceTimersByTime(500); };
    expect(history.canUndo()).toBe(false);

    fire(AppEvents.RESPONSE_CHANGED); // an answer typed in the preview
    fire(AppEvents.RESPONSE_CHANGED);
    expect(history.canUndo()).toBe(false);

    doc = { title: 'b' };
    fire(AppEvents.REINIT_FORM);
    expect(history.canUndo()).toBe(true);
    vi.useRealTimers();
  });
});

describe('history undo', () => {
  it('a failing import leaves the cursor where it was', () => {
    vi.useFakeTimers();
    let doc = { title: 'a' };
    let failing = false;
    history.init({ buildFn: () => doc, importFn: () => { if (failing) throw new Error('bad snapshot'); } });
    doc = { title: 'b' };
    listeners[AppEvents.REINIT_FORM].forEach((fn) => fn({}));
    vi.advanceTimersByTime(500);
    expect(history.canUndo()).toBe(true);
    failing = true;
    expect(() => history.undo()).toThrow('bad snapshot');
    expect(history.canUndo()).toBe(true); // still at the newest snapshot
    expect(history.canRedo()).toBe(false);
    vi.useRealTimers();
  });

  it('a refused import (returns false) does not move the cursor either', () => {
    vi.useFakeTimers();
    let doc = { title: 'a' };
    history.init({ buildFn: () => doc, importFn: () => false });
    doc = { title: 'b' };
    listeners[AppEvents.REINIT_FORM].forEach((fn) => fn({}));
    vi.advanceTimersByTime(500);
    history.undo();
    expect(history.canRedo()).toBe(false);
    expect(history.canUndo()).toBe(true);
    vi.useRealTimers();
  });
});

describe('history and the FHIR version', () => {
  it('a version switch is a step of its own, and undo switches back', () => {
    vi.useFakeTimers();
    let target = 'R4';
    history.init({ buildFn: () => ({ title: 'v' }), importFn: () => {}, version: { get: () => target, set: (v) => { target = v; } } });
    target = 'R5';
    listeners[AppEvents.FHIR_VERSION_CHANGED].forEach((fn) => fn({ detail: { source: 'user' } }));
    vi.advanceTimersByTime(500);
    history.undo();
    expect(target).toBe('R4');
    history.redo();
    expect(target).toBe('R5');
    vi.useRealTimers();
  });
});
