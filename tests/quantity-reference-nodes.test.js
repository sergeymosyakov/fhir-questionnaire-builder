// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest';

vi.mock('../js/fhir/fhir-search.js', () => ({
  searchFhir: vi.fn(async () => [{ id: '1', display: 'Ann' }, { id: '2', display: 'Bob' }]),
}));

const { createItemNode } = await import('../js/nodes/index.js');
const { refTypeMismatch, refResourceType, parseRelativeRef } = await import('../js/fhir/form-checks.js');
const { createRefSearchAutocomplete } = await import('../js/ui/ref-search.js');

const UCUM = 'http://unitsofmeasure.org';
const makeCtx = (store, extra = {}) => ({
  getValue: () => store.v, setValue: (_id, v) => { store.v = v; },
  onChange() {}, _reCalc() {}, bus: null, ...extra,
});

afterEach(() => { document.body.innerHTML = ''; vi.useRealTimers(); });

describe('quantity answers', () => {
  it('editing the value keeps a stored unit display, code and system, not the comparator of the old number', () => {
    const node = createItemNode('quantity', { id: 'q' });
    const store = { v: { value: 70, unit: 'kilogram', system: UCUM, code: 'kg', comparator: '>' } };
    const wrap = node.buildControl(makeCtx(store));
    expect(wrap.querySelector('[data-testid=qty-unit-sel]').dataset.value).toBe('kg');
    const num = wrap.querySelector('input');
    num.value = '71';
    num.oninput();
    expect(store.v).toEqual({ value: 71, unit: 'kilogram', system: UCUM, code: 'kg' });
  });

  it('a unit that has a display and no code can be chosen', () => {
    const node = Object.assign(createItemNode('quantity', { id: 'q' }), { _unitOptions: [{ display: 'tablets' }, { display: 'drops' }] });
    const store = { v: { value: 2, unit: 'tablets' } };
    const wrap = node.buildControl(makeCtx(store));
    document.body.append(wrap);
    Element.prototype.scrollIntoView ??= () => {}; // jsdom has none
    wrap.querySelector('[data-testid=qty-unit-sel]').click();
    document.querySelector('[data-testid=csel-drop] [data-val=drops]').dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    expect(store.v).toEqual({ value: 2, unit: 'drops' });
  });
});

describe('reference answers', () => {
  const refNode = () => { const n = createItemNode('reference', { id: 'r' }); n.referenceResource = 'Patient'; return n; };

  it('refTypeMismatch reads the type of absolute references and ignores urn: and #contained', () => {
    expect(refResourceType('Patient/1')).toBe('Patient');
    expect(refResourceType('http://example.org/fhir/Patient/9')).toBe('Patient');
    expect(refResourceType('Patient/1/_history/2')).toBe('Patient');
    expect(refResourceType('urn:uuid:123')).toBe('');
    expect(refResourceType('#contained1')).toBe('');
    expect(refTypeMismatch({ reference: 'http://example.org/fhir/Patient/9' }, 'Patient')).toBe(false);
    expect(refTypeMismatch({ reference: 'urn:uuid:123' }, 'Patient')).toBe(false);
    expect(refTypeMismatch({ reference: '#c1' }, 'Patient')).toBe(false);
    expect(refTypeMismatch({ reference: 'Practitioner/1' }, 'Patient')).toBe(true);
    expect(refTypeMismatch({ reference: 'http://example.org/fhir/Practitioner/1' }, 'Patient')).toBe(true);
  });

  it('parseRelativeRef only splits Type/id', () => {
    expect(parseRelativeRef('Patient/1')).toEqual({ type: 'Patient', id: '1' });
    expect(parseRelativeRef('Patient/1/_history/2')).toEqual({ type: 'Patient', id: '1/_history/2' });
    expect(parseRelativeRef('http://x/Patient/1')).toBeNull();
    expect(parseRelativeRef('urn:uuid:1')).toBeNull();
  });

  it('an absolute reference is shown whole and raises no type error', () => {
    const store = { v: { reference: 'http://example.org/fhir/Patient/9' } };
    const wrap = refNode().buildControl(makeCtx(store));
    expect(wrap.querySelector('.ref-id-input').value).toBe('http://example.org/fhir/Patient/9');
    expect(wrap.querySelector('[data-testid=ref-type-error]').textContent).toBe('');
  });

  it('a urn: reference is not rewritten when the field is touched without changing it', () => {
    const store = { v: { reference: 'urn:uuid:123', display: 'Ann' } };
    const wrap = refNode().buildControl(makeCtx(store));
    wrap.querySelector('.ref-id-input').oninput();
    expect(store.v).toEqual({ reference: 'urn:uuid:123', display: 'Ann' });
  });

  it('an unchanged Type/id keeps its display; another id starts clean', () => {
    const store = { v: { reference: 'Patient/1', display: 'Ann Smith' } };
    const wrap = refNode().buildControl(makeCtx(store));
    const input = wrap.querySelector('.ref-id-input');
    input.oninput();
    expect(store.v).toEqual({ reference: 'Patient/1', display: 'Ann Smith' });
    input.value = '2';
    input.oninput();
    expect(store.v).toEqual({ reference: 'Patient/2' });
  });

  it('controls rebuilt without a search leave no dropdown behind', () => {
    const node = refNode();
    const store = { v: undefined };
    let prev;
    for (let i = 0; i < 5; i++) {
      prev?.remove();
      prev = node.buildControl(makeCtx(store, { fhirBase: 'http://fhir.example' }));
      document.body.append(prev);
    }
    expect(document.querySelectorAll('[data-testid=ref-search-drop]')).toHaveLength(0);
  });

  it('repeating rows built before they are attached each keep a working search', async () => {
    vi.useFakeTimers();
    const node = refNode();
    const store = { v: undefined };
    const rows = [0, 1, 2].map(() => node.buildControl(makeCtx(store, { fhirBase: 'http://fhir.example' })));
    rows.forEach(r => document.body.append(r)); // attached only after all are built, as the preview does
    const input = rows[0].querySelector('.ref-id-input');
    input.value = 'a';
    input.dispatchEvent(new Event('input'));
    await vi.advanceTimersByTimeAsync(400);
    expect(document.querySelectorAll('[data-testid=ref-search-item]')).toHaveLength(2);
  });

  it('a versioned relative reference keeps its _history part when touched', () => {
    const store = { v: { reference: 'Patient/1/_history/2' } };
    const wrap = refNode().buildControl(makeCtx(store));
    expect(wrap.querySelector('.ref-id-input').value).toBe('1/_history/2');
    wrap.querySelector('.ref-id-input').oninput();
    expect(store.v).toEqual({ reference: 'Patient/1/_history/2' });
    expect(refTypeMismatch(store.v, 'Patient')).toBe(false);
  });
});

