// ── ODM → FHIR R4 Questionnaire ──
// toFHIR(odm, { title?, issues? }) → Questionnaire. What ODM holds and FHIR has no field for travels in `fhir-qb.app/odm/*` extensions
// (valueString, JSON) so the export can write it back: study (study, events, form), itemgroup, item, codelist, rangechecks.
import { isKnownType, isPartialType } from './validate.js';
import { langColumn } from '../xlsform/lang.js';
import { methodPath, conditionPath, bindOids } from './expression.js';
import { FHIR } from '../../urls/fhir.js';
import { APP_URL } from '../../urls/app.js';
import { definitionsOf, variablesRead } from './xpath.js';
import { helpItem } from '../help-item.js';
import { isCodeAlias } from './codes.js';
import { applyProperties } from '../metadata-properties.js';

const NS = APP_URL.odmNs;
const odmExt = (name, value) => ({ url: NS + name, valueString: JSON.stringify(value) });
const translationExt = (code, text) => ({ url: FHIR.translation, extension: [{ url: 'lang', valueCode: code }, { url: 'content', valueString: text }] });

const TYPES = { text: 'string', string: 'string', integer: 'integer', float: 'decimal', double: 'decimal', date: 'date', time: 'time', datetime: 'dateTime', boolean: 'boolean', uri: 'url' };
const LONG_TEXT = 255; // a `text` longer than this is a multi-line box
/** The Alias of a question that stands for a variable the form reads: `%name`. */
export const VARIABLE_ALIAS = 'fhir.variable';
const variableOf = (d) => { const name = d?.aliases.find((a) => a.context === VARIABLE_ALIAS)?.name; return /^[A-Za-z_]\w*$/.test(name ?? '') ? name : null; };
const quote = (s) => `'${String(s).replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;
const rows = (item) => `%resource.repeat(item).where(linkId=${quote(item)}).answer`;
const VALUE = { integer: 'first().valueInteger', decimal: 'first().select(valueDecimal | valueInteger)', date: 'first().valueDate.toDate()', dateTime: 'first().valueDateTime.toDateTime()', time: 'first().valueTime.toTime()', boolean: 'first().valueBoolean', string: 'first().valueString', text: 'first().valueString', url: 'first().select(valueUri | valueString)', choice: 'first().valueCoding.code' };
const OPS = { LT: '<', LE: '<=', GT: '>', GE: '>=', EQ: '=', NE: '!=' };

/** FHIRPath literal of a check value for an answer of `type`, or null when the text is not a value of that type. */
function literal(type, v) {
  const t = String(v).trim();
  if (type === 'integer' || type === 'decimal') return /^-?(\d+(\.\d*)?|\.\d+)$/.test(t) ? String(Number(t)) : null;
  if (type === 'date') return /^\d{4}-\d{2}-\d{2}$/.test(t) ? `@${t}` : null;
  if (type === 'dateTime') return /^\d{4}-\d{2}-\d{2}T[\d:.]+(Z|[+-]\d{2}:\d{2})$/.test(t) ? `@${t}` : null;
  if (type === 'time') return /^\d{2}:\d{2}(:\d{2})?$/.test(t) ? `@T${t.length === 5 ? `${t}:00` : t}` : null;
  if (type === 'boolean') return /^(true|false)$/i.test(t) ? t.toLowerCase() : null;
  return quote(t);
}

/** A RangeCheck as a FHIRPath rule over the item's own answer; an empty answer passes. Null when it cannot be one. */
export const defaultRangeMessage = (c) => `The value is outside the range (${c.comparator} ${c.values.join(', ')}).`;

// numericCode: the code list holds numbers, so its codes are compared as numbers (10 is above 5)
export function rangeCheckPath(linkId, type, check, numericCode = false) {
  const numeric = numericCode && type === 'choice';
  const value = numeric ? `${rows(linkId)}.first().valueCoding.code.toDecimal()` : `${rows(linkId)}.${VALUE[type] ?? VALUE.string}`;
  const lits = check.values.map((v) => literal(numeric ? 'decimal' : type, v));
  if (!lits.length || lits.some((l) => l === null)) return null;
  let test;
  if (check.comparator === 'IN' || check.comparator === 'NOTIN') {
    const any = lits.map((l) => `(${value} = ${l})`).join(' or ');
    test = check.comparator === 'IN' ? `(${any})` : `((${any}).not())`;
  } else if (OPS[check.comparator] && lits.length === 1) test = `(${value} ${OPS[check.comparator]} ${lits[0]})`;
  else return null;
  return `${rows(linkId)}.empty() or ${numeric ? `${value}.empty() or ` : ''}${test}`; // an answer that is no number (a code like UNK in a numeric list) is not judged
}

/** What the formulas of a condition or calculation know about each question: its type and the repeats around it. */
export function typesOf(items) {
  const typeAt = new Map(); const chainAt = new Map();
  const walk = (list, chain) => {
    for (const it of list || []) {
      chainAt.set(it.linkId, chain);
      if (it.type === 'group') { typeAt.set(it.linkId, { type: 'group', inRepeat: chain.length > 0, chain }); walk(it.item, it.repeats ? [...chain, it.linkId] : chain); }
      else typeAt.set(it.linkId, { type: it.type, uri: it.type === 'url', repeats: !!it.repeats, inRepeat: chain.length > 0, chain });
    }
  };
  walk(items, []);
  return { typeAt, chainAt };
}

export function toFHIR(odm, opts = {}) {
  const issues = opts.issues || [];
  const note = (severity, nodeId, message) => issues.push({ severity, nodeId: nodeId || '', message });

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
  const shared = (oid, what) => { if (usedIds.has(oid)) note('info', oid, `The ${what} "${oid}" is used more than once: each use becomes a copy of its own.`); };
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
    const item = { linkId, text: pick(d.question) || d.name, type };
    const codes = d.aliases.filter(isCodeAlias).map((a) => ({ system: a.context, code: a.name }));
    const extension = [odmExt('item', { oid: d.oid, name: d.name, dataType: d.dataType, length: d.length, significantDigits: d.significantDigits, attrs: d.attrs, aliases: d.aliases, units: d.units, hasQuestion: d.question.length > 0, ...(codes.length ? { codesFromAliases: true } : {}) })];
    if (codes.length) item.code = codes;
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
        return { valueCoding: { ...rank, code: x.coded, display }, ...(tr.length ? { _valueCoding: { _display: { extension: tr } } } : {}) };
      });
      extension.push(odmExt('codelist', { oid: list.oid, name: list.name, dataType: list.dataType, enumerated: list.items.filter((x) => x.enumerated).map((x) => x.coded), attrs: list.attrs }));
    }
    else if (list?.external && /^https?:\/\//i.test(list.external.href || '')) { // an external list with a web address is a value set
      item.type = 'choice';
      item.answerValueSet = list.external.href;
      extension.push(odmExt('codelist', { oid: list.oid, name: list.name, dataType: list.dataType, external: list.external, attrs: list.attrs }));
      note('info', linkId, `The external code list of "${linkId}" is used as the value set ${list.external.href}.`);
    }
    if ((item.type === 'string' || item.type === 'text') && Number.isFinite(length) && length > 0) item.maxLength = length;
    if (list?.external && !item.answerValueSet) extension.push(odmExt('codelist', { oid: list.oid, name: list.name, dataType: list.dataType, external: list.external, attrs: list.attrs }));
    if (item.type === 'decimal' && d.significantDigits !== undefined && Number.isFinite(Number(d.significantDigits))) extension.push({ url: FHIR.maxDecimalPlaces, valueInteger: Number(d.significantDigits) });
    // RangeCheck → a rule over the answer (a Soft check is a warning); the originals are kept to write back
    const checks = d.rangeChecks.map((c, i) => {
      const fp = rangeCheckPath(linkId, item.type, c, !!list && ['integer', 'float', 'double'].includes(list.dataType.toLowerCase()));
      const key = `odm-rc-${i + 1}-${linkId}`.replace(/[^A-Za-z0-9\-.]/g, '-').slice(0, 64);
      if (fp) {
        extension.push({ url: FHIR.constraint, extension: [
          { url: 'key', valueId: key }, { url: 'severity', valueCode: c.softHard.toLowerCase() === 'hard' ? 'error' : 'warning' }, { url: 'expression', valueString: fp },
          { url: 'human', valueString: pick(c.messages) || defaultRangeMessage(c) },
        ] });
      } else note('warning', linkId, `The range check ${c.comparator} ${c.values.join(', ')} of "${linkId}" could not be converted: it is kept but not checked.`);
      return { ...c, key: fp ? key : null, fp };
    });
    if (checks.length) extension.push(odmExt('rangechecks', checks));
    item.extension = extension;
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
    return item;
  };

  const q = { resourceType: 'Questionnaire', status: 'draft', title: opts.title || odm.study.name || odm.forms[0]?.name || 'ODM form', item: [], extension: [] };
  if (odm.study.description) q.description = odm.study.description;
  q.extension.push(odmExt('study', { fileOid: odm.fileOid, odmVersion: odm.odmVersion, study: odm.study, mdv: odm.mdv, events: odm.events, defaultLanguage: def, units: odm.units, namespaces: odm.namespaces, title: q.title, description: q.description ?? '' })); // title and description as imported: an edit is told from them

  const formMeta = (f) => ({ oid: f.oid, name: f.name, repeating: f.repeating, hasDescription: f.description.length > 0, description: f.description, attrs: f.attrs });
  if (odm.forms.length === 1) { // one form: its groups are the questionnaire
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
  const used = new Set();
  const needed = new Set();
  for (const p of pending) {
    const def = (p.kind === 'method' ? odm.methods : odm.conditions).get(p.oid);
    if (!def) continue;
    used.add(`${p.kind}:${p.oid}`);
    const ctx = { linkIdOf: (oid) => firstLink.get(oid) ?? (asked.has(oid) ? oid : undefined), typeOf: (n) => typeAt.get(n) ?? asked.get(n), repeatChain: chainAt.get(p.item.linkId) ?? [], self: p.item.linkId };
    const r = p.kind === 'method' ? methodPath(def, p.item.type, ctx) : conditionPath(def, ctx);
    p.item.extension.push(odmExt(p.kind, { def, fp: r.fp ?? null }));
    const what = p.kind === 'method' ? `calculation "${def.oid}"` : `collection condition "${def.oid}"`;
    // a formula that is only kept still needs the question it reads when it is written back
    if (!r.fp) for (const [oid, v] of asked) if (def.formal.some((f) => bindOids(f.text, (x) => (x === oid ? '\u0000' : undefined)).includes('\u0000'))) needed.add(v.variable);
    if (!r.fp) { note('warning', p.item.linkId, `The ${what} of "${p.item.linkId}" is kept but not applied: ${r.reason}.`); continue; }
    if (p.kind === 'method') { p.item.extension.push({ url: FHIR.calculatedExpression, valueExpression: { language: 'text/fhirpath', expression: r.fp } }); p.item.readOnly = true; }
    else p.item.extension.push({ url: FHIR.enableWhenExpression, valueExpression: { language: 'text/fhirpath', expression: r.fp } });
    note('info', p.item.linkId, `The ${what} of "${p.item.linkId}" is applied${p.kind === 'condition' ? ': the question is shown unless the condition holds' : ''}.`);
  }
  for (const [kind, defs] of [['method', odm.methods], ['condition', odm.conditions]]) {
    const unused = [...defs.keys()].filter((oid) => !used.has(`${kind}:${oid}`));
    if (unused.length) note('info', '', `The ${kind === 'method' ? 'MethodDef' : 'ConditionDef'} ${unused.map((o) => `"${o}"`).join(', ')} is not used by any item and is not converted.`);
  }
  if (asked.size) q.extension.push(odmExt('variables', Object.fromEntries([...asked].map(([oid, v]) => [v.variable, { oid, type: v.type, text: v.text, ...v.more }])))); // written back under the same OIDs
  // the title and description are read from the study, which other programs edit
  applyProperties(q, odm.properties, issues, { what: 'metadata entry', native: ['title', 'description'], extra: ['version'], extensions: [FHIR.variable] });
  for (const name of needed) if (!q.extension.some((e) => e.url === FHIR.variable && e.valueExpression?.name === name)) q.extension.push({ url: FHIR.variable, valueExpression: { name, language: 'text/fhirpath', expression: '{}' } });
  // what the variables were when the formula was read: another value makes its XPath out of date
  const definitions = definitionsOf(q);
  for (const { item } of pending) {
    for (const [kind, url] of [['method', FHIR.calculatedExpression], ['condition', FHIR.enableWhenExpression]]) {
      const held = item.extension.find((e) => e.url === NS + kind);
      const formula = item.extension.find((e) => e.url === url)?.valueExpression.expression;
      const read = formula ? variablesRead(formula, definitions) : {};
      if (held && Object.keys(read).length) held.valueString = JSON.stringify({ ...JSON.parse(held.valueString), variables: read });
    }
  }
  if (!q.extension.length) delete q.extension;
  return q;
}
