// @vitest-environment jsdom
// A failed storage write must not announce a save; a clear waits for the write in flight.
import { describe, it, expect, vi } from 'vitest';

const setItem = vi.fn(async () => { throw new Error('quota'); });
const removeItem = vi.fn();
vi.mock('../js/storage/storage.js', () => ({
  setItem, getItem: vi.fn(async () => null), removeItem, keys: vi.fn(async () => []),
}));
let title = 'T';
let url = 'http://x/q';
const meta = { _rawIdentifier: [] };
const q = () => ({ url, title, identifier: [...meta._rawIdentifier], item: [{ linkId: '1' }] });
const versioned = () => ({ ...q(), extension: [{ url: 'target', valueCode: '5.0' }] });
vi.mock('../js/fhir/export.js', () => ({ buildFHIRObject: q, buildFHIRObjectVersioned: versioned }));
const showWarn = vi.fn();
vi.mock('../js/ui/toast.js', () => ({ showWarn }));

const { AppEvents } = await import('../js/events.js');
const { init, clearDraft } = await import('../js/ui/autosave.js');

describe('autosave', () => {
  it('does not dispatch AUTOSAVE_SAVED when the write rejects', async () => {
    vi.useFakeTimers();
    document.dispatchEvent(new CustomEvent(AppEvents.APP_CONTEXT_READY, { detail: { questDoc: { meta } } }));
    const saved = vi.fn();
    document.addEventListener(AppEvents.AUTOSAVE_SAVED, saved);
    await init();
    await vi.advanceTimersByTimeAsync(15_000);
    expect(setItem).toHaveBeenCalled();
    expect(saved).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(15_000);
    expect(showWarn).toHaveBeenCalledTimes(1); // said once, not every 15 s
    vi.useRealTimers();
  });

  it('stores the identifier a draft without a url is filed under', async () => {
    vi.useFakeTimers();
    setItem.mockClear();
    setItem.mockImplementation(async () => {});
    url = undefined;
    title = 'no url';
    await init();
    await vi.advanceTimersByTimeAsync(15_000);
    const [key, value] = setItem.mock.calls[0];
    expect(key).toBe(`autosave:${JSON.parse(value).identifier[0].value}`);
    url = 'http://x/q';
    title = 'T';
    vi.useRealTimers();
  });

  it('clearDraft removes the slot only after a slow write has finished', async () => {
    vi.useFakeTimers();
    let release;
    setItem.mockImplementation(() => new Promise(r => { release = r; }));
    await init();
    removeItem.mockClear(); // init() drops the legacy keys
    await vi.advanceTimersByTimeAsync(15_000); // write starts and hangs
    const cleared = clearDraft();
    await Promise.resolve();
    expect(removeItem).not.toHaveBeenCalled();
    release(); // first setItem done; second one hangs again, so release it too
    await vi.advanceTimersByTimeAsync(0);
    release();
    await cleared;
    expect(removeItem).toHaveBeenCalledWith('autosave:http://x/q');
    vi.useRealTimers();
  });

  it('keeps the draft in the chosen FHIR version', async () => {
    vi.useFakeTimers();
    setItem.mockClear();
    title = 'Edited';
    setItem.mockImplementation(async () => {});
    await init();
    await vi.advanceTimersByTimeAsync(15_000);
    expect(JSON.parse(setItem.mock.calls.find(c => c[0] === 'autosave:http://x/q')[1]).extension[0].valueCode).toBe('5.0');
    vi.useRealTimers();
  });
});
