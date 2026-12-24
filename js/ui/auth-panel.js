// ── Auth + Cloud panel ────────────────────────────────────────────────────────
// Owns the sign-in button + composes a UserMenu (avatar/Sign out dropdown) in
// the top bar. Manages auth state changes and cloud save / load operations.
// Cloud save/load triggered via CLOUD_SAVE_REQUESTED / CLOUD_LOAD_REQUESTED events.
// Mount: pass an empty container element from app.js.
import * as auth from '../auth/auth.js';
import { AppEvents, EventState } from '../events.js';
import * as storage from '../storage/storage.js';
import * as cloudModal from './modals/cloud-modal.js';
import { confirmModal } from './modals/confirm-modal.js';
import * as progress from './progress.js';
import { buildFHIRObject } from '../fhir/export.js';
import * as autosave from './autosave.js';
import { UserMenu } from './menus/user-menu.js';

const _GITHUB_SVG = '<svg width="13" height="13" viewBox="0 0 16 16" fill="currentColor">'
  + '<path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38'
  + ' 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15'
  + '-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07'
  + '-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0'
  + ' .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82'
  + '.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73'
  + '.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.013 8.013 0 0016 8c0-4.42-3.58-8-8-8z"/>'
  + '</svg>';

export class AuthPanel {
  static _questDocTree = null;  // snapshot from QUESTIONNAIRE_LOADED

  static {
    if (typeof document !== 'undefined') {
      const _update = e => { AuthPanel._questDocTree = (e.detail?.questDoc ?? EventState.get(AppEvents.APP_CONTEXT_READY)?.questDoc)?.tree ?? null; };
      document.addEventListener(AppEvents.APP_CONTEXT_READY,    _update);
      document.addEventListener(AppEvents.QUESTIONNAIRE_LOADED,  _update);
      document.addEventListener(AppEvents.QUESTIONNAIRE_CLEARED, _update);
      document.addEventListener(AppEvents.QUESTIONNAIRE_NEW, _update);
    }
  }

  constructor() {
    this._mount     = document.querySelector('[data-mount="auth-panel"]');
    this._doc       = { cloudId: null }; // the open questionnaire; a slow save keeps writing to its own
    this._saving    = Promise.resolve();
    this._pendingCloud = null; // { id, data } of a cloud load in flight
    // Cloud menu elements exist in DOM after mountHeaderActions() which runs before new AuthPanel()
    this._cloudSaveBtn  = document.querySelector('[data-mount="auth-cloud-save-btn"]');
    this._cloudSaveSep  = document.querySelector('[data-mount="auth-cloud-save-sep"]');
    this._cloudLoadItem = document.querySelector('[data-mount="auth-cloud-load-item"]');
    this._cloudLoadSep  = document.querySelector('[data-mount="auth-cloud-load-sep"]');

    this._buildDOM();
    this._bindHandlers();
    this._subscribeEvents();
    this._initReactive();

    // Fires immediately with the current session, then on every auth change
    auth.onAuthChange((_, user) => this._setAuthUI(user));
  }

  // ── DOM construction ──────────────────────────────────────────────────────

  _buildDOM() {
    // Sign in button
    this._signInBtn = document.createElement('button');
    this._signInBtn.type = 'button';
    this._signInBtn.className = 'auth-signin-btn';
    this._signInBtn.dataset.testid = 'sign-in-btn';
    this._signInBtn.dataset.tipTitle = 'Sign in with GitHub';
    this._signInBtn.dataset.tipBody  = 'Save questionnaires to the cloud and access them from any device.';
    this._signInBtn.innerHTML = _GITHUB_SVG + ' Sign in';

    // User avatar + Sign out dropdown (hidden until signed in)
    this._userMenu = new UserMenu();
    this._userMenu.setSignOutHandler(() => this._signOut());

    this._mount.append(this._signInBtn, this._userMenu.el);
  }

  // ── Handlers ──────────────────────────────────────────────────────────────

  _bindHandlers() {
    this._signInBtn.addEventListener('click', async () => {
      try {
        if (!await this._keepWorkAcrossReload()) return;
        await auth.signInWithGitHub();
      }
      catch (err) { import('./toast.js').then(m => m.showError('Sign in failed: ' + err.message)); }
    });
  }

  /** Signing in reloads the page: keep a draft of the edits and say what goes. */
  async _keepWorkAcrossReload() {
    if ((AuthPanel._questDocTree?.length ?? 0) === 0) return true;
    await autosave.flush();
    const answer = await confirmModal.open({
      title:       'Sign in?',
      msg:         autosave.isEnabled()
        ? 'The page reloads. Autosave keeps your edits as a Recent draft; save the questionnaire first if you need it. Preview answers are lost.'
        : 'The page reloads and autosave is off: unsaved work will be lost.',
      okLabel:     'Sign in',
      cancelLabel: 'Cancel',
    });
    return answer === 'ok';
  }

  async _signOut() {
    if ((AuthPanel._questDocTree?.length ?? 0) > 0) {
      const answer = await confirmModal.open({
        title:       'Sign out?',
        msg:         'Your unsaved work will be lost. Sign out anyway?',
        okLabel:     'Sign out',
        cancelLabel: 'Cancel',
      });
      if (answer !== 'ok') return;
      document.dispatchEvent(new CustomEvent(AppEvents.QUESTIONNAIRE_RESET));
    }
    try { await auth.signOut(); }
    catch (err) { import('./toast.js').then(m => m.showError('Sign out failed: ' + err.message)); }
  }

