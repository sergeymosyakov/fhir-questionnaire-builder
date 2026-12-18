// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest';
import { open } from '../js/ui/modals/library-modal.js';

const DATA = [{ id: 'g', label: 'G', items: [
  { label: 'Q1', file: 'a.json', type: 'questionnaire' },
  { label: 'R1', file: 'b.json', type: 'redcap' },
] }];

describe('library modal opened twice while the first fetch is pending', () => {
  afterEach(() => { vi.unstubAllGlobals(); document.body.innerHTML = ''; });

  it('an earlier open whose fetch resolves last does not overwrite the latest open', async () => {
    const resolvers = [];
    vi.stubGlobal('fetch', vi.fn(() => new Promise(res => resolvers.push(() => res({ ok: true, json: () => Promise.resolve(DATA) })))));
    open('g', null, 'questionnaire');
    open('g', null, 'redcap');
    resolvers[1]();
    await new Promise(r => setTimeout(r, 0));
    resolvers[0]();
    await new Promise(r => setTimeout(r, 0));
    expect([...document.querySelectorAll('.lib-item')].map(e => e.dataset.type)).toEqual(['redcap']);
  });
});
