// ── Questionnaire Properties (metadata) modal ────────────────────────────────
import { Modal } from './modal-base.js';
import { renderMetaSections } from './metadata-sections/index.js';import { AppEvents } from '../../events.js';
import { VERSION_ALGO_OPTIONS, VERSION_ALGO_SYSTEM } from './metadata-sections/data.js';
// The value without empty strings, lists and objects; undefined when nothing is left
function withoutEmpty(v) {
  if (v === '' || v === null) return undefined;
  if (typeof v !== 'object') return v;
  const entries = Object.entries(v).map(([k, x]) => [k, withoutEmpty(x)]).filter(([, x]) => x !== undefined);
  if (!entries.length) return undefined;
  return Array.isArray(v) ? entries.map(([, x]) => x) : Object.fromEntries(entries);
}

class MetadataModal extends Modal {
  getName() { return 'metadataModal'; }
  constructor() {
    super();
    this._pending = null;
  }

  open(questMeta) {
    this._questMeta = questMeta;
    this._pending = {
      id:            questMeta.id,
      url:           questMeta.url,
      version:       questMeta.version,
      title:         questMeta.title,
      status:        questMeta.status || 'draft',
      publisher:     questMeta.publisher,
      description:   questMeta.description,
      name:          questMeta.name,
      date:          questMeta.date,
      subjectType:   [...(questMeta.subjectType || [])],
      purpose:       questMeta.purpose,
      copyright:     questMeta.copyright,
      approvalDate:  questMeta.approvalDate,
      lastReviewDate: questMeta.lastReviewDate,
      effectivePeriodStart: questMeta.effectivePeriodStart,
      effectivePeriodEnd:   questMeta.effectivePeriodEnd,
      experimental: questMeta.experimental === null ? '' : String(questMeta.experimental),
      language:     questMeta.language || '',
      derivedFrom:  [...(questMeta.derivedFrom || [])],
      replaces:     [...(questMeta.replaces     || [])],
      codes: JSON.parse(JSON.stringify(questMeta._rawCode || [])),
      metaVersionId:  questMeta._metaVersionId  || '',
      metaSource:     questMeta._metaSource      || '',
      implicitRules:  questMeta._implicitRules   || '',
      metaProfile:    [...(questMeta._rawMetaProfile  || [])],
      metaTag:        JSON.parse(JSON.stringify(questMeta._rawMetaTag      || [])),
      metaSecurity:   JSON.parse(JSON.stringify(questMeta._rawMetaSecurity || [])),
      identifiers:    JSON.parse(JSON.stringify(questMeta._rawIdentifier   || [])),
      contacts:       JSON.parse(JSON.stringify(questMeta._rawContact      || [])),
      jurisdictions:  JSON.parse(JSON.stringify(questMeta._rawJurisdiction || [])),
      preferredTermServer: questMeta.preferredTermServer || '',
      targetStructureMap: questMeta.targetStructureMap || '',
      sourceStructureMap: questMeta.sourceStructureMap || '',
      launchContexts: JSON.parse(JSON.stringify(questMeta.launchContexts || [])),
      copyrightLabel:  questMeta.copyrightLabel || '',
      versionAlgo:     questMeta._versionAlgorithmCoding?.code || (questMeta._versionAlgorithmString ? '__custom__' : ''),
      versionAlgoExpr: questMeta._versionAlgorithmString || '',
      // modifierExtension[] — round-trip only; never shown in UI but preserved
      _rawModifierExtension: JSON.parse(JSON.stringify(questMeta._rawModifierExtension || [])),
    };
    this.setTitle('Questionnaire Properties', '');
    this.body.innerHTML = '';
    // the rows filled from the Questionnaire, told apart from the ones added in the dialog
    this._loadedRows = new Set(['codes', 'metaTag', 'metaSecurity', 'identifiers', 'contacts', 'jurisdictions'].flatMap(k => this._pending[k]));
    renderMetaSections(this.body, this._pending, questMeta);
    super.open();
  }

