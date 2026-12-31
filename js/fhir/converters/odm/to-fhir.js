// ── ODM → FHIR R4 Questionnaire ──
// toFHIR(odm, { title?, issues?, asForms? (a group per form, also when there is one) }) → Questionnaire. What ODM holds and FHIR has no field for travels in `fhir-qb.app/odm/*` extensions
// (valueString, JSON) so the export can write it back: study (study, events, form), itemgroup, item, codelist, rangechecks.
import { isKnownType, isPartialType } from './validate.js';
import { langColumn } from '../xlsform/lang.js';
import { methodPath, conditionPath, bindOids } from './expression.js';
import { readChecks, withVariables } from './checks.js';
import { FHIR } from '../../urls/fhir.js';
import { APP_URL } from '../../urls/app.js';
import { definitionsOf, variablesRead } from './xpath.js';
import { helpItem } from '../help-item.js';
import { isCodeAlias } from './codes.js';
import { ALIAS, aliasIn, entriesName, isAnswerAlias, isMeasured, OTHER, shapeOf, systemOf, unitCoding } from './answers.js';
import { foldAnswers } from './fold.js';
import { answerPath } from '../formula/to-fhirpath.js';
import { quotedId } from '../formula/text.js';
import { applyProperties } from '../metadata-properties.js';
import { HIDDEN_URLS, unhidden } from './hidden.js';
import { applySettings, isSameFormula, isSetting, isHiddenAlias, putConstant, settingName, startExpressionIn, startFromFormula } from './settings.js';

const NS = APP_URL.odmNs;
const odmExt = (name, value) => ({ url: NS + name, valueString: JSON.stringify(value) });
const translationExt = (code, text) => ({ url: FHIR.translation, extension: [{ url: 'lang', valueCode: code }, { url: 'content', valueString: text }] });

const TYPES = { text: 'string', string: 'string', integer: 'integer', float: 'decimal', double: 'decimal', date: 'date', time: 'time', datetime: 'dateTime', boolean: 'boolean', uri: 'url' };
const LONG_TEXT = 255; // a `text` longer than this is a multi-line box
/** The Alias of a question that stands for a variable the form reads: `%name`. */
export const VARIABLE_ALIAS = 'fhir.variable';
const variableOf = (d) => { const name = d?.aliases.find((a) => a.context === VARIABLE_ALIAS)?.name; return /^[A-Za-z_]\w*$/.test(name ?? '') ? name : null; };

// aliases of options that say more than their code system: kept to be written back
const aliasesKept = (list) => { const all = list.items.map((x) => [x.coded, x.aliases.filter((a) => a.context !== systemOf(x) || a.name !== x.coded)]).filter(([, a]) => a.length); return all.length ? { aliases: Object.fromEntries(all) } : {}; };

/** What the formulas of a condition or calculation know about each question: its type and the repeats around it. */
export function typesOf(items) {
  const typeAt = new Map(); const chainAt = new Map();
  const walk = (list, chain) => {
    for (const it of list || []) {
      const own = shapeOf(it, chain.length > 0) === 'entries' ? [...chain, entriesName(it.linkId)] : chain; // each of its answers is an entry in the file
      chainAt.set(it.linkId, own);
      if (it.type === 'group') { typeAt.set(it.linkId, { type: 'group', inRepeat: chain.length > 0, chain }); walk(it.item, it.repeats ? [...chain, it.linkId] : chain); }
      else {
        typeAt.set(it.linkId, { type: it.type === 'open-choice' ? 'choice' : it.type, uri: it.type === 'url', repeats: !!it.repeats && own === chain, inRepeat: own.length > 0, chain: own,
          ...(it.type === 'quantity' ? { type: 'decimal', quantity: true } : {}), ...(it.type === 'reference' ? { type: 'string', reference: true, path: `${answerPath(it.linkId)}.first().valueReference.reference` } : {}) });
      }
    }
  };
  walk(items, []);
  return { typeAt, chainAt };
}

