// @vitest-environment jsdom
// Behaviour fixed after the second pass over the pre-release review.
import { describe, it, expect, vi, afterEach } from 'vitest';

const showWarn = vi.fn();
vi.mock('../js/ui/toast.js', () => ({ showWarn, showError: vi.fn(), showInfo: vi.fn() }));
let release;
vi.mock('../js/fhir/templates.js', () => ({ loadTemplateGroup: () => new Promise(r => { release = r; }), loadTemplateLibrary: async () => [] }));

const { AppEvents, EventState } = await import('../js/events.js');
const { createItemNode } = await import('../js/nodes/index.js');
const { renameLinkId } = await import('../js/builder/linkid-rename.js');
const { TemplateInsert } = await import('../js/ui/template-insert.js');
const { createCustomSelect } = await import('../js/ui/custom-select.js');
const worker = (await import('../scripts/cors-proxy.worker.js')).default;

afterEach(() => { document.body.innerHTML = ''; });

describe('renaming a linkId', () => {
  const form = () => {
    const source = createItemNode('checkbox', { id: 'a', title: 'A' });
    const other = createItemNode('text', { id: 'b', title: 'B' });
    other.enableWhen = [{ question: 'a', operator: '=', answerBoolean: true }];
    other.enableWhenExpression = "%resource.item.where(linkId='a').exists()";
    source.id = 'smoker';
    return { tree: [source, other], variables: [{ name: 'v', expression: "item.where(linkId = 'a')" }],
      translations: { fr: { title: '', items: { a: 'Un', 'a-help': 'Aide', ab: 'x' }, opts: { a__y: 'Oui' } } } };
  };

  it('moves conditions, expressions and translations to the new id', () => {
    const doc = form();
    expect(renameLinkId(doc.tree[0], 'a', doc)).toBe(true);
    expect(doc.tree[1].enableWhen[0].question).toBe('smoker');
    expect(doc.tree[1].enableWhenExpression).toContain("linkId='smoker'");
    expect(doc.variables[0].expression).toContain("'smoker'");
    expect(doc.translations.fr.items).toEqual({ smoker: 'Un', 'smoker-help': 'Aide', ab: 'x' });
    expect(doc.translations.fr.opts).toEqual({ smoker__y: 'Oui' });
  });

  it.each([['another item still has the old id', 'a'], ['the new id is taken', 'smoker']])('leaves everything when %s', (_name, id) => {
    const doc = form();
    doc.tree.push(createItemNode('text', { id, title: 'C' }));
    expect(renameLinkId(doc.tree[0], 'a', doc)).toBe(false);
    expect(doc.tree[1].enableWhen[0].question).toBe('a');
  });
});

describe('a template that arrives late', () => {
  it('is not inserted into the form opened meanwhile', async () => {
    const questDoc = { tree: [], meta: {}, contained: [] };
    EventState._set(AppEvents.APP_CONTEXT_READY, { questDoc });
    const inserter = new TemplateInsert();
    const done = inserter._insertEntry({ name: 'PHQ-9' }, null);
    document.dispatchEvent(new CustomEvent(AppEvents.QUESTIONNAIRE_LOADED, { detail: { questDoc } }));
    release({ linkId: 'g', type: 'group' });
    await done;
    expect(questDoc.tree).toEqual([]);
    expect(showWarn).toHaveBeenCalledWith(expect.stringContaining('PHQ-9'));
  });
});

describe('custom select', () => {
  it('closes on Tab and stops taking keys', () => {
    const select = createCustomSelect({ items: [{ value: 'a', label: 'A' }, { value: 'b', label: 'B' }], value: 'a', testid: 's' });
    Element.prototype.scrollIntoView = () => {};
    document.body.append(select.el);
    select.el.click();
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true }));
    expect(document.querySelector('[data-testid="csel-drop"]')).toBeNull();
    const next = new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true });
    document.body.dispatchEvent(next);
    expect(next.defaultPrevented).toBe(false);
  });
});

describe('CORS proxy rate limit', () => {
  const request = () => new Request('https://proxy.example/?url=' + encodeURIComponent('http://not-https.example/x'),
    { headers: { Origin: 'https://fhirbuilder.com', 'CF-Connecting-IP': '203.0.113.7' } });

  it('answers 429 once the caller is over the limit', async () => {
    const limit = vi.fn(async () => ({ success: false }));
    const res = await worker.fetch(request(), { RATE_LIMITER: { limit } });
    expect(res.status).toBe(429);
    expect(limit).toHaveBeenCalledWith({ key: '203.0.113.7' });
  });

  it.each([['within the limit', { RATE_LIMITER: { limit: async () => ({ success: true }) } }], ['without the binding', {}]])('goes on %s', async (_name, env) => {
    expect((await worker.fetch(request(), env)).status).toBe(403); // the https check comes next
  });
});
