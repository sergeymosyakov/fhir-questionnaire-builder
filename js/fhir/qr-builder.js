import { FHIR } from './urls/fhir.js';
import { splitCodes } from './checklist-codec.js';
import { subKey, answerRow } from './entries.js';
// ── QuestionnaireResponse builder ─────────────────────────────────────────────
// Builds a minimal QR from the original FHIR Questionnaire JSON + current values.
// Used as context for FHIRPath calculatedExpression evaluation.
//
// FHIR QR nesting rules:
//   group items  → children in item[] directly (no answer)
//   non-group with children → answer[0].valueX + answer[0].item[]
//   leaf questions → answer[0].valueX (only when answered)

const ORDINAL_URL = FHIR.ordinalValue;

// Build a single QR answer object for one value, typed by the FHIR item's type.
// Exported so calculatedExpression evaluation can write results back into the QR
// using the exact same value-mapping rules as the initial QR build.
// Returns null when the value has no valid QR representation (callers omit the answer).
export function buildAnswer(fhirItem, v, resolve) {
  const t = fhirItem.type || 'string';
  // The store holds file-chip metadata only; a loaded QR keeps its original Attachment for verbatim re-export
  if (t === 'attachment') return v?.attachment ? { valueAttachment: JSON.parse(JSON.stringify(v.attachment)) } : null;
  // A cleared control stores '' / null; an empty valueX is invalid FHIR and would make answer.exists() true
  if (t !== 'boolean' && (v === '' || v === null || v === undefined)) return null;
  if (t === 'boolean')  return { valueBoolean: v === true };
  if (t === 'date')     return { valueDate: String(v) };
  if (t === 'dateTime') return { valueDateTime: String(v) };
  if (t === 'time')     return { valueTime: String(v) };
  // Free text typed into an open-choice is a plain string (R4: open-choice = Coding or string); a picked option is { code, display, system? }.
  // Radio / check-box / table renderings of an open-choice cannot be typed into: their string values are option codes.
  if (t === 'open-choice' && typeof v !== 'object' && !hasListControl(fhirItem)) return { valueString: String(v) };
  if (t === 'choice' || t === 'open-choice') {
    const picked  = v !== null && typeof v === 'object' ? v : null;
    const codeStr = String(picked ? (picked.code ?? '') : v);
    if (!codeStr) return null;
    const coding  = { code: codeStr, ...(picked?.system ? { system: picked.system } : {}), ...(picked?.display ? { display: picked.display } : {}) };
    // Enrich from answerOption: system, display, ordinalValue extension
    const opt = (fhirItem.answerOption || []).find(o =>
      (o.valueCoding && o.valueCoding.code === codeStr) ||
      (o.valueString !== undefined && String(o.valueString) === codeStr) ||
      (o.valueInteger !== undefined && String(o.valueInteger) === codeStr) ||
      (o.valueDate !== undefined && o.valueDate === codeStr) ||
      (o.valueTime !== undefined && o.valueTime === codeStr)
    );
    // Options that are not codings answer with the same value[x] type
    if (opt && !opt.valueCoding) {
      const key = ['valueString', 'valueInteger', 'valueDate', 'valueTime'].find(k => opt[k] !== undefined);
      if (key) return { [key]: opt[key] };
    }
    if (opt && opt.valueCoding) {
      if (opt.valueCoding.system)  coding.system  = opt.valueCoding.system;
      if (opt.valueCoding.display) coding.display = opt.valueCoding.display;
      const ordExt =
        (opt.extension        || []).find(e => e.url === ORDINAL_URL) ||
        (opt.valueCoding.extension || []).find(e => e.url === ORDINAL_URL);
      if (ordExt !== undefined)
        coding.extension = [{ url: ORDINAL_URL, valueDecimal: ordExt.valueDecimal }];
    }
    // free text loaded into a list rendering of an open-choice stays text: it is none of the options
    if (t === 'open-choice' && !opt && !picked && fhirItem.answerOption?.length && !resolve?.(fhirItem.linkId, codeStr)) return { valueString: codeStr };
    // Value-set-backed items have no answerOption: take system/display from the resolved value set (or a loaded response)
    if (!opt && resolve) {
      const r = resolve(fhirItem.linkId, codeStr);
      if (r?.system && !coding.system) coding.system = r.system;
      if (r?.display && !coding.display) coding.display = r.display;
    }
    return { valueCoding: coding };
  }
  // A value that is not a number is no answer; 0 is only exported when it was entered
  if (t === 'integer')  { const n = parseInt(v, 10); return Number.isNaN(n) ? null : { valueInteger: n }; }
  if (t === 'decimal')  { const n = parseFloat(v);   return Number.isNaN(n) ? null : { valueDecimal: n }; }
  if (t === 'quantity') {
    // A cleared quantity keeps its unit but has no value; 0 is a real value
    const qv = parseFloat(v?.value);
    if (isNaN(qv)) return null;
    return { valueQuantity: {
      value: qv, ...(v?.comparator ? { comparator: v.comparator } : {}), ...(v?.unit ? { unit: v.unit } : {}),
      ...(v?.system ? { system: v.system } : {}), ...(v?.code ? { code: v.code } : {}),
    } };
  }
  if (t === 'url')       return { valueUri: String(v) };
  if (t === 'reference') {
    // ref-1 needs a reference or identifier; a display alone is not an answer
    if (!v?.reference && !v?.identifier) return null;
    return { valueReference: {
      ...(v.reference ? { reference: String(v.reference) } : {}),
      ...(v.type ? { type: String(v.type) } : {}), ...(v.identifier ? { identifier: v.identifier } : {}),
      ...(v.display ? { display: String(v.display) } : {}),
    } };
  }
  return { valueString: String(v) };
}

