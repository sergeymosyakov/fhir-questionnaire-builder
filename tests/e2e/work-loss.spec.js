// ── E2E: edits and drafts are not lost ───────────────────────────────────────
// Undo, autosave, delete and cloud save must not destroy work.
//
// ── data-testid registry ─────────────────────────────────────────────────────
//   fhir-file-input, undo-btn, redo-btn, action-note, design-note-input,
//   node-gear-btn, node-delete-btn, preview-search-input, cloud-save-btn
// ─────────────────────────────────────────────────────────────────────────────

import { test, expect } from '@playwright/test';
import { freshStart, waitForLoad } from './helpers/builder.js';
import { loadFixtureFile } from './helpers/load-fixture.js';
import { openDropdownItem } from './helpers/dropdown.js';

const form = (title, items, url = 'http://example.org/q/work-loss', extra = {}) => ({
  name: `${title}.json`,
  mimeType: 'application/json',
  buffer: Buffer.from(JSON.stringify({ resourceType: 'Questionnaire', status: 'draft', url, title, item: items, ...extra }, (k, v) => (k === 'url' && !v ? undefined : v))),
});
const text = (linkId, label) => ({ linkId, type: 'string', text: label });
const node = (page, linkId) => page.locator(`[data-testid="tree-container"] [data-node-id="${linkId}"]`);

async function setNote(page, linkId, value) {
  await node(page, linkId).getByTestId('action-note').click();
  await page.getByTestId('design-note-input').fill(value);
  await page.getByTestId('designNoteModalApply').click();
}

async function noteOf(page, linkId) {
  await node(page, linkId).getByTestId('action-note').click();
  const value = await page.getByTestId('design-note-input').inputValue();
  await page.getByTestId('designNoteModalCancel').click();
  return value;
}

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => { if (!sessionStorage.getItem('kept')) { localStorage.clear(); sessionStorage.setItem('kept', '1'); } });
});

test('undo and redo bring back a design note', async ({ page }) => {
  await freshStart(page);
  await loadFixtureFile(page, form('Note', [text('a', 'First')]));
  await setNote(page, 'a', 'keep me');
  await expect(page.getByTestId('undo-btn')).toBeEnabled(); // the first note is recorded as its own step
  await setNote(page, 'a', 'keep me too');
  await expect(page.getByTestId('undo-btn')).toBeEnabled();
  await page.keyboard.press('Control+z');
  await expect.poll(() => noteOf(page, 'a')).toBe('keep me');
  await page.keyboard.press('Control+y');
  await expect.poll(() => noteOf(page, 'a')).toBe('keep me too');
});

test('undo and redo work for a form with meta and no url', async ({ page }) => {
  await page.clock.install();
  await freshStart(page);
  await loadFixtureFile(page, form('Meta', [text('a', 'First')], '', { meta: { profile: ['http://example.org/p'] } }));
  await setNote(page, 'a', 'one');
  await page.clock.runFor(1_000);
  await setNote(page, 'a', 'two');
  await page.clock.runFor(16_000); // history records, autosave adds its identifier
  await page.keyboard.press('Control+z');
  await expect.poll(() => noteOf(page, 'a')).toBe('one');
  await page.clock.runFor(16_000);
  await page.keyboard.press('Control+y');
  await expect.poll(() => noteOf(page, 'a')).toBe('two');
});

test('undoing a default value also takes it out of the preview', async ({ page }) => {
  await freshStart(page);
  await loadFixtureFile(page, form('Default', [{ ...text('a', 'First'), initial: [{ valueString: 'old' }] }]));
  const answer = page.locator('[data-preview-id="a"] textarea, [data-preview-id="a"] input').first();
  await expect(answer).toHaveValue('old');
  await expect(page.getByTestId('undo-btn')).toBeDisabled();
  await node(page, 'a').getByTestId('action-default').click();
  await page.getByTestId('initial-value-input').fill('new');
  await page.getByTestId('initialModalApply').click();
  await expect(answer).toHaveValue('new');
  await expect(page.getByTestId('undo-btn')).toBeEnabled();
  await page.keyboard.press('Control+z');
  await expect(answer).toHaveValue('old');
});

