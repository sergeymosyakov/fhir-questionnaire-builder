// REDCap text-validation type <-> FHIR item type, shared by both converters.
import { APP_URL } from '../../urls/app.js';

/** The extension that remembers the validation type when the FHIR item type alone cannot give it back. */
export const TEXT_VALIDATION_EXT = APP_URL.redcapNs + 'text-validation';

/** REDCap text validation type -> FHIR item type. */
export function textValidationToFhirType(tv) {
  switch ((tv || '').toLowerCase()) {
    case 'integer':           return 'integer';
    case 'number':
    case 'number_1dp':
    case 'number_2dp':
    case 'number_3dp':
    case 'number_4dp':        return 'decimal';
    case 'date_ymd':
    case 'date_mdy':
    case 'date_dmy':          return 'date';
    case 'datetime_ymd':
    case 'datetime_mdy':
    case 'datetime_dmy':
    case 'datetime_seconds_ymd': return 'dateTime';
    case 'time':              return 'time';
    default:                  return 'string'; // email, phone, zipcode, alpha_only, ... are format checks only
  }
}

/** `number_2dp` → 2, else undefined. */
export const decimalPlacesOf = (tv) => Number(/^number_([1-4])dp$/i.exec((tv || '').trim())?.[1]) || undefined;

/** The validation type a FHIR item type stands for when nothing more specific was recorded. */
export function validationForFhirType(type) {
  switch (type) {
    case 'integer':  return 'integer';
    case 'decimal':  return 'number';
    case 'date':     return 'date_ymd';
    case 'dateTime': return 'datetime_ymd';
    case 'time':     return 'time';
    default:         return '';
  }
}
