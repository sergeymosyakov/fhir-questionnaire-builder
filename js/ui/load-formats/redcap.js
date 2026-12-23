// REDCap Data Dictionary (.csv).
import * as progress from '../progress.js';
import { LoadFormat, loadFormats } from './load-format.js';
import { parseCSV, validateCSV, toFHIR } from '../../fhir/converters/redcap/index.js';

class RedcapCsv extends LoadFormat {
  id = 'redcap';
  label = 'REDCap CSV \u2014 Data Dictionary (.csv)';
  accept = '.csv,text/csv';
  testid = 'redcap-csv-input';
  failure = 'REDCap import failed: ';

  async load(file) {
    const text = await file.text();
    progress.hide();
    const rows = parseCSV(text);
    const issues = validateCSV(rows);
    if (this.stoppedBy('REDCap', issues)) return null;
    this.warn('REDCap', issues, { info: true });
    return { questionnaire: toFHIR(rows, { title: file.name.replace(/\.csv$/i, '') }) };
  }
}

loadFormats.register(new RedcapCsv());
