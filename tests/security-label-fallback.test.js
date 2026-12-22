// ── Security: markdown label fallback never uses innerHTML without sanitizer ─
import { describe, it, expect, vi, afterEach } from 'vitest';
import { BaseNode } from '../js/nodes/base-node.js';

function fakeEl() {
  return { innerHTML: '', textContent: '' };
}

const rc = { activeLanguage: 'fr', translations: { fr: { markdown: { q1: '<img src=x onerror=alert(1)>' } } } };

afterEach(() => vi.unstubAllGlobals());

describe('BaseNode._applyLabelContent translated markdown', () => {
  it('uses textContent when DOMPurify is missing', () => {
    vi.stubGlobal('window', { marked: { parseInline: s => s } });
    const el = fakeEl();
    new BaseNode({ id: 'q1' })._applyLabelContent(el, rc);
    expect(el.innerHTML).toBe('');
    expect(el.textContent).toBe(rc.translations.fr.markdown.q1);
  });

  it('uses textContent when marked is missing', () => {
    vi.stubGlobal('window', { DOMPurify: { sanitize: s => s } });
    const el = fakeEl();
    new BaseNode({ id: 'q1' })._applyLabelContent(el, rc);
    expect(el.innerHTML).toBe('');
    expect(el.textContent).toBe(rc.translations.fr.markdown.q1);
  });

  it('sanitizes parsed markdown when both libs are present', () => {
    vi.stubGlobal('window', { DOMPurify: { sanitize: s => `S(${s})` }, marked: { parseInline: s => `P(${s})` } });
    const el = fakeEl();
    new BaseNode({ id: 'q1' })._applyLabelContent(el, rc);
    expect(el.innerHTML).toBe(`S(P(${rc.translations.fr.markdown.q1}))`);
  });
});

describe('BaseNode._applyLabelContent original rendering', () => {
  const purify = { sanitize: s => `S(${s})` };
  const marked = { parseInline: s => `P(${s})` };
  const apply = (libs, props) => {
    vi.stubGlobal('window', libs);
    const el = fakeEl();
    Object.assign(new BaseNode({ id: 'q1', title: 'Plain title' }), props)._applyLabelContent(el, null);
    return el;
  };
  it('shows the plain title as text when neither rendering is set', () => {
    const el = apply({ DOMPurify: purify, marked }, {});
    expect(el.innerHTML).toBe('');
    expect(el.textContent).toBe('Plain title');
  });
  it('sanitizes rendering-xhtml', () => {
    expect(apply({ DOMPurify: purify, marked }, { _renderXhtml: '<b>x</b>' }).innerHTML).toBe('S(<b>x</b>)');
  });
  it('parses and sanitizes rendering-markdown', () => {
    expect(apply({ DOMPurify: purify, marked }, { _renderMarkdown: '*x*' }).innerHTML).toBe('S(P(*x*))');
  });
  it('prefers rendering-xhtml over rendering-markdown', () => {
    expect(apply({ DOMPurify: purify, marked }, { _renderXhtml: '<b>x</b>', _renderMarkdown: '*x*' }).innerHTML).toBe('S(<b>x</b>)');
  });
  it('falls back to the title as text when the sanitiser is missing', () => {
    const el = apply({ marked }, { _renderXhtml: '<img src=x onerror=alert(1)>', _renderMarkdown: '*x*' });
    expect(el.innerHTML).toBe('');
    expect(el.textContent).toBe('Plain title');
  });
  it('does not call the parser when the sanitiser is missing', () => {
    const parseInline = vi.fn();
    apply({ marked: { parseInline } }, { _renderMarkdown: '*x*' });
    expect(parseInline).not.toHaveBeenCalled();
  });
});