  // ── Cloud operations (triggered by menu events) ───────────────────────────

  _doCloudSave() {
    const doc = this._doc;
    let fhirJson;
    try { fhirJson = buildFHIRObject(); }
    catch (err) { import('./toast.js').then(m => m.showError('Cloud save failed: ' + err.message)); return Promise.resolve(); }
    // One at a time: a second click must update the row the first one creates.
    this._saving = this._saving.then(() => this._writeCloud(doc, fhirJson));
    return this._saving;
  }

  async _writeCloud(doc, fhirJson) {
    const saveBtn = this._cloudSaveBtn;
    saveBtn.classList.add('load-menu-item--loading');
    try {
      if (doc.cloudId) {
        try { await storage.cloudUpdate(doc.cloudId, fhirJson); }
        catch (err) {
          if (err.code !== 'PGRST116') throw err; // the row was deleted: save as a new one
          doc.cloudId = null;
        }
      }
      if (!doc.cloudId) doc.cloudId = (await storage.cloudSave(fhirJson)).id;
      import('./toast.js').then(m => m.showInfo('Saved to cloud'));
    } catch (err) {
      import('./toast.js').then(m => m.showError('Cloud save failed: ' + err.message));
    } finally {
      saveBtn.classList.remove('load-menu-item--loading');
    }
  }

  async _doCloudLoad() {
    const proceed = await new Promise(resolve =>
      document.dispatchEvent(new CustomEvent(AppEvents.QUESTIONNAIRE_LOAD_CONFIRM_REQUESTED,
        { detail: { resolve } }))
    );
    if (!proceed) return;
    cloudModal.open(async id => {
      try {
        progress.show('Loading from cloud\u2026');
        const fhirJson = await storage.cloudLoad(id);
        this._pendingCloud = { id, data: fhirJson };
        document.dispatchEvent(new CustomEvent(AppEvents.QUESTIONNAIRE_LOAD_REQUESTED, {
          detail: { data: fhirJson, fileName: fhirJson.title || 'Cloud questionnaire' }
        }));
      } catch (err) {
        progress.hide();
        import('./toast.js').then(m => m.showError('Cloud load failed: ' + err.message));
      }
    });
  }

  // ── Events ────────────────────────────────────────────────────────────────

  _subscribeEvents() {
    document.addEventListener(AppEvents.QUESTIONNAIRE_CLEARED, () => {
      this._doc = { cloudId: null };
      this._pendingCloud = null;
    });
    // A load that is not the cloud picker's own drops a stale pending id (capture: runs before the loader)
    document.addEventListener(AppEvents.QUESTIONNAIRE_LOAD_REQUESTED, e => {
      if (this._pendingCloud && e.detail?.data !== this._pendingCloud.data) this._pendingCloud = null;
    }, true);
    // Any load other than the cloud picker detaches the document from its cloud row (detail-less = undo/redo, keep)
    document.addEventListener(AppEvents.QUESTIONNAIRE_LOADED, e => {
      if (!e.detail) return;
      this._doc = { cloudId: this._pendingCloud?.id ?? null };
      this._pendingCloud = null;
    });
    document.addEventListener(AppEvents.CLOUD_SAVE_REQUESTED, () => this._doCloudSave());
    document.addEventListener(AppEvents.CLOUD_LOAD_REQUESTED, () => this._doCloudLoad());
  }

  // ── Reactivity ────────────────────────────────────────────────────────────

  _initReactive() {
    const syncCloudSave = this._syncCloudSave = () => {
      const saveBtn = this._cloudSaveBtn;
      const saveSep = this._cloudSaveSep;
      const loggedIn = this._userMenu.el.style.display !== 'none';
      const hasNodes = (AuthPanel._questDocTree?.length ?? 0) > 0;
      const show = loggedIn && hasNodes ? '' : 'none';
      if (saveBtn) saveBtn.style.display = show;
      if (saveSep) saveSep.style.display = show;
    };
    document.addEventListener(AppEvents.QUESTIONNAIRE_LOADED,  syncCloudSave);
    document.addEventListener(AppEvents.QUESTIONNAIRE_NEW,     syncCloudSave);
    document.addEventListener(AppEvents.QUESTIONNAIRE_CLEARED, syncCloudSave);
  }

  // ── Auth state ────────────────────────────────────────────────────────────

  _setAuthUI(user) {
    const saveBtn  = this._cloudSaveBtn;
    const saveSep  = this._cloudSaveSep;
    const loadItem = this._cloudLoadItem;
    const loadSep  = this._cloudLoadSep;
    if (user) {
      this._signInBtn.style.display  = 'none';
      this._userMenu.setUser(user);
      this._syncCloudSave?.();
      if (loadItem) loadItem.style.display = '';
      if (loadSep)  loadSep.style.display  = '';
    } else {
      this._signInBtn.style.display  = '';
      this._userMenu.setUser(null);
      if (loadItem) loadItem.style.display = 'none';
      if (loadSep)  loadSep.style.display  = 'none';
      if (saveBtn)  saveBtn.style.display  = 'none';
      if (saveSep)  saveSep.style.display  = 'none';
      this._doc = { cloudId: null };
      this._pendingCloud = null;
    }
  }
}
