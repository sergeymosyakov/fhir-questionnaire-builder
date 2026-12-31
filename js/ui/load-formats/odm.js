// CDISC ODM 1.3 (.xml): the definitions of a study; one MetaDataVersion when there are several.
import * as progress from '../progress.js';
import { LoadFormat, loadFormats } from './load-format.js';
import { restoreOriginal } from '../../fhir/converters/stored-original.js';
import { odmVersionModal } from '../modals/odm-version-modal.js';
import { parseOdm, validateOdm, withOriginal } from '../../fhir/converters/odm/index.js';

class Odm extends LoadFormat {
  id = 'odm';
  label = 'CDISC ODM 1.3 (.xml)';
  accept = '.xml,application/xml,text/xml';
  testid = 'odm-file-input';
  failure = 'ODM import failed: ';

  async load(file) {
    const text = await file.text();
    let odm = parseOdm(text);
    if (odm.mdvs.length > 1) {
      progress.hide();
      const mdv = await odmVersionModal.open(odm.mdvs);
      if (mdv === null) return null;
      if (mdv !== odm.mdv.oid) odm = parseOdm(text, { mdv });
    }
    progress.hide();
    const notes = [];
    const original = restoreOriginal(odm.original, notes, { merges: true }); // an unedited file needs no checking of its flat form
    if (original) return { questionnaire: original };
    const issues = validateOdm(odm);
    if (this.stoppedBy('ODM', issues)) return null;
    const questionnaire = withOriginal(odm, { title: file.name.replace(/\.xml$/i, ''), issues: notes });
    this.warn('ODM', [...issues, ...notes]);
    return { questionnaire };
  }
}

loadFormats.register(new Odm());
