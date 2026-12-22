// Asks which MetaDataVersion of an ODM file to import; resolves with its OID, or null when cancelled.
import { ChoiceModal } from './choice-modal.js';
import { createCustomSelect } from '../custom-select.js';

class OdmVersionModal extends ChoiceModal {
  getName() { return 'odmVersionModal'; }

  constructor() {
    super({ applyLabel: null, cancelLabel: null, maxWidth: '440px' });
    this.title.textContent = 'Choose a version';
    const msg = document.createElement('p');
    msg.className = 'modal-confirm-msg';
    msg.textContent = 'The study has several versions of its definitions (MetaDataVersion). One is imported; the others are not imported and not exported.';
    this._sel = createCustomSelect({ items: [], testid: 'odm-version-select', ariaLabel: 'Version to import' });
    this.body.append(msg, this._sel.el);
    this.addChoice('Import', 'modal-btn modal-btn--apply', 'odm-version-import-btn', 'ok');
    this.addChoice('Cancel', 'modal-btn modal-btn--cancel', 'odm-version-cancel-btn', 'cancel');
  }

  /** @param {{oid: string, name: string}[]} versions @returns {Promise<string|null>} */
  async open(versions) {
    this._sel.setOptions(versions.map((v) => ({ value: v.oid, label: v.name && v.name !== v.oid ? `${v.name} (${v.oid})` : v.oid })));
    this._sel.setValue(versions[0].oid);
    const chosen = await super.open();
    return chosen === 'ok' ? this._sel.getValue() : null;
  }
}

export const odmVersionModal = new OdmVersionModal();
