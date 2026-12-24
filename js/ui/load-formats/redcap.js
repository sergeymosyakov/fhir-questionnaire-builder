// REDCap Data Dictionary (.csv).
import * as progress from '../progress.js';
import { LoadFormat, loadFormats } from './load-format.js';
import { parseCSV, validateCSV, toFHIR } from '../../fhir/converters/redcap/index.js';

// Excel often saves CSV in the Windows code page, not UTF-8
function decode(bytes, notes) {
  try { return new TextDecoder('utf-8', { fatal: true }).decode(bytes); } catch {
    notes.push({ severity: 'warning', nodeId: '', message: 'The file is not UTF-8: it was read as Windows-1252. Check accented letters and symbols.' });
    return new TextDecoder('windows-1252').decode(bytes);
  }
}

class RedcapCsv extends LoadFormat {
  id = 'redcap';
  label = 'REDCap CSV \u2014 Data Dictionary (.csv)';
  accept = '.csv,text/csv';
  testid = 'redcap-csv-input';
  failure = 'REDCap import failed: ';

  async load(file) {
    const bytes = new Uint8Array(await file.arrayBuffer());
    progress.hide();
    const notes = [];
    const text = decode(bytes, notes);
    const rows = parseCSV(text);
    const issues = validateCSV(rows);
    if (this.stoppedBy('REDCap', issues)) return null;
    const questionnaire = toFHIR(rows, { title: file.name.replace(/\.csv$/i, ''), issues: notes });
    this.warn('REDCap', [...issues, ...notes], { info: true });
    return { questionnaire };
  }
}

loadFormats.register(new RedcapCsv());
