// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest';
import { ChoiceNode } from '../js/nodes/choice-node.js';
import { terminologyService } from '../js/fhir/terminology-service.js';

const deferred = () => { let resolve; const promise = new Promise(r => { resolve = r; }); return { promise, resolve }; };

describe('lookup dropdown: out-of-order responses', () => {
  afterEach(() => { vi.restoreAllMocks(); document.body.innerHTML = ''; });

  it('keeps the results of the latest search when an earlier one resolves last', async () => {
    const first = deferred(), second = deferred();
    vi.spyOn(terminologyService, 'getServer').mockReturnValue('http://tx');
    vi.spyOn(terminologyService, 'expandWithFilter')
      .mockReturnValueOnce(first.promise)
      .mockReturnValueOnce(second.promise);

    const node = new ChoiceNode({ id: 'q', title: 'Q' });
    node._answerValueSet = 'http://vs';
    node._itemControl = 'lookup';
    const ctx = { getValue: () => '', setValue: () => {}, onChange: () => {}, _reCalc: () => {}, _fpCtx: {} };
    const wrap = node.buildControl(ctx);
    document.body.append(wrap);
    wrap.querySelector('.sc-trigger, [data-testid]')?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await new Promise(r => requestAnimationFrame(r));

    const input = document.querySelector('[data-testid="lookup-search"]');
    expect(input).not.toBeNull();
    await new Promise(r => setTimeout(r, 10)); // initial empty-filter search fired
    input.value = 'abc';
    input.dispatchEvent(new Event('input'));
    await new Promise(r => setTimeout(r, 350)); // debounced second search fired

    second.resolve([{ code: 'new', display: 'New' }]);
    await new Promise(r => setTimeout(r, 0));
    first.resolve([{ code: 'old', display: 'Old' }]);
    await new Promise(r => setTimeout(r, 0));

    const texts = [...document.querySelectorAll('.oc-opt')].map(e => e.textContent);
    expect(texts).toEqual(['New']);
  });

  it('searches on the questionnaire-level terminology server when the item has none of its own', async () => {
    const expand = vi.spyOn(terminologyService, 'expandWithFilter').mockResolvedValue([]);
    const node = new ChoiceNode({ id: 'q', title: 'Q' });
    node._answerValueSet = 'http://vs';
    node._itemControl = 'lookup';
    const ctx = { getValue: () => '', setValue: () => {}, onChange: () => {}, _reCalc: () => {}, _fpCtx: {}, questMeta: { preferredTermServer: 'https://tx.example.org/' } };
    const wrap = node.buildControl(ctx);
    document.body.append(wrap);
    wrap.querySelector('.sc-trigger, [data-testid]')?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await new Promise(r => requestAnimationFrame(r));
    await new Promise(r => setTimeout(r, 10));
    expect(expand).toHaveBeenCalledWith('http://vs', 'https://tx.example.org', expect.any(String));
  });
});