  _apply() {
    if (!this._pending) return;
    const p = this._pending;
    const questMeta = this._questMeta;
    if (!questMeta) return;
    questMeta.id            = p.id.trim();
    questMeta.url           = p.url.trim();
    questMeta.version       = p.version.trim();
    questMeta.title         = p.title.trim();
    questMeta.status        = p.status;
    questMeta.publisher     = p.publisher.trim();
    questMeta.description   = p.description.trim();
    questMeta.name          = p.name.trim();
    questMeta.date          = p.date.trim();
    questMeta.subjectType   = p.subjectType.filter(t => t.trim());
    questMeta.purpose       = p.purpose.trim();
    questMeta.copyright     = p.copyright.trim();
    questMeta.copyrightLabel = p.copyrightLabel.trim();
    if (p.versionAlgo === '__custom__') {
      questMeta._versionAlgorithmString = p.versionAlgoExpr.trim();
      questMeta._versionAlgorithmCoding = null;
    } else if (p.versionAlgo) {
      const opt = VERSION_ALGO_OPTIONS.find(o => o.value === p.versionAlgo);
      const display = opt ? opt.label.split(' \u2014 ')[1] || p.versionAlgo : p.versionAlgo;
      questMeta._versionAlgorithmCoding = { system: VERSION_ALGO_SYSTEM, code: p.versionAlgo, display };
      questMeta._versionAlgorithmString = '';
    } else {
      questMeta._versionAlgorithmString = '';
      questMeta._versionAlgorithmCoding = null;
    }
    questMeta.approvalDate  = p.approvalDate.trim();
    questMeta.lastReviewDate = p.lastReviewDate.trim();
    questMeta.effectivePeriodStart = p.effectivePeriodStart.trim();
    questMeta.effectivePeriodEnd   = p.effectivePeriodEnd.trim();
    questMeta.experimental = p.experimental === '' ? null : p.experimental === 'true';
    questMeta.language     = p.language;
    questMeta.derivedFrom  = p.derivedFrom.filter(u => u.trim());
    questMeta.replaces     = p.replaces.filter(u => u.trim());
    // a new row is kept when it says something; what was there when the dialog opened is never dropped for its shape
    const keep = (list, was, says) => {
      // the sections add empty fields to the draft rows: compare without them
      const bare = x => JSON.stringify(withoutEmpty(x) ?? null);
      const before = new Map((was || []).map(x => [bare(x), x]));
      return list.flatMap(x => {
        if (before.has(bare(x))) return [before.get(bare(x))];
        if (this._loadedRows.has(x)) return withoutEmpty(x) === undefined ? [] : [withoutEmpty(x)]; // edited: its shape is not ours to judge
        return says(x) ? [x] : [];
      });
    };
    const filteredCodes = keep(p.codes, questMeta._rawCode, c => [c.system, c.code, c.display].some(x => x?.trim()));
    questMeta._rawCode = filteredCodes.length ? filteredCodes : null;
    questMeta._metaVersionId   = p.metaVersionId.trim();
    questMeta._metaSource      = p.metaSource.trim();
    questMeta._implicitRules   = p.implicitRules.trim();
    questMeta._rawMetaProfile  = p.metaProfile.filter(u => u.trim());
    questMeta._rawMetaTag      = keep(p.metaTag, questMeta._rawMetaTag, c => c.code?.trim());
    questMeta._rawMetaSecurity = keep(p.metaSecurity, questMeta._rawMetaSecurity, c => c.code?.trim());
    questMeta._rawIdentifier   = keep(p.identifiers, questMeta._rawIdentifier, i => i.system?.trim() || i.value?.trim());
    const filteredContacts = keep(p.contacts, questMeta._rawContact, c => c.name?.trim() || c.telecom?.some(t => t.value?.trim()));
    questMeta._rawContact = filteredContacts.length ? filteredContacts : null;
    const filteredJur = keep(p.jurisdictions, questMeta._rawJurisdiction, jur => jur.coding?.[0]?.code?.trim());
    questMeta._rawJurisdiction = filteredJur.length ? filteredJur : null;
    questMeta.preferredTermServer = p.preferredTermServer.trim();
    questMeta.targetStructureMap = p.targetStructureMap.trim();
    questMeta.sourceStructureMap = p.sourceStructureMap.trim();
    questMeta.launchContexts = p.launchContexts.filter(lc => lc.name.trim());
    questMeta._rawModifierExtension = p._rawModifierExtension || [];
    this._cancel();
    document.dispatchEvent(new CustomEvent(AppEvents.QUESTIONNAIRE_META_CHANGED));
  }

  _cancel() {
    this._pending = null;
    this.close();
  }
}

const _modal = new MetadataModal();
export const open = () => _modal.open();

// Self-wire: MetadataCard dispatches METADATA_EDIT_REQUESTED when Edit is clicked
import { AppEvents as _AppEvents } from '../../events.js';
if (typeof document !== 'undefined') {
  document.addEventListener(_AppEvents.METADATA_EDIT_REQUESTED, e => {
    const questMeta = e.detail?.questMeta;
    if (questMeta) _modal.open(questMeta);
  });
}