test('undo keeps the rows of a repeating group when a note on its question is undone', async ({ page }) => {
  await freshStart(page);
  await loadFixtureFile(page, form('Rows', [{ linkId: 'g', type: 'group', repeats: true, text: 'Rows', item: [text('a', 'First')] }]));
  const answer = page.locator('[data-preview-id="a"] textarea, [data-preview-id="a"] input').first();
  await answer.fill('row one');
  await page.getByTestId('preview-search-input').click();
  await setNote(page, 'a', 'a change to undo');
  await expect(page.getByTestId('undo-btn')).toBeEnabled();
  await page.keyboard.press('Control+z');
  await expect.poll(() => noteOf(page, 'a')).toBe('');
  await expect(page.locator('[data-preview-id="a"] textarea, [data-preview-id="a"] input').first()).toHaveValue('row one');
});

test('undo keeps the answers typed into the preview', async ({ page }) => {
  await freshStart(page);
  await loadFixtureFile(page, form('Answers', [text('a', 'First'), text('b', 'Second')]));
  const answer = page.locator('[data-preview-id="a"] textarea, [data-preview-id="a"] input').first();
  await answer.fill('typed answer');
  await page.getByTestId('preview-search-input').click();
  await setNote(page, 'b', 'a change to undo');
  await expect(page.getByTestId('undo-btn')).toBeEnabled();
  await page.keyboard.press('Control+z');
  await expect.poll(() => noteOf(page, 'b')).toBe('');
  await expect(page.locator('[data-preview-id="a"] textarea, [data-preview-id="a"] input').first()).toHaveValue('typed answer');
});

test('delete removes the clicked one of two questions with the same linkId', async ({ page }) => {
  await freshStart(page);
  await loadFixtureFile(page, form('Duplicates', [text('a', 'Kept question'), text('a', 'Removed question')]));
  await page.getByTestId('validateModalClose').click(); // the import reports the duplicate linkIds
  await page.getByTestId('node-gear-btn').filter({ visible: true }).nth(1).click();
  await page.getByTestId('node-delete-btn').filter({ visible: true }).click();
  await page.getByTestId('delete-confirm-del-btn').click();
  await expect(node(page, 'a')).toHaveCount(1);
  await expect(node(page, 'a')).toContainText('Kept question');
});

test('opening the original file again does not overwrite the draft with edits', async ({ page }) => {
  await page.clock.install();
  await freshStart(page);
  const original = form('Draft', [text('a', 'First')]);
  await loadFixtureFile(page, original);
  await setNote(page, 'a', 'edited');
  await page.clock.runFor(16_000);
  const draft = () => page.evaluate(() => localStorage.getItem('autosave:http://example.org/q/work-loss'));
  await expect.poll(draft).toContain('edited');

  await page.reload();
  await waitForLoad(page);
  await loadFixtureFile(page, original);
  await expect(node(page, 'a')).toBeVisible();
  await page.clock.runFor(16_000);
  expect(await draft()).toContain('edited');
});

test('a cloud save that ends after another form was opened leaves that form on its own row', async ({ page }) => {
  const exp = Math.floor(Date.now() / 1000) + 86_400;
  const user = { id: 'user-1', aud: 'authenticated', role: 'authenticated', app_metadata: {}, user_metadata: { user_name: 'e2e' } };
  const b64 = o => Buffer.from(JSON.stringify(o)).toString('base64url');
  const session = { access_token: `${b64({ alg: 'HS256' })}.${b64({ sub: user.id, exp })}.sig`, refresh_token: 'r', token_type: 'bearer', expires_in: 86_400, expires_at: exp, user };
  await page.addInitScript(s => localStorage.setItem('sb-rdwmpbqadytdbshavvrl-auth-token', s), JSON.stringify(session));

  const writes = [];
  let release;
  const held = new Promise(r => { release = r; });
  await page.route('**/*.supabase.co/**', async route => {
    const req = route.request();
    if (req.url().includes('/auth/v1/user')) return route.fulfill({ json: user });
    if (!req.url().includes('/rest/v1/questionnaires')) return route.fulfill({ status: 404, json: {} });
    writes.push({ method: req.method(), title: req.postDataJSON()?.title });
    if (writes.length === 1) await held;
    return route.fulfill({ json: { id: `row-${writes.length}`, title: 'x' } });
  });

  await freshStart(page);
  const save = async () => {
    await openDropdownItem(page, 'export-btn', 'cloud-save-btn');
  };
  await loadFixtureFile(page, form('Form A', [text('a', 'A')], ''));
  await save();
  await expect.poll(() => writes.length).toBe(1);
  await loadFixtureFile(page, form('Form B', [text('b', 'B')], ''));
  await expect(node(page, 'b')).toBeVisible();
  release();
  await page.getByTestId('notif-ok').click(); // "Saved to cloud" for Form A
  await save();
  await expect.poll(() => writes.length).toBe(2);
  expect(writes[1]).toEqual({ method: 'POST', title: 'Form B' });
});

