// ── CDISC ODM 1.3 (XML) → a plain model of the first MetaDataVersion (read with ./xml.js: no DOM) ──
import { parseXml } from './xml.js';
import { ignoredContent } from './ignored.js';
import { fingerprintOf, ORIGINAL_ELEMENT } from './fingerprint.js';

// parseOdm(text, { mdv? (the OID of the MetaDataVersion to read; the first by default) }) → { odmVersion, fileOid, study, mdv, events, forms, itemGroups: Map, items: Map, codeLists: Map, methods: Map, conditions: Map }
// Texts are [{ lang, text }] in file order. Throws an Error with a message for the user when the text is not an ODM file.

const kids = (el, name) => (el ? [...el.children].filter((c) => c.localName === name) : []);
const kid = (el, name) => kids(el, name)[0];
const attr = (el, name) => (el?.hasAttribute(name) ? el.getAttribute(name) : undefined);
const yes = (v) => String(v ?? '').trim().toLowerCase() === 'yes';
const order = (el) => { const v = (attr(el, 'OrderNumber') ?? '').trim(); const n = v === '' ? NaN : Number(v); return Number.isFinite(n) ? n : Infinity; };
const byOrder = (a, b) => a.order - b.order; // a stable sort keeps the file order of equal numbers

/** The TranslatedText children of an element (`<Question>`, `<Description>`, `<Decode>`, `<ErrorMessage>`). */
function textsOf(el) {
  return kids(el, 'TranslatedText').map((t) => ({ lang: (t.getAttribute('xml:lang') || '').trim(), text: (t.textContent || '').trim() })).filter((t) => t.text);
}

// attributes the model has no field for travel with their element, so they come back on export
const KNOWN = {
  FormDef: ['OID', 'Name', 'Repeating'],
  ItemGroupDef: ['OID', 'Name', 'Repeating'],
  ItemDef: ['OID', 'Name', 'DataType', 'Length', 'SignificantDigits'],
  CodeList: ['OID', 'Name', 'DataType'],
};
function extraAttrs(el, kind) {
  const out = {};
  for (const a of el.attributes) if (!KNOWN[kind].includes(a.name) && !a.name.startsWith('xmlns')) out[a.name] = a.value;
  return out;
}

// the namespaces declared anywhere in the file, prefix → URI: an attribute written back needs its declaration
function namespacesOf(el, out = {}) {
  for (const a of el.attributes) if (a.name.startsWith('xmlns:')) out[a.name.slice(6)] ??= a.value;
  for (const c of el.children) namespacesOf(c, out);
  return out;
}

const aliasesIn = (el) => kids(el, 'Alias').map((a) => ({ context: attr(a, 'Context') || '', name: attr(a, 'Name') || '' }));
// formal expressions, each in the language named by Context
const formalOf = (el) => kids(el, 'FormalExpression').map((f) => ({ context: (attr(f, 'Context') || '').trim(), text: (f.textContent || '').trim() })).filter((f) => f.text);
const definitionOf = (el) => ({
  oid: attr(el, 'OID'), name: attr(el, 'Name') || attr(el, 'OID'), type: attr(el, 'Type') || '', description: textsOf(kid(el, 'Description')),
  formal: formalOf(el),
});
const externalOf = (el) => (el ? { dictionary: attr(el, 'Dictionary'), version: attr(el, 'Version'), ref: attr(el, 'ref'), href: attr(el, 'href') } : null);

// the questionnaire a file carries, and whether the file still says what it said when it was stored
const originalIn = (root, el) => (el ? { json: el.textContent, untouched: el.getAttribute('fingerprint') === fingerprintOf(root), fingerprint: el.getAttribute('fingerprint'), created: attr(el, 'created') ?? attr(root, 'CreationDateTime') } : undefined);