describe('reference search by keyboard', () => {
  const setup = async () => {
    vi.useFakeTimers();
    const input = document.createElement('input');
    document.body.append(input);
    const onSelect = vi.fn();
    createRefSearchAutocomplete(input, { getResourceType: () => 'Patient', getContext: () => ({ fhirBase: 'http://f' }), onSelect });
    input.value = 'a';
    input.dispatchEvent(new Event('input'));
    await vi.advanceTimersByTimeAsync(400);
    return { input, onSelect };
  };
  const key = (el, k) => { const e = new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true }); el.dispatchEvent(e); return e; };

  it('ArrowDown then Enter picks a result without the mouse', async () => {
    const { input, onSelect } = await setup();
    expect(input.getAttribute('role')).toBe('combobox');
    expect(input.getAttribute('aria-expanded')).toBe('true');
    expect(document.querySelectorAll('[data-testid=ref-search-drop]')).toHaveLength(1);
    key(input, 'ArrowDown');
    key(input, 'ArrowDown');
    expect(input.getAttribute('aria-activedescendant')).toBeTruthy();
    key(input, 'Enter');
    expect(onSelect).toHaveBeenCalledWith({ id: '2', display: 'Bob' }, input);
    expect(input.getAttribute('aria-expanded')).toBe('false');
  });

  it('a field removed while its search is pending shows no list', async () => {
    vi.useFakeTimers();
    const input = document.createElement('input');
    document.body.append(input);
    createRefSearchAutocomplete(input, { getResourceType: () => 'Patient', getContext: () => ({ fhirBase: 'http://f' }), onSelect: vi.fn() });
    input.value = 'a';
    input.dispatchEvent(new Event('input'));
    input.remove(); // the row was re-rendered
    await vi.advanceTimersByTimeAsync(400);
    expect(document.querySelectorAll('[data-testid=ref-search-drop]')).toHaveLength(0);
  });

  it('ArrowUp from the top wraps to the last result', async () => {
    const { input, onSelect } = await setup();
    key(input, 'ArrowUp');
    key(input, 'Enter');
    expect(onSelect).toHaveBeenCalledWith({ id: '2', display: 'Bob' }, input);
  });

  it('Enter with no result chosen does nothing, Escape closes the list and stops there', async () => {
    const { input, onSelect } = await setup();
    const enter = key(input, 'Enter');
    expect(onSelect).not.toHaveBeenCalled();
    expect(enter.defaultPrevented).toBe(false);
    const outer = vi.fn();
    document.addEventListener('keydown', outer);
    key(input, 'Escape');
    expect(outer).not.toHaveBeenCalled();
    expect(input.getAttribute('aria-expanded')).toBe('false');
    document.removeEventListener('keydown', outer);
  });
});
