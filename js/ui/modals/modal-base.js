// ── Modal base class ──────────────────────────────────────────────────────────
// Each modal builds its own DOM and appends itself to document.body.
// Subclass and override open(), _apply(), _cancel() as needed.
//
// Constructor options:
//   cancelLabel: string|null  — cancel/close btn text; null = omit  (default: 'Cancel')
//   applyLabel:  string|null  — apply btn text;         null = omit  (default: 'Apply')
//   maxWidth:    string|null  — CSS max-width for the modal box      (default: null)
//   bodyClass:   string|null  — extra CSS class on .modal-body       (default: null)

// Single shared keyboard handler for the topmost open modal: Escape closes it; Tab with focus lost to <body> (the focused
// element was re-rendered away) brings focus back into it, so Tab cannot walk out into the page behind.
const _registry = new Map(); // backdrop → cancel callback
const _boxes    = new Map(); // backdrop → its dialog box
if (typeof document !== 'undefined') document.addEventListener('keydown', e => {
  if (e.key !== 'Escape' && !(e.key === 'Tab' && document.activeElement === document.body)) return;
  let top = null, topCancel = null, topZ = -1;
  for (const [backdrop, cancel] of _registry) {
    if (backdrop.style.display === 'none') continue;
    const z = parseInt(getComputedStyle(backdrop).zIndex, 10) || 0;
    if (z > topZ) { topZ = z; topCancel = cancel; top = backdrop; }
  }
  if (!top) return;
  if (e.key === 'Escape') topCancel();
  else { e.preventDefault(); _boxes.get(top)?.focus(); }
});

function _mk(tag, className) {
  const el = document.createElement(tag);
  if (className) el.className = className;
  return el;
}

// Focusable-element selector used for dialog focus trapping.
const _FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';
let _modalSeq = 0;

export class Modal {
  /** Override in subclass to assign data-testid attributes to modal DOM elements. */
  getName() { return null; }

  constructor({ cancelLabel = 'Cancel', applyLabel = 'Apply', maxWidth = null, bodyClass = null } = {}) {
    this.backdrop = _mk('div', 'modal-backdrop');
    this.backdrop.style.display = 'none';

    const box = _mk('div', 'modal-box');
    // Dialog semantics for assistive tech + focus management.
    this.box = box;
    // Desktop-only cap — css/modals.css's media query reads this via
    // var(--modal-max-width, 80vw) and ignores it below the breakpoint,
    // no window.innerWidth check or resize listener needed.
    if (maxWidth) box.style.setProperty('--modal-max-width', maxWidth);
    box.setAttribute('role', 'dialog');
    box.setAttribute('aria-modal', 'true');
    box.tabIndex = -1;

    const header = _mk('div', 'modal-header');
    this.title    = _mk('span');
    this.title.id = 'modal-title-' + (++_modalSeq);
    box.setAttribute('aria-labelledby', this.title.id);
    // Desktop-only (css/modals.css hides it below 1024px) — mobile modals already fill the viewport.
    this.maximizeBtn = _mk('button', 'modal-maximize');
    this.maximizeBtn.type = 'button';
    this.maximizeBtn.dataset.tipTitle = 'Maximize';
    this.maximizeBtn.setAttribute('aria-label', 'Maximize');
    this.closeBtn = _mk('button', 'modal-close');
    this.closeBtn.type = 'button';
    this.closeBtn.dataset.tipTitle = 'Close';
    this.closeBtn.setAttribute('aria-label', 'Close');
    this.closeBtn.textContent = '\u2715';
    // Grouped so `justify-content: space-between` on .modal-header keeps them
    // pinned together on the right, instead of spreading 3 children evenly.
    const headerActions = _mk('div', 'modal-header-actions');
    headerActions.append(this.maximizeBtn, this.closeBtn);
    header.append(this.title, headerActions);

    this.body   = _mk('div', bodyClass ? `modal-body ${bodyClass}` : 'modal-body');
    this.footer = _mk('div', 'modal-footer');

    this.cancelBtn = null;
    this.applyBtn  = null;

    if (cancelLabel !== null) {
      this.cancelBtn = _mk('button', 'modal-btn modal-btn--cancel');
      this.cancelBtn.type = 'button';
      this.cancelBtn.textContent = cancelLabel;
      this.footer.appendChild(this.cancelBtn);
    }
    if (applyLabel !== null) {
      this.applyBtn = _mk('button', 'modal-btn modal-btn--apply');
      this.applyBtn.type = 'button';
      this.applyBtn.textContent = applyLabel;
      this.footer.appendChild(this.applyBtn);
    }

    box.append(header, this.body, this.footer);
    this.backdrop.appendChild(box);

    const n = this.getName();
    if (n) {
      this.backdrop.dataset.testid = n;
      this.title.dataset.testid    = n + 'Title';
      this.maximizeBtn.dataset.testid = n + 'Maximize';
      this.closeBtn.dataset.testid = n + 'Close';
      box.dataset.testid           = n + 'Box';
      this.body.dataset.testid     = n + 'Body';
      this.footer.dataset.testid   = n + 'Footer';
      if (this.cancelBtn) this.cancelBtn.dataset.testid = n + 'Cancel';
      if (this.applyBtn)  this.applyBtn.dataset.testid  = n + 'Apply';
    }

    this.closeBtn.addEventListener('click',  () => this._cancel());
    if (this.cancelBtn) this.cancelBtn.addEventListener('click', () => this._cancel());
    if (this.applyBtn)  this.applyBtn.addEventListener('click',  () => this._apply());
    this.maximizeBtn.addEventListener('click', () => this._toggleMaximize());
    // A drag between the dialog and the backdrop (selecting text) makes the browser click their common ancestor, the backdrop: it must not close the dialog
    let downInside = false, upInside = false;
    this.backdrop.addEventListener('mousedown', e => { downInside = e.target !== this.backdrop; upInside = false; });
    this.backdrop.addEventListener('mouseup',   e => { upInside = e.target !== this.backdrop; });
    this.backdrop.addEventListener('click', e => {
      const dragged = downInside || upInside; downInside = upInside = false;
      if (e.target === this.backdrop && !dragged) this._cancel();
    });
    _registry.set(this.backdrop, () => this._cancel());
    _boxes.set(this.backdrop, this.box);

    document.body.appendChild(this.backdrop);
  }

