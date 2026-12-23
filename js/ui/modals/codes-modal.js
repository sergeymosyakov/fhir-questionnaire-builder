// ── Item Properties modal ─────────────────────────────────────────────────────
// Sections live in item-sections/; this file is a thin lifecycle wrapper.
import { MODAL_REGISTRY } from './modal-registry.js';
import { Modal } from './modal-base.js';
import { ITEM_SECTIONS, renderItemSections } from './item-sections/index.js';
import { nodePickerModal } from './node-picker-modal.js';
import { untouched } from './section.js';
import { AppEvents, EventState } from '../../events.js';

class CodesModal extends Modal {
  getName() { return 'codesModal'; }
  constructor() {
    super();
    this._pending = null;
    MODAL_REGISTRY.set('codes', this);

    this._copyToBtn = document.createElement('button');
    this._copyToBtn.type = 'button';
    this._copyToBtn.className = 'modal-btn modal-btn--copy-to';
    this._copyToBtn.textContent = 'Copy to\u2026';
    this._copyToBtn.dataset.testid = 'codes-copy-to-btn';
    this._copyToBtn.addEventListener('click', () => this._openCopyTo());
    this.footer.insertBefore(this._copyToBtn, this.footer.firstChild);
  }

  open(node, link, setActive) {
    this._pending = Object.assign(
      { node, link, setActive },
      ...ITEM_SECTIONS.map(s => s.initPending(node)),
    );
    this.setTitle('Item Properties', node.title || node.id || 'Item');
    renderItemSections(this.body, this._pending);
    super.open();
  }

  _buildPayload(sections = ITEM_SECTIONS) {
    const p = this._pending;
    return Object.assign({}, ...sections.map(s => s.buildPatch(p, p.node)));
  }

  _openCopyTo() {
    if (!this._pending) return;
    const patch = this._buildPayload();
    const { node } = this._pending;
    nodePickerModal.open(node.id, (ids) => {
      document.dispatchEvent(new CustomEvent(AppEvents.COPY_TO_NODES, {
        detail: { ids, patch, nodeType: node.type },
      }));
      document.dispatchEvent(new CustomEvent(AppEvents.CALC_RECALC_REQUESTED));
      document.dispatchEvent(new CustomEvent(AppEvents.BUILDER_RERENDER));
    }, node.type, EventState.get(AppEvents.APP_CONTEXT_READY)?.questDoc?.tree ?? []);
  }

  _apply() {
    if (!this._pending) return;
    const { link, setActive } = this._pending;
    let { node } = this._pending;
    // only what was touched is written: the rest may hold shapes the dialog cannot show
    node.applyPatch(this._buildPayload(ITEM_SECTIONS.filter(s => !untouched(s, this._pending, node))));
    for (const s of ITEM_SECTIONS) node = s.applyStaged(this._pending, node);
    const isActive = !!(node._codes?.length) || !!node._definition ||
                     !!(node._supportLinks?.length) || !!(node._unknownExtensions?.length) ||
                     !!node._shortText || !!node._helpText;
    setActive(link, isActive);
    document.dispatchEvent(new CustomEvent(AppEvents.CALC_RECALC_REQUESTED));
    this._cancel();
  }

  _cancel() {
    this._pending = null;
    this.close();
  }
}
export const codesModal = typeof document !== 'undefined' ? new CodesModal() : null;

// Re-export shared utility used by metadata-sections/codes.js and resource-meta.js
export { renderCodesEditor } from './item-sections/codes.js';
