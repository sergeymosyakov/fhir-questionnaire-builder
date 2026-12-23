// ── Checks of a parsed ODM file before it is converted: validateOdm(model) → [{ severity, nodeId, message }] ──

export const KNOWN_TYPES = new Set(['text', 'string', 'integer', 'float', 'double', 'date', 'time', 'datetime', 'boolean', 'uri']);
const PARTIAL = new Set(['partialdate', 'partialtime', 'partialdatetime', 'durationdatetime', 'intervaldatetime', 'incompletedatetime']);
export const isKnownType = (t) => KNOWN_TYPES.has(String(t).toLowerCase());
export const isPartialType = (t) => PARTIAL.has(String(t).toLowerCase());

export function validateOdm(odm) {
  const issues = [];
  const add = (severity, nodeId, message) => issues.push({ severity, nodeId: nodeId || '', message });
  if (!odm.forms.length) add('error', '', 'The file defines no form (no FormDef).');
  for (const message of odm.ignored) add('warning', '', message);
  for (const d of odm.duplicates) add('warning', '', `${d} is defined more than once; the last definition is used.`);
  if (odm.studyCount > 1) add('warning', '', 'The file has several studies; only the first is read.');
  if (odm.mdvCount > 1) add('warning', '', `The study has several MetaDataVersions; only "${odm.mdv.name || odm.mdv.oid}" is read, the others are not imported and not exported.`);
  if (odm.odmVersion && !/^1\.3/.test(odm.odmVersion)) add('warning', '', `ODM version ${odm.odmVersion}: the converter is written for 1.3.x; elements it does not know are skipped.`);
  for (const form of odm.forms) {
    for (const ref of form.itemGroupRefs) {
      if (!odm.itemGroups.has(ref.oid)) add('error', form.oid, `Form "${form.oid}" refers to the ItemGroupDef "${ref.oid}", which is not defined.`);
      if (ref.conditionOid && !odm.conditions.has(ref.conditionOid)) add('warning', ref.oid, `"${ref.oid}" refers to the ConditionDef "${ref.conditionOid}", which is not defined.`);
    }
  }
  for (const g of odm.itemGroups.values()) {
    for (const ref of g.itemRefs) {
      if (!odm.items.has(ref.oid)) add('error', g.oid, `Group "${g.oid}" refers to the ItemDef "${ref.oid}", which is not defined.`);
      if (ref.methodOid && !odm.methods.has(ref.methodOid)) add('warning', ref.oid, `"${ref.oid}" refers to the MethodDef "${ref.methodOid}", which is not defined.`);
      if (ref.conditionOid && !odm.conditions.has(ref.conditionOid)) add('warning', ref.oid, `"${ref.oid}" refers to the ConditionDef "${ref.conditionOid}", which is not defined.`);
    }
  }
  for (const item of odm.items.values()) {
    if (item.codeListOid && !odm.codeLists.has(item.codeListOid)) add('error', item.oid, `Item "${item.oid}" refers to the CodeList "${item.codeListOid}", which is not defined.`);
    else if (item.codeListOid && odm.codeLists.get(item.codeListOid).external && !/^https?:\/\//i.test(odm.codeLists.get(item.codeListOid).external.href || '')) add('warning', item.oid, `The code list of "${item.oid}" is external (a dictionary) with no web address: it has no options here and the question is a plain text.`);
    if (isPartialType(item.dataType)) add('warning', item.oid, `Data type "${item.dataType}" of "${item.oid}" has no FHIR counterpart: it is a text question.`);
    else if (!isKnownType(item.dataType)) add('warning', item.oid, `Data type "${item.dataType}" of "${item.oid}" is not supported: it is a text question.`);
  }
  return issues;
}