export function toFHIR(model, opts = {}) {
  const issues = opts.issues || [];
  const note = (severity, nodeId, message) => issues.push({ severity, nodeId: nodeId || '', message });
  const { odm, parts, used: folded } = foldAnswers(model, note);

  // the language of the form: the first one named; a text with no language counts as that language
  const all = [...odm.items.values()].flatMap((i) => i.question).concat([...odm.itemGroups.values()].flatMap((g) => g.description), odm.forms.flatMap((f) => f.description), [...odm.codeLists.values()].flatMap((c) => c.items.flatMap((x) => x.decode)));
  const helps = [...odm.items.values()].flatMap((i) => i.description); // a help text decides the language only when nothing else names one
  const def = (all.find((t) => t.lang) ?? helps.find((t) => t.lang))?.lang ?? '';
  const pick = (texts) => (texts.find((t) => t.lang === def) ?? texts.find((t) => !t.lang) ?? texts[0])?.text ?? '';
  const trExts = (texts) => { // the other languages: a translation each (a language that names no code is left out)
    const shown = pick(texts);
    const seen = new Set();
    const out = [];
    for (const t of texts) {
      const code = t.lang && t.lang !== def ? langColumn(`x::${t.lang}`)?.code : null;
      if (code && t.text !== shown && !seen.has(code)) { seen.add(code); out.push(translationExt(code, t.text)); }
      else if (t.lang && t.lang !== def && !code) note('info', '', `A text in the language "${t.lang}" has no language code and is not converted.`);
    }
    return out;
  };
  const withText = (texts) => { const ex = trExts(texts); return ex.length ? { _text: { extension: ex } } : {}; };

  const usedIds = new Set();
  const uniqueId = (oid) => { let id = oid; for (let n = 2; usedIds.has(id); n++) id = `${oid}_${n}`; usedIds.add(id); return id; };

  const firstLink = new Map(); // item OID → the linkId of its first copy: what a formula means by the OID
  const pending = []; // calculations and collection conditions, translated once every question has its type
  const checked = []; // questions with range checks, the same
  const set = []; // questions and groups with settings kept as aliases
  const shared = (oid, what) => { if (usedIds.has(oid)) note('info', oid, `The ${what} "${oid}" is used more than once: each use becomes a copy of its own.`); };
  const partTypes = opts.partTypes ?? new Map(); // the same for the items that hold parts of an answer
  const asked = opts.asked ?? new Map(); // item OID → the variable it asks for: no question here
  const buildItem = (ref) => {
    const d = odm.items.get(ref.oid);
    if (!d) return null;
    const variable = variableOf(d);
    if (variable) {
      asked.set(d.oid, { type: TYPES[d.dataType.toLowerCase()] ?? 'string', variable, repeats: false, inRepeat: false, chain: [], text: pick(d.question), more: withText(d.question) });
      if (ref.methodOid || ref.conditionOid || d.rangeChecks.length || d.codeListOid) note('warning', '', `"${d.oid}" stands for the variable "${variable}", which is not a question here, so its calculation, condition, checks and options are not kept.`);
      return null;
    }
    shared(d.oid, 'item');
    const linkId = uniqueId(d.oid);
    if (!firstLink.has(d.oid)) firstLink.set(d.oid, linkId);
    const list = d.codeListOid ? odm.codeLists.get(d.codeListOid) : null;
    const dt = d.dataType.toLowerCase();
    let type = TYPES[dt] ?? 'string';
    if (!isKnownType(dt) && !isPartialType(dt)) type = 'string';
    const length = Number(d.length);
    if (type === 'string' && dt === 'text' && Number.isFinite(length) && length > LONG_TEXT) type = 'text';
    const unitsHere = isMeasured(type) ? d.units.map((u) => odm.units.find((x) => x.oid === u)).filter(Boolean) : [];
    const said = aliasIn(d.aliases, ALIAS.type);
    if (isMeasured(type) && (said === 'quantity' || unitsHere.length > 1)) type = 'quantity';
    if ((type === 'string' || type === 'text') && (said === 'reference' || said === 'attachment')) type = said;
    const item = { linkId, text: pick(d.question) || d.name, type };
    const codes = d.aliases.filter(isCodeAlias).map((a) => ({ system: a.context, code: a.name }));
    const extension = [odmExt('item', { oid: d.oid, name: d.name, dataType: d.dataType, length: d.length, significantDigits: d.significantDigits, attrs: d.attrs, aliases: d.aliases.filter((a) => !isSetting(a) && !isAnswerAlias(a)), units: d.units, ...(unitsHere.length ? { unitsRead: true } : {}), ...(d.optionOids ? { options: d.optionOids } : {}), ...(d.open ? { other: d.open.oid } : {}), ...(d.partNames ? { partNames: d.partNames } : {}), ...(d.entries ? { entries: d.entries } : {}), ...(d.entriesName ? { entriesName: d.entriesName } : {}), hasQuestion: d.question.length > 0, ...(codes.length ? { codesFromAliases: true } : {}) })];
    if (codes.length) item.code = codes;
    for (const u of unitsHere) extension.push({ url: type === 'quantity' ? FHIR.unitOption : FHIR.unit, valueCoding: unitCoding(u, pick) });
    if (type === 'reference') for (const target of (aliasIn(d.aliases, ALIAS.targets) ?? '').split(/\s+/).filter((t) => /^[A-Z][A-Za-z]*$/.test(t))) extension.push({ url: FHIR.referenceResource, valueCode: target });
    if (d.repeats || aliasIn(d.aliases, ALIAS.repeats) === 'true') item.repeats = true;
    Object.assign(item, withText(d.question));
    if (ref.mandatory) item.required = true;
    if (list && !list.external) {
      item.type = 'choice';
      item.answerOption = list.items.map((x) => {
        const display = pick(x.decode) || x.coded;
        const tr = trExts(x.decode);
        const score = String(x.rank ?? '').trim();
        if (score && !Number.isFinite(Number(score))) note('info', linkId, `The Rank "${score}" of "${x.coded}" is not a number, so the option has no score.`);
        const rank = score && Number.isFinite(Number(score)) ? { extension: [{ url: FHIR.ordinalValue, valueDecimal: Number(score) }] } : {}; // its score
        const system = systemOf(x);
        return { valueCoding: { ...rank, ...(system ? { system } : {}), code: x.coded, display }, ...(tr.length ? { _valueCoding: { _display: { extension: tr } } } : {}) };
      });
      extension.push(odmExt('codelist', { oid: list.oid, name: list.name, dataType: list.dataType, enumerated: list.items.filter((x) => x.enumerated).map((x) => x.coded), ...aliasesKept(list), attrs: list.attrs }));
    }
    else if (list?.external && /^https?:\/\//i.test(list.external.href || '')) { // an external list with a web address is a value set
      item.type = 'choice';
      item.answerValueSet = list.external.href;
      extension.push(odmExt('codelist', { oid: list.oid, name: list.name, dataType: list.dataType, external: list.external, attrs: list.attrs }));
      note('info', linkId, `The external code list of "${linkId}" is used as the value set ${list.external.href}.`);
    }
    if (d.open && item.type === 'choice') {
      item.type = 'open-choice';
      const label = pick(d.open.label);
      const more = withText(d.open.label)._text;
      if ((label && label !== OTHER) || more) extension.push({ url: FHIR.openLabel, valueString: label, ...(more ? { _valueString: more } : {}) });
    }
    for (const [key, url] of [['min', FHIR.minOccurs], ['max', FHIR.maxOccurs]]) if (d.limits?.[key] !== undefined) extension.push({ url, valueInteger: d.limits[key] });
    if ((item.type === 'string' || item.type === 'text') && Number.isFinite(length) && length > 0) item.maxLength = length;
    if (list?.external && !item.answerValueSet) extension.push(odmExt('codelist', { oid: list.oid, name: list.name, dataType: list.dataType, external: list.external, attrs: list.attrs }));
    if ((item.type === 'decimal' || item.type === 'quantity') && d.significantDigits !== undefined && Number.isFinite(Number(d.significantDigits))) extension.push({ url: FHIR.maxDecimalPlaces, valueInteger: Number(d.significantDigits) });
    item.extension = extension;
    if (d.aliases.some(isSetting)) set.push({ item, aliases: d.aliases });
    if (d.rangeChecks.length) checked.push({ item, oid: d.oid, rangeChecks: d.rangeChecks, numericCode: !!list && ['integer', 'float', 'double'].includes(list.dataType.toLowerCase()) });
    if (d.description.length) { // the description of a question is its help text
      let helpId = `${linkId}-help`;
      while (usedIds.has(helpId) || odm.items.has(helpId) || odm.itemGroups.has(helpId)) helpId += '_h';
      usedIds.add(helpId);
      item.item = [{ ...helpItem(helpId, pick(d.description)), ...withText(d.description) }];
    }
    if (ref.methodOid) pending.push({ item, kind: 'method', oid: ref.methodOid });
    if (ref.conditionOid) pending.push({ item, kind: 'condition', oid: ref.conditionOid });
    if (isPartialType(dt)) note('warning', linkId, `Data type "${d.dataType}" of "${linkId}" has no FHIR counterpart: it is a text question.`);
    else if (!isKnownType(dt)) note('warning', linkId, `Data type "${d.dataType}" of "${linkId}" is not supported: it is a text question.`);
    return item;
  };

  const buildGroup = (ref) => {
    const g = odm.itemGroups.get(ref.oid);
    if (!g) return null;
    shared(g.oid, 'group');
    if (g.itemRefs.length && g.itemRefs.every((r) => variableOf(odm.items.get(r.oid)))) { g.itemRefs.forEach(buildItem); if (ref.conditionOid) note('warning', '', `The group "${g.oid}" stands for the variables of the form, so its collection condition is not kept.`); return null; }
    const linkId = uniqueId(g.oid);
    const item = { linkId, text: pick(g.description) || g.name, type: 'group', item: g.itemRefs.map(buildItem).filter(Boolean) };
    Object.assign(item, withText(g.description));
    if (g.repeating) item.repeats = true;
    const empty = !item.item.length; // a required group with nothing in it could never be completed: the flag is only kept to write back
    if (ref.mandatory && !empty) item.required = true;
    item.extension = [odmExt('itemgroup', { oid: g.oid, name: g.name, hasDescription: g.description.length > 0, refMandatory: empty && ref.mandatory, attrs: g.attrs })];
    if (ref.conditionOid) pending.push({ item, kind: 'condition', oid: ref.conditionOid });
    if (g.aliases.some(isSetting)) set.push({ item, aliases: g.aliases });
    return item;
  };

  const q = { resourceType: 'Questionnaire', status: 'draft', title: opts.title || odm.study.name || odm.forms[0]?.name || 'ODM form', item: [], extension: [] };
  if (odm.study.description) q.description = odm.study.description;
  q.extension.push(odmExt('study', { fileOid: odm.fileOid, odmVersion: odm.odmVersion, study: odm.study, mdv: odm.mdv, events: odm.events, defaultLanguage: def, units: odm.units, namespaces: odm.namespaces, title: q.title, description: q.description ?? '' })); // title and description as imported: an edit is told from them

  const formMeta = (f) => ({ oid: f.oid, name: f.name, repeating: f.repeating, hasDescription: f.description.length > 0, description: f.description, attrs: f.attrs });
  if (odm.forms.length === 1 && !opts.asForms) { // one form: its groups are the questionnaire
    const f = odm.forms[0];
    q.item = f.itemGroupRefs.map(buildGroup).filter(Boolean);
    q.extension.push(odmExt('form', formMeta(f)));
    if (f.name && !opts.title && !odm.study.name) q.title = f.name;
  } else {
    q.item = odm.forms.map((f) => ({
      linkId: uniqueId(f.oid), text: pick(f.description) || f.name, type: 'group', ...withText(f.description), ...(f.repeating ? { repeats: true } : {}),
      item: f.itemGroupRefs.map(buildGroup).filter(Boolean), extension: [odmExt('formdef', formMeta(f))],
    }));
  }

  // calculations and collection conditions: FHIRPath where the formula can be told, else kept to write back
  const { typeAt, chainAt } = typesOf(q.item);
  const used = new Set(folded);
  const needed = new Set();
  // an item that holds a part of an answer, as what it says of the question
  for (const [oid, { of, code, free }] of parts) {
    const main = firstLink.get(of);
    const { inRepeat, chain } = typeAt.get(main) ?? {};
    const answers = main !== undefined && answerPath(main);
    if (!answers) continue;
    partTypes.set(oid, { repeats: false, inRepeat, chain, ...(code === undefined ? { type: 'string', path: `${answers}.valueString.first()` }
      : { type: 'boolean', test: true, path: free ? `${answers}.valueString.exists()` : `('${quotedId(code)}' in ${answers}.valueCoding.code)` }) });
  }
  const known = (item) => ({ linkIdOf: (oid) => firstLink.get(oid) ?? (asked.has(oid) || partTypes.has(oid) ? oid : undefined), typeOf: (n) => typeAt.get(n) ?? asked.get(n) ?? partTypes.get(n), repeatChain: chainAt.get(item.linkId) ?? [], self: item.linkId });
  // a formula that is only kept still needs the question it reads when it is written back
  const keepInputs = (formal) => { for (const [oid, v] of asked) if (formal.some((f) => bindOids(f.text, (x) => (x === oid ? '\u0000' : undefined)).includes('\u0000'))) needed.add(v.variable); };
  for (const one of checked) {
    const { extension, checks } = readChecks({ ...one, ctx: known(one.item), pick, withText, note });
    one.item.extension.push(...extension, odmExt('rangechecks', checks));
    for (const c of checks) if (!c.fp && !c.limit) keepInputs(c.formal ?? []);
  }
  const constants = [];
  const outdated = ({ linkId }) => note('warning', linkId, `The calculation of "${linkId}" was changed in the file, so the expression it started with is left out.`);
  const aliasesOf = (item) => set.find((s) => s.item === item)?.aliases ?? [];
  for (const p of pending) {
    let def = (p.kind === 'method' ? odm.methods : odm.conditions).get(p.oid);
    if (!def) continue;
    used.add(`${p.kind}:${p.oid}`);
    const start = p.kind === 'method' ? startFromFormula(def, p.item) : null;
    if (start) {
      constants.push([p.item, start]);
      if (startExpressionIn(aliasesOf(p.item))) outdated(p.item);
      p.item.readOnly = true;
      p.item.extension.push(odmExt('method', { def, start }));
      note('info', p.item.linkId, `The calculation "${def.oid}" of "${p.item.linkId}" is a fixed value: the question starts with it and is read-only.`);
      continue;
    }
    const never = p.kind === 'condition' ? unhidden(def) : null;
    if (never) {
      p.item.extension.push({ url: FHIR.hidden, valueBoolean: true });
      note('info', p.item.linkId, `The collection condition "${def.oid}" always holds, so "${p.item.linkId}" is hidden.`);
      if (!never.rest) { p.item.extension.push(odmExt('condition', { whole: def })); continue; }
      never.whole = def;
      def = never.rest;
    }
    const ctx = known(p.item);
    const r = p.kind === 'method' ? methodPath(def, p.item.type, ctx) : conditionPath(def, ctx);
    p.item.extension.push(odmExt(p.kind, { def, fp: r.fp ?? null, ...(never ? { whole: never.whole } : {}) }));
    const what = p.kind === 'method' ? `calculation "${def.oid}"` : `collection condition "${def.oid}"`;
    const starts = p.kind === 'method' ? startExpressionIn(aliasesOf(p.item)) : null;
    if (starts) {
      p.item.readOnly = true;
      if (!r.fp || !isSameFormula(r.fp, starts.expression)) outdated(p.item);
    }
    if (!r.fp) { keepInputs(def.formal); note('warning', p.item.linkId, `The ${what} of "${p.item.linkId}" is kept but not applied: ${r.reason}.`); continue; }
    // the calculation of a question that only starts with it; an edited one is a calculation
    if (starts && isSameFormula(r.fp, starts.expression)) {
      p.item.extension.at(-1).valueString = JSON.stringify({ def, fp: starts.expression });
      p.item.extension.push({ url: FHIR.initialExpression, valueExpression: starts });
      continue;
    }
    if (p.kind === 'method') { p.item.extension.push({ url: FHIR.calculatedExpression, valueExpression: { language: 'text/fhirpath', expression: r.fp } }); p.item.readOnly = true; }
    else p.item.extension.push({ url: FHIR.enableWhenExpression, valueExpression: { language: 'text/fhirpath', expression: r.fp } });
    if (!never) note('info', p.item.linkId, `The ${what} of "${p.item.linkId}" is applied${p.kind === 'condition' ? ': the question is shown unless the condition holds' : ''}.`);
  }
  // the calculation of a starting expression was taken out of the file: the expression is still known
  const calculated = new Set(pending.filter((p) => p.kind === 'method' && odm.methods.has(p.oid)).map((p) => p.item));
  for (const { item, aliases } of set) {
    const starts = item.type !== 'group' && !calculated.has(item) && startExpressionIn(aliases);
    if (starts) { item.readOnly = true; item.extension.push({ url: FHIR.initialExpression, valueExpression: starts }); }
  }
  for (const { item, aliases } of set) applySettings(item, aliases, (a) => note('warning', item.linkId, `The alias "${a.context}" of "${item.linkId}" (${settingName(a)}) does not fit it, or is there twice, and is left out.`));
  // a question that is hidden only because its group is says nothing of its own
  for (const { item: group, aliases } of set) {
    if (group.type !== 'group' || !aliases.some(isHiddenAlias)) continue;
    for (const i of group.item) if (i.type !== 'group' && !aliasesOf(i).some(isHiddenAlias)) i.extension = i.extension.filter((e) => !HIDDEN_URLS.includes(e.url));
  }
  for (const [item, start] of constants) putConstant(item, start);
  for (const [kind, defs] of [['method', odm.methods], ['condition', odm.conditions]]) {
    const unused = [...defs.keys()].filter((oid) => !used.has(`${kind}:${oid}`));
    if (unused.length) note('info', '', `The ${kind === 'method' ? 'MethodDef' : 'ConditionDef'} ${unused.map((o) => `"${o}"`).join(', ')} is not used by any item and is not converted.`);
  }
  if (asked.size) q.extension.push(odmExt('variables', Object.fromEntries([...asked].map(([oid, v]) => [v.variable, { oid, type: v.type, text: v.text, ...v.more }])))); // written back under the same OIDs
  // the title and description are read from the study, which other programs edit
  applyProperties(q, odm.properties, issues, { what: 'metadata entry', native: ['title', 'description'], extra: ['version'], extensions: [FHIR.variable] });
  for (const name of needed) if (!q.extension.some((e) => e.url === FHIR.variable && e.valueExpression?.name === name)) q.extension.push({ url: FHIR.variable, valueExpression: { name, language: 'text/fhirpath', expression: '{}' } });
  // what the variables were when the formula was read: another value makes its XPath out of date
  const definitions = new Map([...definitionsOf(q)].filter(([, value]) => value.trim() !== '{}')); // one without a value is asked for
  for (const { item } of pending) {
    for (const [kind, url] of [['method', FHIR.calculatedExpression], ['method', FHIR.initialExpression], ['condition', FHIR.enableWhenExpression]]) {
      const held = item.extension.find((e) => e.url === NS + kind);
      const formula = item.extension.find((e) => e.url === url)?.valueExpression.expression;
      const read = formula ? variablesRead(formula, definitions) : {};
      if (held && Object.keys(read).length && JSON.parse(held.valueString).fp === formula) held.valueString = JSON.stringify({ ...JSON.parse(held.valueString), variables: read });
    }
  }
  for (const { item } of checked) {
    const held = item.extension.find((e) => e.url === `${NS}rangechecks`);
    held.valueString = JSON.stringify(withVariables(JSON.parse(held.valueString), definitions));
  }
  if (!q.extension.length) delete q.extension;
  return q;
}
