// XLSForm workbook (.xlsx), as used by ODK and KoboToolbox.
import * as progress from '../progress.js';
import { LoadFormat, loadFormats } from './load-format.js';
import { restoreOriginal } from '../../fhir/converters/stored-original.js';
import { parseXlsform, validateXlsform, toFHIR } from '../../fhir/converters/xlsform/index.js';

class Xlsform extends LoadFormat {
  id = 'xlsform';
  label = 'XLSForm \u2014 ODK / KoboToolbox (.xlsx)';
  accept = '.xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
  testid = 'xlsform-file-input';
  failure = 'XLSForm import failed: ';

  async load(file) {
    const parsed = parseXlsform(new Uint8Array(await file.arrayBuffer()));
    progress.hide();
    const notes = [];
    const original = restoreOriginal(parsed.original, notes); // an unedited file needs no checking of its flat form
    if (original) return { questionnaire: original };
    const issues = validateXlsform(parsed);
    if (this.stoppedBy('XLSForm', issues)) return null;
    const questionnaire = toFHIR(parsed, { title: file.name.replace(/\.xlsx$/i, ''), issues: notes });
    this.warn('XLSForm', [...issues, ...notes]);
    return { questionnaire };
  }
}

loadFormats.register(new Xlsform());