  open()  {
    // Remember what had focus so it can be restored on close (a11y).
    const active = (typeof document !== 'undefined' && document.activeElement) || null;
    if (!(active && this.backdrop.contains(active))) this._prevFocus = active; // not a place inside this modal when it is reopened
    this._stackAboveOpenModals();
    this.backdrop.style.display = 'flex';
    // Move focus into the dialog and trap Tab within it.
    if (!this._trapHandler) {
      this._trapHandler = (e) => this._onTrapKeydown(e);
      this.backdrop.addEventListener('keydown', this._trapHandler);
    }
    try { this.box.focus({ preventScroll: true }); } catch { /* jsdom */ }
  }

  // Equal-z backdrops stack by DOM order, so a modal opened from another can end up beneath it.
  _stackAboveOpenModals() {
    this.backdrop.style.zIndex = '';
    const own = parseInt(getComputedStyle(this.backdrop).zIndex, 10) || 0;
    let top = -1;
    for (const b of _registry.keys()) {
      if (b === this.backdrop || b.style.display === 'none') continue;
      top = Math.max(top, parseInt(getComputedStyle(b).zIndex, 10) || 0);
    }
    if (top >= own) this.backdrop.style.zIndex = String(top + 1);
  }

  close() {
    this.backdrop.style.display = 'none';
    this.backdrop.style.zIndex = '';
    if (this._trapHandler) {
      this.backdrop.removeEventListener('keydown', this._trapHandler);
      this._trapHandler = null;
    }
    // Restore focus to the opener when it is still in the document (a11y).
    const prev = this._prevFocus;
    this._prevFocus = null;
    if (prev && typeof prev.focus === 'function' && prev.isConnected) {
      try { prev.focus({ preventScroll: true }); } catch { /* ignore */ }
    }
  }

  /** Keep Tab focus cycling inside the dialog (focus trap). */
  _onTrapKeydown(e) {
    if (e.key !== 'Tab') return;
    const items = [...this.box.querySelectorAll(_FOCUSABLE)]
      .filter(el => el.offsetParent !== null || el === document.activeElement);
    if (items.length === 0) { e.preventDefault(); this.box.focus(); return; }
    const first = items[0];
    const last  = items[items.length - 1];
    const active = document.activeElement;
    if (e.shiftKey && (active === first || active === this.box)) {
      e.preventDefault(); last.focus();
    } else if (!e.shiftKey && active === last) {
      e.preventDefault(); first.focus();
    }
  }
  /** Toggle the modal box to fill the viewport (desktop only, see css/modals.css). */
  _toggleMaximize() {
    const maximized = this.box.classList.toggle('modal-box--maximized');
    this.maximizeBtn.dataset.tipTitle = maximized ? 'Restore' : 'Maximize';
    this.maximizeBtn.setAttribute('aria-label', maximized ? 'Restore' : 'Maximize');
  }

  /** Render the standard two-part title: bold label + muted subject. */
  setTitle(label, subject) {
    this.title.innerHTML = '';
    const l = _mk('span', 'modal-title-label');
    l.textContent = label;
    this.title.appendChild(l);
    if (subject) {
      const s = _mk('span', 'modal-title-subject');
      s.textContent = ' \u2014 ' + subject;
      this.title.appendChild(s);
    }
  }

  _apply()  { this.close(); }
  _cancel() { this.close(); }
}