test('a setting that comes from the cloud can be reset there', async ({ page }) => {
  const exp = Math.floor(Date.now() / 1000) + 86_400;
  const user = { id: 'user-1', aud: 'authenticated', role: 'authenticated', app_metadata: {}, user_metadata: { user_name: 'e2e' } };
  const b64 = o => Buffer.from(JSON.stringify(o)).toString('base64url');
  const session = { access_token: `${b64({ alg: 'HS256' })}.${b64({ sub: user.id, exp })}.sig`, refresh_token: 'r', token_type: 'bearer', expires_in: 86_400, expires_at: exp, user };
  await page.addInitScript(s => localStorage.setItem('sb-rdwmpbqadytdbshavvrl-auth-token', s), JSON.stringify(session));
  await page.addInitScript(() => localStorage.removeItem('fhirqb.server.corsProxyUrl'));
  const writes = [];
  await page.route('**/*.supabase.co/**', route => {
    const req = route.request();
    if (req.url().includes('/auth/v1/user')) return route.fulfill({ json: user });
    if (!req.url().includes('/rest/v1/user_settings')) return route.fulfill({ status: 404, json: {} });
    if (req.method() !== 'GET') { writes.push(req.postDataJSON().server_config); return route.fulfill({ status: 201, body: '' }); }
    return route.fulfill({ json: [{ server_config: { fhirBaseUrl: 'https://cloud.example/fhir', corsProxyUrl: 'https://my-proxy.example' } }] });
  });

  await page.goto('/settings.html');
  const reset = page.locator('[data-reset="corsProxyUrl"]');
  await expect(reset).toBeEnabled();
  await reset.click();
  await expect(reset).toBeDisabled();
  await expect.poll(() => writes.length).toBe(1);
  expect(writes[0]).toEqual({ fhirBaseUrl: 'https://cloud.example/fhir' });
});

test('saving settings twice after a failed cloud read keeps what the cloud holds', async ({ page }) => {
  const exp = Math.floor(Date.now() / 1000) + 86_400;
  const user = { id: 'user-1', aud: 'authenticated', role: 'authenticated', app_metadata: {}, user_metadata: { user_name: 'e2e' } };
  const b64 = o => Buffer.from(JSON.stringify(o)).toString('base64url');
  const session = { access_token: `${b64({ alg: 'HS256' })}.${b64({ sub: user.id, exp })}.sig`, refresh_token: 'r', token_type: 'bearer', expires_in: 86_400, expires_at: exp, user };
  await page.addInitScript(s => localStorage.setItem('sb-rdwmpbqadytdbshavvrl-auth-token', s), JSON.stringify(session));

  await page.addInitScript(() => localStorage.removeItem('fhirqb.server.corsProxyUrl'));
  let readsFail = true;
  const writes = [];
  await page.route('**/*.supabase.co/**', route => {
    const req = route.request();
    if (req.url().includes('/auth/v1/user')) return route.fulfill({ json: user });
    if (!req.url().includes('/rest/v1/user_settings')) return route.fulfill({ status: 404, json: {} });
    if (req.method() !== 'GET') { writes.push(req.postDataJSON().server_config); return route.fulfill({ status: 201, body: '' }); }
    if (readsFail) return route.fulfill({ status: 400, json: { message: 'down' } });
    return route.fulfill({ json: [{ server_config: { fhirBaseUrl: 'https://cloud.example/fhir', corsProxyUrl: 'https://my-proxy.example' } }] });
  });

  await page.goto('/settings.html');
  await expect(page.getByTestId('settings-save-status')).toBeEmpty();
  await page.waitForLoadState('networkidle');
  readsFail = false;
  for (const n of [1, 2]) {
    await page.getByTestId('settings-save-btn').click();
    await expect.poll(() => writes.length).toBe(n);
  }
  for (const saved of writes) expect(saved).toEqual({ fhirBaseUrl: 'https://cloud.example/fhir', corsProxyUrl: 'https://my-proxy.example' });
});