export function parseOdm(text, opts = {}) {
  const root = parseXml(text);
  if (root.localName !== 'ODM') throw new Error('The file is XML, but not a CDISC ODM file (the root element is not ODM).');
  const study = kid(root, 'Study');
  if (!study) throw new Error('The ODM file has no Study.');
  const mdvEls = kids(study, 'MetaDataVersion');
  const mdvEl = (opts.mdv && mdvEls.find((m) => attr(m, 'OID') === opts.mdv)) || mdvEls[0];
  if (!mdvEl) throw new Error('The ODM file has no MetaDataVersion (no form definitions).');
  const globals = kid(study, 'GlobalVariables');

  const duplicates = []; // an OID defined twice: the last definition is used
  const items = new Map();
  for (const el of kids(mdvEl, 'ItemDef')) {
    const oid = attr(el, 'OID');
    if (!oid) continue;
    if (items.has(oid)) duplicates.push(`ItemDef "${oid}"`);
    items.set(oid, {
      oid, name: attr(el, 'Name') || oid, dataType: (attr(el, 'DataType') || 'text').trim(),
      length: attr(el, 'Length'), significantDigits: attr(el, 'SignificantDigits'),
      question: textsOf(kid(el, 'Question')), description: textsOf(kid(el, 'Description')),
      codeListOid: attr(kid(el, 'CodeListRef'), 'CodeListOID'),
      rangeChecks: kids(el, 'RangeCheck').map((r) => ({
        comparator: (attr(r, 'Comparator') || '').trim().toUpperCase(), softHard: (attr(r, 'SoftHard') || 'Soft').trim(),
        values: kids(r, 'CheckValue').map((v) => (v.textContent || '').trim()), formal: formalOf(r), messages: textsOf(kid(r, 'ErrorMessage')),
      })),
      aliases: aliasesIn(el),
      units: kids(el, 'MeasurementUnitRef').map((u) => attr(u, 'MeasurementUnitOID')).filter(Boolean),
      attrs: extraAttrs(el, 'ItemDef'),
    });
  }

  const codeLists = new Map();
  for (const el of kids(mdvEl, 'CodeList')) {
    const oid = attr(el, 'OID');
    if (!oid) continue;
    if (codeLists.has(oid)) duplicates.push(`CodeList "${oid}"`);
    const entries = [...el.children].filter((c) => c.localName === 'CodeListItem' || c.localName === 'EnumeratedItem');
    codeLists.set(oid, {
      oid, name: attr(el, 'Name') || oid, dataType: (attr(el, 'DataType') || 'text').trim(), external: externalOf(kid(el, 'ExternalCodeList')),
      items: entries.map((c) => ({ coded: attr(c, 'CodedValue') ?? '', order: order(c), rank: attr(c, 'Rank'), decode: c.localName === 'CodeListItem' ? textsOf(kid(c, 'Decode')) : [], aliases: aliasesIn(c), enumerated: c.localName === 'EnumeratedItem' })).sort(byOrder),
      attrs: extraAttrs(el, 'CodeList'),
    });
  }

  const defsOf = (tag) => { // an OID defined twice: the last definition is used
    const out = new Map();
    for (const el of kids(mdvEl, tag)) {
      const oid = attr(el, 'OID');
      if (!oid) continue;
      if (out.has(oid)) duplicates.push(`${tag} "${oid}"`);
      out.set(oid, definitionOf(el));
    }
    return out;
  };
  const itemGroups = new Map();
  for (const el of kids(mdvEl, 'ItemGroupDef')) {
    const oid = attr(el, 'OID');
    if (!oid) continue;
    if (itemGroups.has(oid)) duplicates.push(`ItemGroupDef "${oid}"`);
    itemGroups.set(oid, {
      oid, name: attr(el, 'Name') || oid, repeating: yes(attr(el, 'Repeating')), description: textsOf(kid(el, 'Description')),
      itemRefs: kids(el, 'ItemRef').map((r) => ({ oid: attr(r, 'ItemOID'), order: order(r), mandatory: yes(attr(r, 'Mandatory')), methodOid: attr(r, 'MethodOID'), conditionOid: attr(r, 'CollectionExceptionConditionOID') })).sort(byOrder),
      aliases: aliasesIn(el), attrs: extraAttrs(el, 'ItemGroupDef'),
    });
  }

  const seenForms = new Set();
  const forms = kids(mdvEl, 'FormDef').filter((el) => attr(el, 'OID')).map((el) => { if (seenForms.has(attr(el, 'OID'))) duplicates.push(`FormDef "${attr(el, 'OID')}"`); seenForms.add(attr(el, 'OID')); return el; }).map((el) => ({
    oid: attr(el, 'OID'), name: attr(el, 'Name') || attr(el, 'OID'), repeating: yes(attr(el, 'Repeating')), description: textsOf(kid(el, 'Description')),
    itemGroupRefs: kids(el, 'ItemGroupRef').map((r) => ({ oid: attr(r, 'ItemGroupOID'), order: order(r), mandatory: yes(attr(r, 'Mandatory')), conditionOid: attr(r, 'CollectionExceptionConditionOID') })).sort(byOrder),
    attrs: extraAttrs(el, 'FormDef'),
  }));

  const events = kids(mdvEl, 'StudyEventDef').map((el) => ({
    oid: attr(el, 'OID'), name: attr(el, 'Name') || attr(el, 'OID'), repeating: attr(el, 'Repeating') || 'No', type: attr(el, 'Type') || 'Common',
    formRefs: kids(el, 'FormRef').map((r) => ({ oid: attr(r, 'FormOID'), order: order(r), mandatory: attr(r, 'Mandatory') || 'No' })).sort(byOrder),
  }));

  return {
    odmVersion: attr(root, 'ODMVersion') || '', fileOid: attr(root, 'FileOID') || '',
    study: { oid: attr(study, 'OID') || '', name: (kid(globals, 'StudyName')?.textContent || '').trim(), description: (kid(globals, 'StudyDescription')?.textContent || '').trim(), protocolName: (kid(globals, 'ProtocolName')?.textContent || '').trim() },
    mdv: { oid: attr(mdvEl, 'OID') || '', name: attr(mdvEl, 'Name') || '', description: attr(mdvEl, 'Description') || '' },
    events, forms, itemGroups, items, codeLists, namespaces: namespacesOf(root), duplicates, ignored: ignoredContent(root, mdvEl),
    original: originalIn(root, kid(mdvEl, ORIGINAL_ELEMENT)),
    properties: kids(kid(mdvEl, 'Protocol'), 'Alias').map((a) => [attr(a, 'Context') || '', attr(a, 'Name') || '']).filter(([context]) => context.startsWith('fhir.')),
    units: kids(kid(study, 'BasicDefinitions'), 'MeasurementUnit').map((u) => ({ oid: attr(u, 'OID') || '', name: attr(u, 'Name') || '', symbol: textsOf(kid(u, 'Symbol')), aliases: aliasesIn(u) })).filter((u) => u.oid),
    methods: defsOf('MethodDef'), conditions: defsOf('ConditionDef'),
    formCount: kids(mdvEl, 'FormDef').length, studyCount: kids(root, 'Study').length, mdvCount: mdvEls.length, mdvs: mdvEls.map((m) => ({ oid: attr(m, 'OID') || '', name: attr(m, 'Name') || '', description: attr(m, 'Description') || '' })),
  };
}
