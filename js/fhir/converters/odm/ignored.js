// What a CDISC ODM file holds that the converter does not read, as sentences for the import report.
import { isSetting } from './settings.js';

const kids = (el, name) => (el ? [...el.children].filter((c) => c.localName === name) : []);
const all = (el, name) => (el ? [...el.children].flatMap((c) => [...(c.localName === name ? [c] : []), ...all(c, name)]) : []);
const has = (el, name) => el.hasAttribute(name);

const ROOT = {
  ClinicalData: "participants' data (ClinicalData): the entered answers",
  AdminData: 'users and sites (AdminData)',
  ReferenceData: 'reference data (ReferenceData)',
  Association: 'links between data (Association)',
  Signature: 'the digital signature',
};
const DEFINITIONS = {
  Include: 'a reference to another file (Include)',
  Presentation: 'presentation hints (Presentation)',
  ValueListDef: 'value lists (ValueListDef, Define-XML)',
  WhereClauseDef: 'where clauses (WhereClauseDef, Define-XML)',
  CommentDef: 'comments (CommentDef, Define-XML)',
};

export function ignoredContent(root, mdv) {
  const out = [];
  for (const [name, what] of Object.entries(ROOT)) if (kids(root, name).length) out.push(`Not read: ${what}.`);
  for (const [name, what] of Object.entries(DEFINITIONS)) if (kids(mdv, name).length) out.push(`Not read: ${what}.`);
  const count = (n, text) => { if (n) out.push(`Not read: ${text} (${n}).`); };
  const refs = all(mdv, 'ItemRef');
  for (const a of ['Role', 'RoleCodeListOID', 'KeySequence', 'ImputationMethodOID']) count(refs.filter((r) => has(r, a)).length, `${a} of a question in a group`);
  count([...all(mdv, 'FormRef'), ...all(mdv, 'StudyEventRef')].filter((r) => has(r, 'CollectionExceptionConditionOID')).length, 'a collection condition of a form or study event reference');
  const entries = [...all(mdv, 'CodeListItem'), ...all(mdv, 'EnumeratedItem')];
  count(entries.filter((e) => kids(e, 'Alias').length).length, 'the Alias of code-list entries');
  const isRead = (tag, a) => tag === 'ItemGroupDef' && isSetting({ context: a.getAttribute('Context') });
  count(['FormDef', 'ItemGroupDef', 'CodeList', 'StudyEventDef'].reduce((n, tag) => n + kids(mdv, tag).filter((d) => kids(d, 'Alias').some((a) => !isRead(tag, a))).length, 0), 'the Alias of forms, groups, code lists and study events');
  count(kids(mdv, 'CodeList').filter((d) => kids(d, 'Description').length).length, 'the Description of code lists');
  count(all(mdv, 'ArchiveLayout').length, 'the archive layout of forms (ArchiveLayout)');
  count(all(mdv, 'ImputationMethod').length, 'imputation methods');
  count(all(mdv, 'ExternalQuestion').length, 'references to external questions');
  const checks = all(mdv, 'RangeCheck');
  count(checks.filter((r) => kids(r, 'FormalExpression').length && kids(r, 'CheckValue').length).length, 'the formula of a range check that has values as well');
  count(checks.filter((r) => kids(r, 'MeasurementUnitRef').length).length, 'the unit of a range check');
  count(kids(mdv, 'StudyEventDef').filter((d) => kids(d, 'Description').length).length, 'the Description of study events');
  count(kids(mdv, 'Protocol').filter((d) => kids(d, 'Description').length || kids(d, 'Alias').some((a) => !a.getAttribute('Context')?.startsWith('fhir.'))).length, 'the Description or Alias of the protocol');
  count(['MethodDef', 'ConditionDef'].reduce((n, tag) => n + kids(mdv, tag).filter((d) => kids(d, 'Alias').length).length, 0), 'the Alias of calculations and conditions');
  return out;
}
