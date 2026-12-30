// Shell of a condition-tree leaf editor: friendly row or FHIRPath text, the switch, the unapplied-text state; a subclass says what a row is and draws it, then calls start().
import { pencilIcon } from './mode-icons.js';

export function mkIconBtn(icon, testid, title, body, onClick) {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'eb-rm';
  b.dataset.testid = testid;
  b.dataset.tipTitle = title;
  b.dataset.tipBody = body;
  b.setAttribute('aria-label', title);
  b.appendChild(icon);
  b.addEventListener('click', onClick);
  return b;
}

export function mkLink(label, testid, onClick) {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'eb-leaf-link';
  b.dataset.testid = testid;
  b.textContent = label;
  b.addEventListener('click', onClick);
  return b;
}

const lines = (text) => text.replace(/\r\n?/g, '\n').trim(); // a text box has one kind of line break

export class LeafEditorBase {
  // opts: expr (the leaf's text), items (the form's questions), fp, onChange / onApply / onDirtyChange, initialRow (a half-built row to carry over when the tree is redrawn)
  constructor({ expr, items, fp, onChange, onApply, onDirtyChange, initialRow }) {
    this.items = items;
    this.fp = fp;
    this.onChange = onChange;
    this.onApply = onApply;
    this.onDirtyChange = onDirtyChange;
    this.initialRow = initialRow;
    this.el = document.createElement('div');
    this.el.className = 'eb-leaf';
    this.el.dataset.testid = 'eb-leaf';
    this.begun = false; // a row still being filled in was turned into text
    this.text = expr || '';
    this.baseline = this.text; // what "dirty" is measured against in text mode: reset whenever text mode is entered
  }

  // ── What a subclass says ──────────────────────────────────────────────────
  parseRow() { return null; }      // the row the text reads as, null when the controls cannot show it
  rowToExpr() { return ''; }       // the FHIRPath of a row ('' while incomplete)
  blankRow() { return null; }      // the row of an empty leaf, so it can be built from scratch
  rowStarted(row) { return JSON.stringify(row) !== JSON.stringify(this.blankRow()); } // whether the author has begun to fill it in
  rowAvailable() { return true; }  // whether the controls can be offered at all
  renderRow() {}                   // fills this.el with the controls of this.row

  // Reads the text and shows the leaf; a subclass calls this once its fields are set.
  start() {
    this.row = this.initialRow ?? this.parseRow(this.text);
    if (!this.row && !this.text.trim() && this.rowAvailable()) this.row = this.blankRow();
    this.mode = this.row ? 'row' : 'text';
    this.render();
  }

  notify() { this.onChange?.(); }
  // Dirty only in text mode: friendly-control edits apply live.
  isDirty() { return this.mode === 'text' && lines(this.text) !== lines(this.baseline); }
  getExpr() { return this.mode === 'text' ? (this.text || '').trim() : this.rowToExpr(this.row); }
  /** Says nothing now although it was begun, or held a condition before (`had`). */
  isUnfinished(had) { return !this.getExpr().trim() && (had || this.begun || (this.mode === 'row' && this.rowStarted(this.row))); }
  getRow() { return this.mode === 'row' ? this.row : null; }

  render() {
    this.el.innerHTML = '';
    if (this.mode === 'text') this.renderText(); else this.renderRow();
  }

  renderText() {
    const inp = document.createElement('textarea'); // a line break ends a comment, so it has to stay
    const fit = () => { inp.rows = this.text.includes('\n') ? 3 : 1; };
    fit();
    inp.className = 'eb-leaf-text';
    inp.dataset.testid = 'eb-leaf-text';
    inp.value = this.text;
    inp.placeholder = 'FHIRPath condition';
    // Apply appears once the text changed; it commits/re-parses this leaf.
    const applyBtn = mkLink('Apply', 'eb-leaf-apply', () => this.onApply?.());
    // The pencil is lit while the text is shown; it returns an unchanged recognised expression to the controls.
    const visualBtn = mkIconBtn(pencilIcon(), 'eb-leaf-to-row', 'Edit as text', 'Show this condition as controls again.', () => {
      if (visualBtn.getAttribute('aria-disabled') === 'true') return;
      const asRow = this.parseRow(this.text);
      if (asRow) { this.row = asRow; this.mode = 'row'; this.render(); this.notify(); }
    });
    visualBtn.classList.add('eb-rm--on');
    visualBtn.setAttribute('aria-pressed', 'true');
    const update = () => {
      const dirty = this.isDirty();
      // Only an unchanged leaf can go back to the friendly row, so a leaf being typed is not re-parsed on every key.
      const asRow = !dirty && this.rowAvailable() && this.parseRow(this.text);
      applyBtn.style.display = dirty ? '' : 'none';
      // aria-disabled (not disabled) keeps it focusable and hoverable, so its tooltip can explain why it does nothing
      const blocked = !(!dirty && asRow);
      visualBtn.setAttribute('aria-disabled', String(blocked));
      visualBtn.dataset.tipBody = blocked ? 'This text cannot be shown as controls (apply or undo your changes, or it uses something the controls do not cover).' : 'Show this condition as controls again.';
      this.onDirtyChange?.();
    };
    inp.addEventListener('input', () => { this.text = inp.value; fit(); this.notify(); update(); });
    this.el.append(visualBtn, inp, applyBtn);
    update();
  }

  // The icon that leads a row (like the remove button), not a link at its end: shows the leaf as FHIRPath text.
  toTextIcon() {
    const b = mkIconBtn(pencilIcon(), 'eb-leaf-to-text', 'Edit as text', 'Show this condition as FHIRPath text and edit it there.', () => {
      this.begun ||= this.isUnfinished(false);
      this.text = this.getExpr();
      this.baseline = this.text;
      this.mode = 'text';
      this.render();
      this.notify();
    });
    b.setAttribute('aria-pressed', 'false');
    return b;
  }
}