// A repeating group emits one QR item per stored instance map; everything else emits exactly one item.
function buildQRItems(fhirItem, values, resolve, opts) {
  const inst = Object.hasOwn(values, fhirItem.linkId) ? values[fhirItem.linkId] : undefined;
  if (fhirItem.type === 'group' && fhirItem.repeats && Array.isArray(inst) && inst.length
      && inst.every(i => i && typeof i === 'object' && !Array.isArray(i))) {
    // an entry nobody touched is a hole in the array and gives no item
    return inst.flatMap((map, i) => {
      const item = buildQRItem(fhirItem, map, resolve, opts);
      answerRow.set(item, i);
      return [item];
    });
  }
  return [buildQRItem(fhirItem, values, resolve, opts)];
}

const LIST_CONTROLS = new Set(['radio-button', 'check-box', 'atable']);
const hasListControl = fhirItem => (fhirItem.extension || []).some(e => e.url === FHIR.itemControl
  && LIST_CONTROLS.has(e.valueCodeableConcept?.coding?.[0]?.code));

// A repeating atable is a checklist or a repeating radio, and FHIR says no more: only the radio has several rows, entries or an unescaped code with a comma.
const storesRows = (fhirItem, values, resolve) => {
  const rows = Object.hasOwn(values, fhirItem.linkId) ? values[fhirItem.linkId] : undefined;
  if (rows?.length > 1 || values[subKey(fhirItem.linkId)]) return true;
  if (!String(rows?.[0]).includes(',')) return false;
  const codes = new Set((fhirItem.answerOption || []).map(o => o.valueCoding?.code ?? o.valueCoding?.display ?? o.valueString));
  const known = c => codes.has(c) || !!resolve?.(fhirItem.linkId, c); // the codes of a value set are not in the item
  return known(rows[0]) && !splitCodes(rows[0]).every(known);
};

// A checklist stores all its selections in one encoded string
const isChecklistItem = (fhirItem, values, resolve) => (fhirItem.extension || []).some(e => {
  if (e.url !== FHIR.itemControl) return false;
  const code = e.valueCodeableConcept?.coding?.[0]?.code;
  return code === 'check-box' || (code === 'atable' && !!fhirItem.repeats && !storesRows(fhirItem, values, resolve));
});

