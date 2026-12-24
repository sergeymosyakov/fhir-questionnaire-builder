// @vitest-environment jsdom
// Behaviour fixed after the second pass over the pre-release review.
import { describe, it, expect, vi, afterEach } from 'vitest';

const showWarn = vi.fn();
vi.mock('../js/ui/toast.js', () => ({ showWarn, showError: vi.fn(), showInfo: vi.fn() }));
let release;
vi.mock('../js/auth/auth.js', () => ({ onAuthChange: vi.fn(), signOut: vi.fn(), signInWithGitHub: vi.fn() }));
vi.mock('../js/auth/supabase-client.js', () => ({ supabase: {} }));
vi.mock('../js/ui/progress.js', () => ({ progress: { show: vi.fn(), hide: vi.fn(), update: vi.fn() } }));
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

describe('the linkId field', () => {
  const setup = async () => {
    const { buildLinkIdInput } = await import('../js/builder/builder-helpers.js');
    const source = createItemNode('checkbox', { id: 'a', title: 'A' });
    const other = createItemNode('text', { id: 'b', title: 'B' });
    other.enableWhen = [{ question: 'a', operator: '=', answerBoolean: true }];
    EventState._set(AppEvents.APP_CONTEXT_READY, { questDoc: { tree: [source, other], meta: {}, variables: [], translations: {} } });
    const input = buildLinkIdInput(source);
    const type = (value) => { input.value = value; input.dispatchEvent(new Event('input')); input.dispatchEvent(new Event('change')); };
    return { source, other, input, type };
  };

  it('keeps the old id while typing and takes it back when left empty', async () => {
    const { source, other, input, type } = await setup();
    input.value = 'ab';
    input.dispatchEvent(new Event('input'));
    expect(source.id).toBe('a');
    type('');
    expect([source.id, input.value, other.enableWhen[0].question]).toEqual(['a', 'a', 'a']);
  });

  it('moves the references after a taken id is corrected', async () => {
    const { other, type } = await setup();
    type('b');
    expect(other.enableWhen[0].question).toBe('a');
    other.id = 'b';
    type('c');
    expect(other.enableWhen[0].question).toBe('c');
  });

  it('still knows the old id after the card was rebuilt', async () => {
    const { buildLinkIdInput } = await import('../js/builder/builder-helpers.js');
    const { source, other, type } = await setup();
    type('b');
    const rebuilt = buildLinkIdInput(source);
    other.id = 'z';
    other.enableWhen[0].question = 'a';
    rebuilt.value = 'c';
    rebuilt.dispatchEvent(new Event('change'));
    expect(other.enableWhen[0].question).toBe('c');
  });

  it('moves references of later renames after a duplicate was corrected', async () => {
    const { source, other, type } = await setup();
    other.id = 'a'; // two items share "a": the condition below belongs to the one that keeps it
    type('c');
    other.enableWhen[0].question = 'c';
    type('d');
    expect(other.enableWhen[0].question).toBe('d');
  });

  it('leaves the help translation of another item alone', () => {
    const helped = createItemNode('text', { id: 'q__x', title: '' });
    const doc = { tree: [createItemNode('text', { id: 'q2', title: '' }), helped], translations: { fr: { items: { 'q__x-help': 'Aide' } } } };
    renameLinkId(doc.tree[0], 'q', doc);
    expect(doc.translations.fr.items).toEqual({ 'q__x-help': 'Aide' });
  });

  it('leaves the translations of a linkId that only starts alike', async () => {
    const doc = { tree: [createItemNode('text', { id: 'q2', title: '' }), createItemNode('text', { id: 'q__1', title: '' })],
      translations: { fr: { items: { q: 'x', q__1: 'y' }, opts: { q__a: 'A', q__1__a: 'B' } } } };
    renameLinkId(doc.tree[0], 'q', doc);
    expect(doc.translations.fr.items).toEqual({ q2: 'x', q__1: 'y' });
    expect(doc.translations.fr.opts).toEqual({ q2__a: 'A', q__1__a: 'B' });
  });
});

describe('preview search', () => {
  it('keeps the current match over a re-render and does not scroll again', async () => {
    const { PreviewSearch } = await import('../js/ui/search.js');
    const scroll = Element.prototype.scrollIntoView = vi.fn();
    document.body.innerHTML = '<input id="i"><button id="p"></button><button id="n"></button><span id="c"></span><div id="f"><div data-preview-id="1">x</div><div data-preview-id="2">x</div></div>';
    const $ = (id) => document.getElementById(id);
    const search = new PreviewSearch({ els: { input: $('i'), prevBtn: $('p'), nextBtn: $('n'), counter: $('c'), lform: $('f'), fhirJsonView: null, searchWrap: null } });
    $('i').value = 'x';
    search._onInput();
    search._navigate(1);
    scroll.mockClear();
    search.refresh();
    expect($('c').textContent).toBe('2 / 2');
    expect(scroll).not.toHaveBeenCalled();
    search.destroy();
  });
});

describe('cloud save after signing in', () => {
  it('appears for a form that was already open', async () => {
    const { AuthPanel } = await import('../js/ui/auth-panel.js');
    const panel = Object.create(AuthPanel.prototype);
    const userMenu = { el: document.createElement('div'), setUser: (u) => { userMenu.el.style.display = u ? '' : 'none'; } };
    userMenu.setUser(null);
    Object.assign(panel, { _userMenu: userMenu, _signInBtn: document.createElement('button'), _cloudSaveBtn: document.createElement('div') });
    panel._cloudSaveBtn.style.display = 'none';
    panel._initReactive();
    AuthPanel._questDocTree = [{}];
    panel._setAuthUI({ user_metadata: {} });
    expect(panel._cloudSaveBtn.style.display).toBe('');
    AuthPanel._questDocTree = null;
  });
});

describe('default value of a quantity with answer options', () => {
  it('says why there is nothing to set', async () => {
    await import('../js/ui/modals/initial-sections/init-value.js');
    const { INITIAL_SECTIONS } = await import('../js/ui/modals/initial-sections/registry.js');
    const node = { itemType: 'quantity', _nonChoiceOptions: true, _rawAnswerOptions: [] };
    const host = document.createElement('div');
    host.append(INITIAL_SECTIONS.find((s) => s.constructor.name === 'InitValueSection').build({ node }));
    expect(host.querySelector('[data-testid="initial-quantity-options-hint"]')).not.toBeNull();
    expect(host.querySelector('[data-testid="initial-number-input"]')).toBeNull();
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

describe('a patient flag that holds a formula', () => {
  it('can be set to No, and stays as written while untouched', async () => {
    const { PatientProfile } = await import('../js/ui/patient-panel.js');
    document.body.innerHTML = '<div data-mount="patient-preset"></div>';
    const applied = vi.fn();
    document.addEventListener(AppEvents.VARIABLES_APPLY, applied);
    const panel = new PatientProfile();
    const vars = [{ name: 'smoker', expression: '%age > 1' }];
    panel._modal.open(vars);
    panel._modal._apply();
    expect(applied).not.toHaveBeenCalled();
    panel._modal.open(vars);
    const box = document.querySelector('[data-testid="patient-ctx-smoker"]');
    expect(box.indeterminate).toBe(true);
    box.click();
    box.click();
    panel._modal._apply();
    expect(applied.mock.calls[0][0].detail.variables).toContainEqual({ name: 'smoker', expression: 'false' });
    document.removeEventListener(AppEvents.VARIABLES_APPLY, applied);
  });
});
