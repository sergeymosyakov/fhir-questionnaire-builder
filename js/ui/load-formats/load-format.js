// A source format of "Load from file": one subclass per format, each registered in `loadFormats`.
import * as progress from '../progress.js';
import { showError } from '../toast.js';
import * as validateModal from '../modals/validate-modal.js';

export class LoadFormat {
  /** Key saved as the user's choice, and the value of the format select. */
  id = '';
  /** Name in the format select. */
  label = '';
  /** `accept` of the file input. */
  accept = '';
  /** `data-testid` of the file input. */
  testid = '';
  /** Start of the message shown when loading fails: "<failure><reason>". */
  failure = 'Import failed: ';

  /** Progress text while the file is read. */
  busy(fileName) { return 'Reading ' + fileName + '\u2026'; }

  /**
   * Reads the file. Hide the progress bar before opening any dialog.
   * @param {File} file
   * @returns {Promise<{ questionnaire: object, fileName?: string }|null>} null when there is nothing to open (cancelled, or a report stopped it)
   */
  // eslint-disable-next-line no-unused-vars
  async load(file) { throw new Error(`${this.id}: load() is not implemented`); }

  /** What the progress bar shows once the questionnaire is ready (it is hidden by whoever opens it next). */
  done() { progress.hide(); }

  /** Opens the import report; true when it holds an error, which stops the import. */
  stoppedBy(title, issues) {
    if (!issues.some(i => i.severity === 'error')) return false;
    validateModal.show(`${title} Import \u2014 Validation Issues`, 'import', { extraIssues: issues });
    return true;
  }

  /** Opens the import report when it says something beyond information. */
  warn(title, issues, { info = false } = {}) {
    if (!issues.some(i => info || i.severity !== 'info') || !issues.length) return;
    validateModal.show(`${title} Import \u2014 Warnings`, 'import', { extraIssues: issues });
  }

  /** @param {File} file @param {(questionnaire: object, fileName: string) => void} deliver */
  async run(file, deliver) {
    progress.show(this.busy(file.name));
    try {
      const result = await this.load(file);
      this.done();
      if (result) deliver(result.questionnaire, result.fileName ?? file.name);
    } catch (err) {
      progress.hide();
      if (err) showError(this.failure + err.message);
    }
  }
}

class LoadFormatRegistry {
  #map = new Map();

  register(format) { this.#map.set(format.id, format); return this; }
  get(id) { return this.#map.get(id); }
  all() { return [...this.#map.values()]; }
}

export const loadFormats = new LoadFormatRegistry();