export const hasValue = (answer) => Object.keys(answer).some(k => k.startsWith('value'));
export const carriesAnswer = (it) => !!it.answer?.some(a => hasValue(a) || a.item?.some(carriesAnswer)) || !!it.item?.some(carriesAnswer);

function buildQRItem(fhirItem, values, resolve, opts) {
  const qrItem = { linkId: fhirItem.linkId };
  if (opts?.itemText && fhirItem.text) qrItem.text = fhirItem.text;
  const children = fhirItem.item || [];
  const t = fhirItem.type || 'string';
  const rows = Object.hasOwn(values, fhirItem.linkId) ? values[fhirItem.linkId] : undefined;
  const val  = rows ? rows[0] : undefined;
  const isList = isChecklistItem(fhirItem, values, resolve);

  // Collect all defined answer rows (repeat rows are plain array elements).
  function allVals() {
    return (rows || []).filter(v => v !== undefined);
  }

  const makeAnswer = (v) => buildAnswer(fhirItem, v, resolve);

  if (t === 'group') {
    if (children.length > 0) {
      qrItem.item = children.flatMap(child => buildQRItems(child, values, resolve, opts));
    }
  } else if (children.length > 0 && fhirItem.repeats && t !== 'boolean' && t !== 'display' && !isList) {
    // each answer of a repeating question has its own sub-items; a flat answer map (no entries) holds those of the first
    const maps = values[subKey(fhirItem.linkId)] || [values];
    const answers = Array.from({ length: Math.max(rows?.length || 0, maps.length) }, (_, i) => {
      const answer = (rows?.[i] !== undefined && makeAnswer(rows[i])) || {};
      answer.item = children.flatMap(child => buildQRItems(child, maps[i] || {}, resolve, opts));
      answerRow.set(answer, i);
      return answer;
    }).filter(a => hasValue(a) || a.item.some(carriesAnswer));
    if (answers.length) qrItem.answer = answers;
  } else if (children.length > 0) {
    const codes = isList && typeof val === 'string' ? splitCodes(val) : null;
    const [first, ...others] = codes ? codes.map(makeAnswer).filter(Boolean) : [val !== undefined && makeAnswer(val)];
    const answerObj = first || {};
    answerObj.item = children.flatMap(child => buildQRItems(child, values, resolve, opts));
    // a question with no value whose children hold nothing (a hint, a note) is unanswered, not an answer without a value
    if (hasValue(answerObj) || answerObj.item.some(carriesAnswer)) qrItem.answer = [answerObj, ...others];
  } else {
    const vs = allVals();
    // Checklist (check-box itemControl): value is encoded comma-separated codes → split into individual answers
    if ((t === 'choice' || t === 'open-choice') && isList && vs.length === 1 && typeof vs[0] === 'string') {
      qrItem.answer = splitCodes(vs[0]).map(makeAnswer);
    } else if (vs.length > 0) {
      qrItem.answer = vs.map(makeAnswer);
    }
    if (qrItem.answer) {
      qrItem.answer = qrItem.answer.filter(Boolean);
      if (!qrItem.answer.length) delete qrItem.answer;
    }
  }

  return qrItem;
}

/** The sub-items of a new answer, none of them answered. */
export const buildSubItems = (fhirItem, opts) => (fhirItem.item || []).flatMap((child) => buildQRItems(child, {}, undefined, opts));

/** Removes the question text that opts.itemText wrote (in place), so a response that is kept or exported is the usual one. */
export function dropItemText(qr) {
  const walk = (items) => (items || []).forEach((it) => { delete it.text; walk(it.item); (it.answer || []).forEach((a) => walk(a.item)); });
  walk(qr?.item);
  return qr;
}

// opts.itemText: also write each item's question text, for expressions that look at it (the response to export has none)
export function buildQR(fhirJson, values, resolve, opts) {
  return {
    resourceType: 'QuestionnaireResponse',
    ...(fhirJson.url || fhirJson.id ? { questionnaire: fhirJson.url || fhirJson.id } : {}),
    status: 'in-progress',
    item: (fhirJson.item || []).flatMap(item => buildQRItems(item, values, resolve, opts))
  };
}
