// ── FHIR R4 Questionnaire → CDISC ODM 1.3.2 (XML) ──
// toOdm(questionnaire, { issues?, now?, embedOriginal?, names? (a Map to fill: linkId → { kind, oid }), written? (a Map to fill: linkId → its rules that became checks) }) → XML text. Stored originals (see to-fhir.js) are written back while the questionnaire still says what they said.
// ODM has forms, item groups (not nested), items and code lists; whatever it cannot hold is reported in opts.issues.
import { FHIR } from '../../urls/fhir.js';
import { toFHIR, typesOf, VARIABLE_ALIAS } from './to-fhir.js';
import { parseOdm } from './parse.js';
import { getFhirpath } from '../../../core/fhirpath.js';
import { APP_URL } from '../../urls/app.js';
import { xpathOf, checkPath, conditionPath, methodPath } from './expression.js';
import { limitsOf, writeChecks } from './checks.js';
import { translationsIn } from './translations.js';
import { ALIAS, anyCheck, asksFree, boxLabel, boxName, countCheck, entriesOf, isChoice, isMeasured, markOfMethod, markOfTexts, notChosen, OTHER, otherCode, otherName, unitAliases, unitCoding, unitsOf } from './answers.js';
import { DATED, ordersTimes, quoted, ruleParts } from './rules.js';
import { hiding, HIDDEN_URLS, isHidden } from './hidden.js';
import { choosing, computedStart, constantOf, fixedStart, isSameStart, settingsOf } from './settings.js';
import { storable } from '../stored-original.js';
import { formulaContext, linkIdsOf, refText, renameLinkIds, spelledOut, tiedTo, variablesRead, xpathFromFhirPath, xpathLanguage } from './xpath.js';
import { parseXml } from './xml.js';
import { fingerprintOf, ORIGINAL_ELEMENT } from './fingerprint.js';
import { propertiesOf, isMetadataExtension } from '../metadata-properties.js';
import { cqfExpressionExt, cqfExpressionOf } from '../../cqf-expression.js';
import { isHelp } from '../help-item.js';
import { aliasesOf, isWritableCode } from './codes.js';
import { hasMoreThanWeight } from '../formula/questions.js';
import { codeOf, quotedId } from '../formula/text.js';

const NS = APP_URL.odmNs;
const ODM_NS = 'http://www.cdisc.org/ns/odm/v1.3';
// characters XML 1.0 cannot hold (control characters, U+FFFE/F, a lone surrogate) are dropped; a carriage return survives as a reference
// eslint-disable-next-line no-control-regex
const ILLEGAL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g;
const wellFormed = (s) => s.replace(/[\uD800-\uDBFF][\uDC00-\uDFFF]|[\uD800-\uDFFF]/g, (m) => (m.length === 2 ? m : '')); // keeps a surrogate pair, drops a lone half
const esc = (s) => wellFormed(String(s ?? '')).replace(ILLEGAL, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/\r/g, '&#13;');
// a path through the groups breaks once the file has renamed and flattened them: the question itself is named instead
const anywhere = (fp) => fp.replace(/^\s*item\./, '%resource.item.').replace(/%resource(?:\.item\.where\(linkId\s*=\s*'[^']*'\))*\.item\.where\((linkId\s*=\s*'[^']*')\)/g, '%resource.repeat(item).where($1)');
// what ODM has no element for, as aliases of the protocol; a title or description is there only to tell an edit of it from its translations
// (parts keep a start tag within what xml.js reads)
const detailsOf = (q) => propertiesOf(q, { chunk: 8000, extra: ['version'], extensions: [FHIR.variable] })
  .filter(([name]) => !name.startsWith('fhir.description') || q._description)
  .map(([name, text]) => `        <Alias Context="${esc(name)}" Name="${esc(text).replace(/\n/g, '&#10;').replace(/\t/g, '&#9;')}"/>`);
const inAttribute = (s) => esc(s).replace(/\n/g, '&#10;').replace(/\t/g, '&#9;'); // XML reads them as spaces, and the lines of the file are indented
const inline = (s) => esc(s).replace(/\n/g, '&#10;'); // the lines of a text are not indented with the XML
const oneLine = (s) => String(s ?? '').replace(/\s+/g, ' ').trim(); // a name is one line
const id = (s) => { const t = String(s).replace(/[^A-Za-z0-9_.-]/g, '_'); return /^[A-Za-z_]/.test(t) ? t : `_${t}`; };
const stable = (v) => JSON.stringify(v);
const indent = (xml) => xml.split('\n').map((l) => `  ${l}`).join('\n');
const parse = (text, fallback) => { try { const v = JSON.parse(text); return v && typeof v === 'object' ? v : fallback; } catch { return fallback; } };
const stored = (node, name, fallback = null) => { const e = node?.extension?.find((x) => x.url === NS + name); return e ? parse(e.valueString, fallback) : fallback; };
const fhirExt = (node, url) => (node?.extension || []).filter((e) => e.url === url);
// FHIR type → ODM data type
const DATA_TYPE = { string: 'text', text: 'text', integer: 'integer', decimal: 'float', date: 'date', time: 'time', dateTime: 'datetime', boolean: 'boolean', url: 'URI', quantity: 'float', reference: 'text' };
const FHIR_OF = { text: 'string', string: 'string', integer: 'integer', float: 'decimal', double: 'decimal', date: 'date', time: 'time', datetime: 'dateTime', boolean: 'boolean', uri: 'url' };

const translationsOf = (node, target = '_text') => translationsIn(target === '_text' ? node?._text : node?._valueCoding?._display ?? node?._valueString ?? node?._valueInteger);

// extensions the exporter turns into ODM, or reports with a message of their own
const HANDLED = new Set([FHIR.constraint, FHIR.calculatedExpression, FHIR.enableWhenExpression, FHIR.maxDecimalPlaces, FHIR.minValue, FHIR.maxValue, FHIR.minLength, FHIR.regex, FHIR.minOccurs, FHIR.maxOccurs, FHIR.initialExpression, FHIR.unitOption, FHIR.unit, FHIR.referenceResource, FHIR.openLabel, ...HIDDEN_URLS]); // settingsOf() tells of the last ones
const HANDLED_GROUP = new Set([FHIR.enableWhenExpression, ...HIDDEN_URLS, FHIR.minOccurs, FHIR.maxOccurs]); // a group has no calculation or range check in ODM
const NAMED = new Map([[FHIR.itemControl, 'the item control'], [FHIR.initialExpression, 'the initial value'], [FHIR.minLength, 'the minimum length'], [FHIR.regex, 'the pattern']]);

const cqfOf = (p) => (p?.extension || []).find((e) => e?.url === FHIR.cqfExpression);
/** Read-only while either condition holds; undefined when the two cannot be joined. */
function eitherOf(a, b) {
  if (!cqfOf(a)) return b ?? {};
  if (!cqfOf(b)) return { extension: [cqfOf(a), ...(b?.extension ?? [])] };
  const [x, y] = [a, b].map((p) => cqfExpressionOf(p));
  return x && y ? { extension: [cqfExpressionExt(`(${x}\n) or (${y}\n)`)] } : undefined;
}

/** The settings of an item or group that ODM has no place for, in words. */
function unheld(node, { settings = [], group = false, shape = null }) {
  const out = new Set(settings);
  const handled = group ? HANDLED_GROUP : HANDLED;
  for (const e of node.extension || []) {
    if (!e?.url || e.url.startsWith(NS) || handled.has(e.url)) continue;
    out.add(NAMED.get(e.url) ?? (e.url === FHIR.constraint ? 'the constraint' : `the "${e.url.split('/').pop()}" extension`));
  }
  if (!group) {
    limitsOf(node).lost.forEach((what) => out.add(what));
    for (const [url, what] of [[FHIR.minValue, 'the minimum value'], [FHIR.maxValue, 'the maximum value']]) {
      if (fhirExt(node, url).some((e) => [e.valueInteger, e.valueDecimal, e.valueDate, e.valueDateTime, e.valueTime].every((v) => v === undefined) || Object.keys(e).some((k) => k.startsWith('_value')))) out.add(what);
    }
    if (fhirExt(node, FHIR.unit).length && (!isMeasured(node.type) || (node.type === 'quantity' && fhirExt(node, FHIR.unitOption).length))) out.add('the unit');
    if (fhirExt(node, FHIR.unitOption).length && node.type !== 'quantity') out.add('the units');
    if (fhirExt(node, FHIR.openLabel).length && node.type !== 'open-choice') out.add('the label of the free answer');
    if (fhirExt(node, FHIR.referenceResource).length && node.type !== 'reference') out.add('the kinds of resource');
    const help = node.item?.find(isHelp); // the first one is written as the description
    if (node.item?.some((c) => c !== help)) out.add('the items nested under it');
    if (help?._text?.extension?.some((e) => e.url !== FHIR.translation)) out.add('the formatting of the help text');
    if (help && Object.keys(help).some((k) => !['linkId', 'type', 'text', '_text', 'extension'].includes(k))) out.add('the other settings of the help text');
    if (node.code?.some((c) => !isWritableCode(c))) out.add('the codes without a code system address and a code');
    if (node.code?.some((c) => isWritableCode(c) && Object.entries(c).some(([k, v]) => k !== 'system' && k !== 'code' && v !== ''))) out.add('the display names and other details of the codes');
  }
  const options = node.answerOption || [];
  if (options.some((o) => o.valueCoding?.system && !isWritableCode(o.valueCoding))) out.add('the code system of the answer options');
  if (options.some((o) => (o.valueCoding ? !o.valueCoding.code : o.valueString === undefined && o.valueInteger === undefined))) out.add('the answer options without a code');
  if (node._text?.extension?.some((e) => e.url !== FHIR.translation)) out.add('the text formatting');
  if (node.modifierExtension?.length) out.add('the modifier extensions');
  if (node.answerConstraint && node.answerConstraint !== (node.type === 'open-choice' ? 'optionsOrString' : 'optionsOnly')) out.add('the answer constraint'); // a code list already means only its entries
  if (group && node.initial?.length) out.add('the initial value');
  if (node.answerOption?.some(hasMoreThanWeight)) out.add('the extra settings of the answer options');
  if ([FHIR.minOccurs, FHIR.maxOccurs].some((url) => fhirExt(node, url).some((e) => (shape === 'options' ? !Number.isInteger(e.valueInteger) : !group || !e._valueInteger)))) out.add('the limits on the number of entries');
  for (const [field, what] of [['prefix', 'the prefix'], ['definition', 'the definition'], ['disabledDisplay', 'the disabled display']]) if (node[field]?.length) out.add(what);
  if (group && node.code?.length) out.add('the code');
  return [...out];
}
const nowhere = (what, list) => `For ${what}: no ODM form here for ${list.join(', ')}; not exported.`;

// FHIRPath the re-imported questionnaire can evaluate: no other variables, no paths through groups, and it runs
function runsInFile(fp, engine) {
  const code = codeOf(fp);
  if (/%(?!(resource|context|ucum|sct|loinc)\b)[A-Za-z_`']/.test(code) || /(?<!repeat\(\s*)\bitem\b/.test(code)) return false;
  const empty = { resourceType: 'QuestionnaireResponse' };
  // a score needs the FHIR model, which the engine is not given here; the options keep theirs in the file
  const runs = fp.replace(/\.(weight|ordinal)\(\)/g, '.count()');
  try { engine?.evaluate(empty, runs, { resource: empty, context: empty }); return true; } catch { return false; }
}

export function toOdm(q, opts = {}) {
  // Conditions are told in the types the file has, so a first writing is read back by the importer itself.
  const file = { asked: false, unsaid: new Set(), read: null, formulas: formulaContext(q) };
  const draft = write(q, { ...opts, issues: [], embedOriginal: false }, file);
  if (file.asked) {
    try {
      const asked = new Map(); const partTypes = new Map();
      file.read = typesOf(toFHIR(parseOdm(draft), { asked, partTypes }).item);
      for (const [oid, v] of [...asked, ...partTypes]) file.read.typeAt.set(oid, v);
    } catch { /* a file the reader refuses: conditions stay in XPath */ }
  }
  return write(q, opts, file);
}

function write(q, opts, file) {
  const issues = opts.issues || [];
  const now = opts.now ?? new Date().toISOString();
  const warn = (nodeId, message) => issues.push({ severity: 'warning', nodeId: nodeId || '', message });
  const meta = stored(q, 'study', {});
  const units = Array.isArray(meta.units) ? [...meta.units] : [];
  const all = (items) => (items || []).flatMap((i) => [i, ...all(i.item)]);
  const hasTr = all(q.item).some((i) => translationsOf(i).length || (i.answerOption || []).some((o) => translationsOf(o, 'coding').length));
  const defLang = meta.defaultLanguage ?? q.language ?? (hasTr ? 'en' : '');
  const texts = (text, node, target = '_text') => [...(text ? [{ lang: defLang, text }] : []), ...translationsOf(node, target)];
  const tt = (list, pad) => list.map((t) => `${pad}<TranslatedText${t.lang ? ` xml:lang="${esc(t.lang)}"` : ''}>${inline(t.text)}</TranslatedText>`).join('\n');
  const wrap = (tag, list, pad, attrs = '') => (list.length ? `${pad}<${tag}${attrs}>\n${tt(list, pad + '  ')}\n${pad}</${tag}>` : '');

  const used = { form: new Set(), group: new Set(), item: new Set(), list: new Set(), method: new Set(), cond: new Set() };
  // a stored OID is kept as it was (ODM allows any text); one made here is a valid name; a second use gets a suffix
  const unique = (kind, wanted, stored1 = false) => { const base = stored1 ? String(wanted) : id(wanted); let v = base; for (let n = 2; used[kind].has(v); n++) v = `${base}_${n}`; used[kind].add(v); return v; };
  const attrsOf = (extra) => Object.entries(extra || {}).map(([k, v]) => ` ${esc(k)}="${esc(v)}"`).join('');

  const itemDefs = []; const codeLists = []; const listKeys = new Map();
  const oidOf = new Map(); // linkId → the OID its ItemDef got
  const engine = opts.fhirpath ?? getFhirpath();
  // FHIRPath that means here and in the file the same: only variables the file carries, no paths through groups, the same types
  // without the FHIRPath beside it, what comes back has the values of the variables in their place
  const spelled = (fp, ctx, say) => { const names = Object.keys(variablesRead(fp, ctx.definitions)); if (file.read && names.length) say(names.map((n) => `"${n}"`).join(', ')); };
  const unspoken = [];
  const NOTHING = new Map(file.formulas.inputs.map((v) => [v.name, '{}'])); // an input has no value yet
  const runsThere = (fp, ctx) => { const whole = anywhere(spelledOut(fp, new Map([...NOTHING, ...ctx.definitions]))); return runsInFile(whole, engine) && keepsTypes(whole); };
  // the variables of an item are not in the file: they are written out
  const inFile = (fp, ctx, linkId) => oidsIn(anywhere(spelledOut(fp, ctx.local)), linkId);
  const defs = { method: new Map(), cond: new Map() }; // key → { oid, xml: () => text }
  // a MethodDef or ConditionDef as one definition per distinct content; its text is made at the end (a condition may name an item exported later)
  const defOid = (kind, def, text = () => def.formal) => {
    const key = stable({ oid: def.oid, name: def.name, type: def.type, description: def.description, formal: def.formal ?? null });
    const hit = defs[kind].get(key);
    if (hit) return hit.oid;
    const oid = unique(kind, def.oid, true);
    defs[kind].set(key, { oid, def, text });
    return oid;
  };
  const defXml = (kind, { oid, def, text }) => {
    const tag = kind === 'method' ? 'MethodDef' : 'ConditionDef';
    const description = def.description?.length ? def.description : [{ lang: defLang, text: def.name || oid }];
    const texts = text() || [];
    if (kind === 'cond' && unwritten.has(oid)) return '';
    const formal = texts.map((f) => `      <FormalExpression Context="${esc(f.context || 'XPath')}">${inline(f.text)}</FormalExpression>`);
    const type = kind === 'method' ? ` Type="${esc(def.type || 'Computation')}"` : '';
    return `    <${tag} OID="${esc(oid)}" Name="${esc(oneLine(def.name || oid))}"${type}>\n${wrap('Description', description, '      ')}${formal.length ? `\n${formal.join('\n')}` : ''}\n    </${tag}>`;
  };

  // the XPath holds the values the variables had when it was read
  const isStale = (held, expression, item) => !!expression && stable(held.variables ?? {}) !== stable(variablesRead(expression, file.formulas.of(item).definitions));
  const staleFormula = (linkId, def, why = `A variable read by the formula of "${linkId}" was changed`) => { const other = [...new Set((def?.formal ?? []).map((f) => f.context).filter((c) => c && !/^(xpath|fhirpath)/i.test(c)))]; if (other.length) warn(linkId, `${why}, so what the file said of it in ${other.join(', ')} is not exported.`); };
  // → { oid, computed: it gives what the item starts with }, or null: the calculation an item brought from ODM, while the questionnaire still says what it said
  const methodFor = (item, sameKind, within) => {
    const m = stored(item, 'method', null);
    const starts = computedStart(item, within, inWords(item).spelled);
    const calc = starts ?? fhirExt(item, FHIR.calculatedExpression)[0]?.valueExpression?.expression;
    const fixed = fixedStart(item, within);
    if (m?.start && fixed && sameKind && isSameStart(fixed, m.start)) return { oid: defOid('method', m.def), computed: true };
    const constant = constantOf(item, within);
    if (m?.start) staleFormula(item.linkId, m.def, `The fixed value of "${item.linkId}" or its type was changed`);
    if (constant !== null) {
      if (m?.def && !m.start) { warn(item.linkId, `The imported calculation of "${item.linkId}" was replaced in the builder: the value set there is exported instead.`); staleFormula(item.linkId, m.def, `The calculation of "${item.linkId}" was replaced`); }
      const named = m?.start ? m.def : { name: `${item.linkId} value`, type: 'Computation', description: [{ lang: defLang, text: `The fixed value of "${item.linkId}".` }] };
      return { oid: defOid('method', { ...named, oid: m?.def?.oid ?? id(`M.${item.linkId}`), formal: [{ context: 'XPath', text: constant }] }), computed: true };
    }
    if (m?.start && !calc) return null;
    if (m?.def && !m.start && !sameKind) warn(item.linkId, `The type of "${item.linkId}" was changed, so its imported calculation is not exported.`);
    else if (m?.def && (m.fp ? calc === m.fp : !calc) && !isStale(m, calc, item)) return { oid: defOid('method', m.def), computed: starts !== undefined };
    else if (m?.def && !m.start && calc && calc !== m.fp) warn(item.linkId, `The imported calculation of "${item.linkId}" was replaced in the builder: the calculation made there is exported instead.`);
    if (!calc) return null;
    // a calculation made in the builder: XPath for other programs, and the FHIRPath it was, with the questions named by OID
    file.asked = true;
    const again = !!m?.def && sameKind && calc === m.fp;
    if (again) staleFormula(item.linkId, m.def);
    const named = again ? m.def : { oid: id(`M.${item.linkId}`), name: `${item.linkId} calculation`, type: 'Computation', description: [{ lang: defLang, text: starts === undefined ? `The calculation of "${item.linkId}".` : `The value "${item.linkId}" starts with.` }] };
    const ctx = file.formulas.of(item);
    return { computed: starts !== undefined, oid: defOid('method', { ...named, formal: [{ context: 'FHIRPath', text: calc }] }, () => {
      const xpath = xpathFromFhirPath(calc, engine, { ...ctx, own: item.linkId }, oidOf);
      const said = () => inFile(calc, ctx, item.linkId);
      if (xpath === null) return [{ context: 'FHIRPath', text: said() }];
      const beside = starts !== undefined || runsThere(calc, ctx) || !reads('method', item, xpath);
      if (!beside) spelled(calc, ctx, (names) => unspoken.push([item.linkId, names]));
      return [{ context: xpathLanguage(xpath), text: xpath }, ...(beside ? [{ context: 'FHIRPath', text: tiedTo(xpath, said()) }] : [])];
    }) };
  };
  // the linkId of each question a FHIRPath names, as the OID it was exported with; a question that is not exported is reported
  const oidsIn = (fp, linkId) => renameLinkIds(fp, (name) => { const oid = named(name); if (!oid) unresolved.push([linkId, name]); return oid ?? null; });
  const named = (linkId) => oidOf.get(linkId) ?? groupOids.get(linkId);
  const unresolved = [];
  // The collection condition. Its parts (the imported one while unchanged, a show-when expression, the show-when rules) each
  // have an XPath, a FHIRPath or both; the file gets both when they say all of them, else the language that says more.
  // `hide`: the question is hidden, which the condition says as well
  const conditionFor = (item, what, hide = false) => {
    const c = stored(item, 'condition', null);
    const seen = hide ? hiding : (formal) => formal;
    const others = (whole) => { if (whole) staleFormula(item.linkId, whole, `The condition of "${item.linkId}" or whether it is hidden was changed`); };
    const expression = fhirExt(item, FHIR.enableWhenExpression)[0]?.valueExpression;
    const ewe = expression?.expression;
    const moved = ewe && anywhere(ewe);
    const has = !!item.enableWhen?.length;
    const kept = c?.def && (c.fp ? ewe === c.fp : !ewe) ? c.def : null;
    const stale = kept && isStale(c, ewe, item) ? kept : null;
    const imported = stale ? null : kept;
    if (stale) staleFormula(item.linkId, stale);
    const authored = imported ? null : moved;
    if (!has && !authored) {
      if (hide && c?.whole && !c.def === !imported) return defOid('cond', c.whole);
      others(c?.whole ?? (hide ? imported : null));
      if (imported) return defOid('cond', { ...imported, formal: seen(imported.formal ?? []) });
      if (!hide) return null;
      return defOid('cond', { oid: 'CD.HIDDEN', name: 'Hidden', type: '', description: [{ lang: defLang, text: 'Never collected: hidden in the questionnaire.' }], formal: hiding([]) });
    }
    others(c?.whole ?? (hide ? imported : null));
    file.asked = true;
    const joinable = imported && (xpathOf(imported) || c.fp) ? imported : stale; // a part of the formula, so it gives its name
    const about = `${what[0].toUpperCase()}${what.slice(1)} "${item.linkId}"`;
    const def = { oid: joinable?.oid ?? id(`CD.${item.linkId}`), name: joinable?.name ?? `${item.linkId} not shown`, type: '', description: joinable ? joinable.description : [{ lang: defLang, text: `${about} is not collected unless its show-when condition holds.` }] };
    const left = [];
    const oid = defOid('cond', { ...def, formal: [{ context: 'parts', text: stable([item.linkId, imported && c.def.formal, authored, item.enableWhen, hide]) }] }, () => seen(shownWhen() ?? []));
    const shownWhen = () => {
      const parts = []; // xpath is true while not collected, shown is FHIRPath true while shown
      const only = (rest) => (rest ? 'only the rest is exported' : 'nothing is exported');
      if (imported) parts.push({ imported: true, xpath: xpathOf(imported) && `(${xpathOf(imported).text})`, shown: c.fp, byLinkId: true, lost: (rest) => `The imported collection condition of ${what} "${item.linkId}" is written in ${imported.formal?.[0]?.context || 'another language'} and cannot be joined to the show-when condition made in the builder: ${only(rest)}.` });
      if (authored) {
        // beside other parts, only what the file can run: FHIRPath without the variables it does not carry
        const own = !expression.language || expression.language === 'text/fhirpath';
        const ctx = file.formulas.of(item);
        const runs = own && runsThere(ewe, ctx);
        const xpath = own ? xpathFromFhirPath(ewe, engine, ctx, oidOf, 'condition') : null;
        const comesBack = !!xpath && reads('condition', item, xpath);
        if (comesBack && !runs) spelled(ewe, ctx, (names) => unspoken.push([item.linkId, names]));
        parts.push({ authored: true, xpath, comesBack, shown: runs || (!comesBack && !has) ? spelledOut(ewe, ctx.local) : null, byLinkId: true, lost: (rest) => `For ${what} "${item.linkId}" the show-when expression cannot be joined to the other show-when conditions (it is not FHIRPath, fails to run, reads a variable, a path or an answer type the file does not carry, or they have no FHIRPath): ${only(rest)}.` });
      }
      if (has) {
        const { when, shown } = rules(item);
        parts.push(when === null && !shown
          ? { lost: () => `For ${what} "${item.linkId}" the show-when condition has no ODM form here (a question it reads is not exported, or it makes a comparison the answer of that question cannot have, or compares with a value ODM text cannot say: an incomplete date or time, a choice without a code, text holding both kinds of quotes, or no value at all): it is not exported.` }
          : { rules: true, ...(when === null ? { xpath: null, shown } : rulesOf(item, `not(${when})`, shown)), lost: (rest) => `For ${what} "${item.linkId}" the show-when rules cannot be joined to the other show-when conditions: ${only(rest)}.` });
      }
      const inXPath = parts.filter((x) => x.xpath);
      const inFhirPath = parts.filter((x) => x.shown);
      const whole = (side) => side.length === parts.length;
      const dated = parts.some((x) => x.beside) || parts.some((x) => x.rules) && item.enableWhen.some((w) => Object.keys(DATED).some((k) => w[k] !== undefined));
      const keeps = (side) => side.some((x) => x.imported);
      const tie = inXPath.length === inFhirPath.length;
      const xpath = tie ? (keeps(inXPath) !== keeps(inFhirPath) ? keeps(inXPath) : !dated) : inXPath.length > inFhirPath.length;
      const chosen = xpath || whole(inXPath) ? inXPath : inFhirPath;
      // nothing to join with: an imported condition goes back as it came
      const asItCame = !chosen.length && !!imported;
      left.push(...parts.filter((x) => !chosen.includes(x) && !(asItCame && x.imported)).map((x) => x.lost(chosen.length > 0 || asItCame)));
      if (asItCame) return imported.formal || [];
      if (!chosen.length) { if (!hide) unwritten.add(oid); return []; }
      const inOur = () => {
        const shownOf = (x) => (x.byLinkId ? oidsIn(anywhere(x.shown), item.linkId) : x.shown);
        const closed = (text) => (text.includes('//') ? `${text}\n` : text); // a comment must not swallow what follows
        const shown = inFhirPath.length === 1 ? closed(shownOf(inFhirPath[0])) : inFhirPath.map((x) => (x.byLinkId ? `((${closed(shownOf(x))}) = true)` : `(${shownOf(x)})`)).join(' and ');
        return `((${shown}) ~ true).not()`;
      };
      if (chosen === inXPath) {
        const unread = file.read ? chosen.filter((x) => !x.shown && !x.comesBack) : [];
        const own = unread.filter((x) => !x.imported); // the imported one was not applied before either
        const rest = inFhirPath.length ? 'only the other conditions apply' : `${what} is always shown`;
        if (own.length) left.push(`For ${what} "${item.linkId}" the show-when ${own.map((x) => (x.rules ? 'rules' : 'expression')).join(' and ')} ${own.length > 1 || own[0].rules ? 'are' : 'is'} written, but this builder cannot read ${own.length > 1 || own[0].rules ? 'them' : 'it'} back from the ODM text: without the original questionnaire ${rest}.`);
        const alone = chosen.length === 1 && chosen[0].imported;
        const text = alone ? xpathOf(imported).text : chosen.map((x) => x.xpath).join(' or ');
        // rules read back from the XPath as they were; the rest is kept word for word beside it
        const exact = dated || !!authored || !!imported?.formal.some((f) => f.context === 'FHIRPath');
        return [{ context: xpathLanguage(text), text }, ...((whole(inFhirPath) ? exact : unread.length && inFhirPath.length) ? [{ context: 'FHIRPath', text: tiedTo(text, inOur()) }] : [])];
      }
      return [{ context: 'FHIRPath', text: inOur() }];
    };
    deferredChecks.push(() => left.forEach((message) => warn(item.linkId, message)));
    return oid;
  };
  // every question an expression reads has in the file the type it has here
  const kind = (type) => ({ text: 'string', url: 'string', 'open-choice': 'choice' }[type] ?? type); // the same value of an answer
  const kindRead = (t) => (t?.quantity ? 'quantity' : t?.reference ? 'reference' : kind(t?.type));
  // the file codes every option of a choice, so an answer of its plain options is another value there
  const plain = (i) => ['choice', 'open-choice'].includes(i.type) && (i.answerOption ?? []).some((a) => !a.valueCoding);
  const builderTypes = new Map(all(q.item).map((i) => [i.linkId, plain(i) ? 'plain option' : kind(i.type)]));
  const keepsTypes = (fp) => !file.read || !!linkIdsOf(fp)?.every((name) => kindRead(file.read.typeAt.get(named(name))) === builderTypes.get(name));
  // an XPath of this file as FHIRPath, by the reader's own translation; null when it has none
  const read = (as, item, text) => {
    if (!file.read) return null;
    const { typeAt, chainAt } = file.read;
    const oid = named(item.linkId);
    const ctx = { linkIdOf: (x) => (typeAt.has(x) ? x : undefined), typeOf: (x) => typeAt.get(x), repeatChain: chainAt.get(oid) ?? [], self: oid };
    const def = { formal: [{ context: 'XPath', text }] };
    return (as === 'method' ? methodPath(def, typeAt.get(oid)?.type, ctx) : as === 'check' ? checkPath(def, ctx) : conditionPath(def, ctx)).fp ?? null;
  };
  const reads = (...formula) => !file.read || read(...formula) !== null;
  const rulesOf = (item, text, said) => { const own = read('condition', item, text); const shown = own ?? said; return { shown, beside: own === null && !!said, xpath: shown && ordersTimes(item) ? null : text }; };
  // the show-when rules: `when` as XPath, `shown` as FHIRPath where XPath has no word for one of them or this builder cannot read it back
  const rules = (item) => {
    const all1 = ruleParts(item, { typeOf: (id) => file.formulas.of(item).typeOf(id), itemOf: (id) => byId.get(id), oidOf });
    const join = (list) => list.map((p) => `(${p})`).join(item.enableBehavior === 'any' ? ' or ' : ' and ');
    const when = all1.every((p) => p.xpath !== null) ? join(all1.map((p) => p.xpath)) : null;
    const shown = all1.map((p) => p.shown ?? (p.xpath === null ? null : read('condition', item, `not(${p.xpath})`)));
    return { when, shown: all1.some((p) => p.shown) && shown.every(Boolean) ? join(shown) : null };
  };
  const byId = new Map(all(q.item).map((i) => [i.linkId, i]));
  const deferredChecks = [];
  // a rule as formal expressions, or null when neither language can say it in this file
  const ruleFormal = (item, expression) => {
    if (typeof expression !== 'string' || !expression.trim()) return null;
    file.asked = true;
    const ctx = file.formulas.of(item);
    const xpath = xpathFromFhirPath(expression, engine, ctx, oidOf, 'check');
    const runs = runsThere(expression, ctx); // a rule that finds no answer there would refuse every one
    if (xpath === null) return runs ? [{ context: 'FHIRPath', text: tiedTo(null, inFile(expression, ctx, item.linkId)) }] : null;
    if (!runs && reads('check', item, xpath)) spelled(expression, ctx, (names) => unspoken.push([item.linkId, names]));
    return [{ context: xpathLanguage(xpath), text: xpath }, ...(runs ? [{ context: 'FHIRPath', text: tiedTo(xpath, inFile(expression, ctx, item.linkId)) }] : [])];
  };
  const noteRules = (item, checks) => { opts.written?.set(item.linkId, checks.flatMap((c) => (c.rule ? [c.rule] : []))); return checks; };
  const rangeXml = (c) => `      <RangeCheck${c.comparator ? ` Comparator="${esc(c.comparator)}"` : ''} SoftHard="${esc(c.softHard)}">\n${[
    ...c.values.map((v) => `        <CheckValue>${esc(v)}</CheckValue>`),
    ...(c.values.length ? [] : c.formal ?? []).map((f) => `        <FormalExpression Context="${esc(f.context || 'XPath')}">${inline(f.text)}</FormalExpression>`),
    ...(c.messages.length ? [wrap('ErrorMessage', c.messages, '        ')] : []),
  ].join('\n')}\n      </RangeCheck>`;
  const groupOids = new Map(); // linkId → the OID of its item group
  const formNodes = new Set(); // the ones that are a form
  const unwritten = new Set(); // conditions that turned out to have no formula: neither written nor referred to
  const itemGroups = []; // { oid, xml }

  // `free`: { code, label }: the option that stands for a free answer
  const listFor = (item, dt, free) => {
    const meta1 = stored(item, 'codelist', null);
    const aliasesNow = (o) => [...(isWritableCode({ system: o.system, code: o.code }) ? [{ context: o.system, name: o.code }] : []), ...(Object.hasOwn(meta1?.aliases ?? {}, o.code) ? meta1.aliases[o.code] : [])];
    const opts1 = [...entriesOf(item, (o) => translationsOf(o, 'coding')).map((o) => ({ ...o, aliases: aliasesNow(o) })), ...(free && item.answerOption?.length ? [{ code: free.code, display: free.label[0].text, tr: free.label.slice(1), aliases: [] }] : [])];
    const href = typeof item.answerValueSet === 'string' && /^https?:\/\//i.test(item.answerValueSet) ? item.answerValueSet : null;
    const dictionary = !item.answerOption && meta1?.external && !meta1.external.href?.match(/^https?:/i) ? meta1.external : null;
    if (!opts1.length && (href || dictionary)) { // a value set on a server, or a named dictionary: an external code list
      const key = `${meta1?.oid ?? ''}\u0000${href ?? stable(dictionary)}`;
      if (listKeys.has(key)) return listKeys.get(key);
      const oid = unique('list', meta1?.oid ?? `CL.${item.linkId}`, !!meta1?.oid);
      listKeys.set(key, oid);
      const e = dictionary ?? (meta1?.external && meta1.external.href === href ? meta1.external : { href });
      const attrs = ['dictionary', 'version', 'ref', 'href'].filter((k) => e[k]).map((k) => ` ${k === 'dictionary' ? 'Dictionary' : k === 'version' ? 'Version' : k}="${esc(e[k])}"`).join('');
      codeLists.push(`    <CodeList OID="${esc(oid)}" Name="${esc(oneLine(meta1?.name || item.text || item.linkId))}" DataType="${esc(dt)}"${attrsOf(meta1?.attrs)}>\n      <ExternalCodeList${attrs}/>\n    </CodeList>`);
      return oid;
    }
    if (!opts1.length) { warn(item.linkId, `"${item.linkId}" has no answer option with a code${item.answerValueSet ? ' (its options come from a value set)' : ''}: ODM needs a code list with entries, so it is exported without one.`); return null; }
    const key = `${meta1?.oid ?? ''}\u0000${stable(opts1)}`;
    if (listKeys.has(key)) return listKeys.get(key);
    const oid = unique('list', meta1?.oid ?? `CL.${item.linkId}`, !!meta1?.oid);
    listKeys.set(key, oid);
    // a list is all bare codes (EnumeratedItem) or all decoded (CodeListItem): ODM does not mix them
    const allEnumerated = Array.isArray(meta1?.enumerated) && opts1.every((o) => meta1.enumerated.includes(o.code) && o.display === o.code && !o.tr.length);
    const entries = opts1.map((o) => {
      const enumerated = allEnumerated;
      const rank = o.rank === undefined ? '' : ` Rank="${esc(o.rank)}"`;
      const aliases = o.aliases.map((a) => `\n  ${aliasXml(a.context, a.name)}`).join('');
      if (enumerated) return `      <EnumeratedItem CodedValue="${inAttribute(o.code)}"${rank}${aliases ? `>${aliases}\n      </EnumeratedItem>` : '/>'}`;
      return `      <CodeListItem CodedValue="${inAttribute(o.code)}"${rank}>\n${wrap('Decode', [{ lang: defLang, text: o.display }, ...o.tr], '        ')}${aliases}\n      </CodeListItem>`;
    });
    codeLists.push(`    <CodeList OID="${esc(oid)}" Name="${esc(oneLine(meta1?.name || item.text || item.linkId))}" DataType="${esc(dt)}"${attrsOf(meta1?.attrs)}>\n${entries.join('\n')}\n    </CodeList>`);
    return oid;
  };

  const aliasXml = (context, name) => `      <Alias Context="${esc(context)}" Name="${inAttribute(name)}"/>`;
  const onlyHere = []; // what other programs do not read
  const noted = (item, { aliases }) => { if (aliases.some((a) => !a.computed)) onlyHere.push(`"${item.linkId}"`); };
  const inWords = (item) => { const ctx = file.formulas.of(item); return { spelled: (fp) => spelledOut(fp, ctx.local), inFile: (fp) => inFile(fp, ctx, item.linkId) }; };
  const refXml = ({ chosen, ...r }, i) => { const methodOid = chosen ? chosen()?.oid : r.methodOid; return `        <ItemRef ItemOID="${esc(r.oid)}" OrderNumber="${i + 1}" Mandatory="${r.mandatory ? 'Yes' : 'No'}"${methodOid ? ` MethodOID="${esc(methodOid)}"` : ''}${r.conditionOid ? ` CollectionExceptionConditionOID="${esc(r.conditionOid)}"` : ''}/>`; };
  // an OID for an item this file adds: none an imported question has
  const taken = new Set(all(q.item).map((i) => stored(i, 'item')?.oid).filter(Boolean));
  const added = (wanted, was) => { if (was && !used.item.has(was)) return unique('item', was, true); let v = id(wanted); for (let n = 2; taken.has(v) || used.item.has(v); n++) v = `${id(wanted)}_${n}`; return unique('item', v); };
  // the MeasurementUnit of a unit: the imported one while it says the same
  const unitFor = (coding) => {
    const said = (c) => stable([c.system ?? '', c.code ?? c.display, c.display ?? c.code]);
    const pick1 = (texts) => (texts.find((t) => t.lang === defLang) ?? texts.find((t) => !t.lang) ?? texts[0])?.text ?? '';
    const known1 = units.find((u) => said(unitCoding(u, pick1)) === said(coding));
    if (known1) return known1.oid;
    const symbol = String(coding.display ?? coding.code);
    const base = id(`MU.${coding.code ?? symbol}`);
    let oid = base;
    for (let n = 2; units.some((u) => u.oid === oid); n++) oid = `${base}_${n}`;
    units.push({ oid, name: symbol, symbol: [{ lang: defLang, text: symbol }], aliases: unitAliases(coding, symbol) });
    return oid;
  };
  // `within`: the item is in a hidden group whose condition is not written, as something in it is computed
  // → the references its group makes: none for a note, several where one item cannot hold the answer
  const emitItem = (item, within = false) => {
    const m = stored(item, 'item', null);
    const type = item.type;
    if (type === 'display') { warn(item.linkId, isHelp(item) ? `"${item.linkId}" is a help text of no question (the help of a group, for example): ODM has no place for it, so it is not exported.` : `"${item.linkId}" is a note: ODM has no static text, so it is not exported.`); return []; }
    const oid = unique('item', m?.oid ?? `I.${item.linkId}`, !!m?.oid);
    oidOf.set(item.linkId, oid);
    const choice = isChoice(item);
    const shape = file.formulas.shapeOf(item.linkId);
    const was = m?.dataType && (FHIR_OF[String(m.dataType).toLowerCase()] ?? 'string'); // a type without a counterpart is a text here
    const sameKind = !!was && (was === type || (was === 'string' && type === 'text') || (type === 'quantity' && ['integer', 'decimal'].includes(was)) || (['reference', 'attachment'].includes(type) && was === 'string') || (choice && stored(item, 'codelist'))); // a long text and a short one are both ODM text
    let dataType = sameKind ? m.dataType : choice ? (stored(item, 'codelist')?.dataType ?? 'text') : DATA_TYPE[type];
    if (!dataType) { dataType = 'text'; warn(item.linkId, `The type "${type}" of "${item.linkId}" has no ODM data type and is exported as text.`); }
    // the imported Length, unless the maximum length was changed in the builder
    const length = sameKind && m.length !== undefined && (item.maxLength === undefined || Number(m.length) === item.maxLength) ? m.length : item.maxLength;
    const digits = fhirExt(item, FHIR.maxDecimalPlaces)[0]?.valueInteger ?? (sameKind ? m?.significantDigits : undefined);
    const dropped = [];
    const boxed = shape === 'options';
    const { oid: methodOid, computed } = (boxed ? null : methodFor(item, sameKind, within)) ?? {};
    if (boxed && stored(item, 'method')?.def) warn(item.linkId, `"${item.linkId}" takes several answers now, so its imported calculation is not exported as it was.`);
    const chosen = boxed ? choosing(item, within) : null;
    if (chosen) file.asked = true;
    // a calculation of a question that is never collected might not run: that it is hidden is then only noted
    const filled = !!methodOid || (!!chosen && !file.unsaid.has(item.linkId));
    const hide = (isHidden(item) || within) && (!filled || (!!stored(item, 'condition')?.whole && !!stored(item, 'method')));
    const conditionOid = conditionFor(item, 'the question', hide);
    const settings = settingsOf(item, { computed, chosen: !!chosen, hidden: hide && !within, ...inWords(item) });
    noted(item, settings);
    const oneOnly = !!item.repeats && !shape;
    if (oneOnly) warn(item.linkId, `"${item.linkId}" takes several answers inside a repeating group; ODM groups do not nest, so other programs take one answer.`);
    dropped.push(...unheld(item, { settings: settings.lost, shape }));
    if (dropped.length) warn(item.linkId, nowhere(`"${item.linkId}"`, dropped));

    const stored1 = stored(item, 'rangechecks', []);
    const origChecks = Array.isArray(stored1) ? stored1 : [];
    // the values of a check are of the type the question had; a formula may read others
    const outdated = sameKind ? [] : origChecks.filter((c) => c.values.length || !(c.key || c.limit));
    if (outdated.length) warn(item.linkId, `The type of "${item.linkId}" was changed, so its imported range check(s) are not exported.`);
    for (const c of sameKind ? [] : origChecks) if ((c.key || c.limit) && c.formal) staleFormula(item.linkId, c, `The type of "${item.linkId}" was changed`);
    // a rule may read a question that is exported later
    let written;
    const checks = () => written ??= noteRules(item, writeChecks({ item, oid, kept: sameKind ? origChecks : [], outdated, isStale: (c, fp) => isStale(c, fp, item), formalOf: (fp) => ruleFormal(item, fp), defLang, warn, reported: {
      otherLanguages: (c, why) => staleFormula(item.linkId, c, `A check of "${item.linkId}" ${why}`),
      missing: (fp) => oidsIn(fp, item.linkId),
    } })).map(rangeXml);

    const external = !choice && sameKind && !!stored(item, 'codelist')?.external; // a question whose list is in a dictionary
    const label = fhirExt(item, FHIR.openLabel)[0];
    const free = asksFree(item) ? { code: otherCode(item), label: [{ lang: defLang, text: label?.valueString || OTHER }, ...translationsIn(label?._valueString)] } : null;
    const listOid = choice || external ? listFor(item, stored(item, 'codelist')?.dataType ?? 'text', free) : null;
    const itemUnits = isMeasured(type) ? unitsOf(item) : [];
    const unitOids = [...new Set([...itemUnits.map(unitFor), ...(sameKind && !m?.unitsRead ? m?.units || [] : []).filter((u) => units.some((x) => x.oid === u))])];
    if (type === 'quantity' && !itemUnits.length) issues.push({ severity: 'info', nodeId: item.linkId, message: `"${item.linkId}" is a quantity whose units are not listed${fhirExt(item, FHIR.unitValueSet).length ? ' (they come from a value set)' : ''}: other programs record the number only.` });
    const kindAlias = [...(['quantity', 'reference', 'attachment'].includes(type) ? [[ALIAS.type, type]] : []), ...(oneOnly ? [[ALIAS.repeats, 'true']] : [])];
    const targets = type === 'reference' ? fhirExt(item, FHIR.referenceResource).map((e) => e.valueCode).filter(Boolean) : [];
    if (targets.length) kindAlias.push([ALIAS.targets, targets.join(' ')]);
    const showQuestion = item.text && (m?.hasQuestion || item.text !== (m?.name ?? item.linkId));
    const help = item.item?.find(isHelp);
    const body = (rangeChecks) => [
      help ? wrap('Description', texts(help.text, help), '      ') : '',
      showQuestion ? wrap('Question', texts(item.text, item), '      ') : '',
      ...unitOids.map((u) => `      <MeasurementUnitRef MeasurementUnitOID="${esc(u)}"/>`),
      ...rangeChecks,
      listOid ? `      <CodeListRef CodeListOID="${esc(listOid)}"/>` : '',
      ...aliasesOf(item.code || [], m).map((a) => aliasXml(a.context, a.name)),
      ...(boxed ? optionAliases(boxesOf.get(item.linkId)) : []),
      ...kindAlias.map(([context, name]) => aliasXml(context, name)),
      ...settings.aliases.map((a) => aliasXml(a.context, a.text())),
    ].filter(Boolean);
    const attrs = `OID="${esc(oid)}" Name="${esc(m?.name ?? id(item.linkId))}" DataType="${esc(dataType)}"${length !== undefined && length !== null && length !== '' ? ` Length="${esc(length)}"` : ''}${digits !== undefined && digits !== null ? ` SignificantDigits="${esc(digits)}"` : ''}${attrsOf(m?.attrs)}`;
    itemDefs.push(() => { const parts = body([...(boxed ? limitsNow() : []), ...checks()]); return parts.length ? `    <ItemDef ${attrs}>\n${parts.join('\n')}\n    </ItemDef>` : `    <ItemDef ${attrs}/>`; });
    const own = { oid, mandatory: !!item.required, methodOid, conditionOid };
    const limitsNow = () => limitXml(item);
    const refs = boxed ? boxesFor(item, own, { free, m, checks, help, chosen, said: showQuestion ? texts(item.text, item) : [] }) : [own];
    if (free) refs.push(freeAnswerFor(item, own, free, m, refs));
    return refs;
  };
  const nameOfPart = (m, oid) => (Object.hasOwn(m?.partNames ?? {}, oid) ? m.partNames[oid] : undefined);
  const partXml = (oid, name, dataType, lines) => `    <ItemDef OID="${esc(oid)}" Name="${esc(name)}" DataType="${dataType}">\n${lines.filter(Boolean).join('\n')}\n    </ItemDef>`;
  /** An item per option, answered yes or no; the ItemDef of the question itself says what they are, and is in no group. */
  const boxesOf = new Map(); // linkId → its options, [code, OID] each
  // several aliases for a long list: a start tag has a limit in xml.js
  const optionAliases = (options) => {
    const chunks = [[]];
    let size = 0;
    for (const o of options) { size += stable(o).length; if (size > 8000 && chunks.at(-1).length) { chunks.push([]); size = stable(o).length; } chunks.at(-1).push(o); }
    return chunks.map((some) => aliasXml(ALIAS.options, stable(some)));
  };
  const limitXml = (item) => {
    const names = boxesOf.get(item.linkId).map(([, oid]) => refText(oid));
    const counts = [[FHIR.minOccurs, '>='], [FHIR.maxOccurs, '<=']].flatMap(([url, op]) => fhirExt(item, url).filter((e) => Number.isInteger(e.valueInteger)).slice(0, 1).map((e) => countCheck(names, op, e.valueInteger)));
    return names.includes(null) ? [] : [...(item.required ? [anyCheck(names)] : []), ...counts].map(([text, message]) => rangeXml({ softHard: 'Hard', values: [], formal: [{ context: 'XPath', text }], messages: [{ lang: defLang, text: message }] }));
  };
  /** Is this option chosen by the calculation or the starting values of the question? → { oid, mark } or null, made when every question has its OID. */
  const chosenAs = (item, box, chosen) => {
    let made;
    return () => {
      if (made !== undefined) return made;
      const xpath = chosen.codes ? `${chosen.codes.has(box.code)}()` : optionTest(item, box.code, chosen.expression);
      if (xpath === null) { onlyHere.push(`"${item.linkId}"`); file.unsaid.add(item.linkId); return made = null; }
      const def = { oid: `M.${box.oid}`, name: `${box.oid} calculation`, type: 'Computation', description: [{ lang: defLang, text: `Is "${box.display}" one of the answers of "${oidOf.get(item.linkId)}"?` }], formal: [{ context: xpathLanguage(xpath), text: xpath }] };
      return made = { mark: markOfMethod(def), oid: defOid('method', def) };
    };
  };
  const optionTest = (item, code, expression) => {
    if (expression === null) return null;
    const ctx = { ...file.formulas.of(item), own: item.linkId };
    const literal = `'${quotedId(code)}'`;
    return xpathFromFhirPath(`${literal} in (${expression})`, engine, ctx, oidOf) ?? xpathFromFhirPath(`(${expression}) = ${literal}`, engine, ctx, oidOf);
  };
  const boxesFor = (item, own, { free, m, checks, help, chosen, said }) => {
    const options = [...entriesOf(item, (o) => translationsOf(o, 'coding')), ...(free ? [{ code: free.code, display: free.label[0].text, tr: free.label.slice(1) }] : [])];
    const boxes = options.map((o) => { const oid = added(`${own.oid}.${o.code}`, Object.hasOwn(m?.options ?? {}, o.code) ? m.options[o.code] : undefined); oidOf.set(boxName(item.linkId, o.code), oid); return { ...o, oid }; });
    boxesOf.set(item.linkId, boxes.map((b) => [b.code, b.oid]));
    if (chosen) for (const b of boxes) if (!free || b.code !== free.code) b.chosen = chosenAs(item, b, chosen);
    boxes.forEach((b, i) => itemDefs.push(() => {
      const labels = [{ lang: defLang, text: b.display }, ...b.tr];
      const question = [...new Set([...said, ...labels].map((t) => t.lang))].map((lang) => {
        const [asked, option] = [said, labels].map((list) => (list.find((t) => t.lang === lang && t.text.trim()) ?? list[0])?.text);
        return { lang, text: asked ? boxLabel(asked, option) : option };
      });
      const description = i === 0 && help ? texts(help.text, help) : [];
      const calc = b.chosen?.()?.mark;
      return partXml(b.oid, nameOfPart(m, b.oid) ?? `${m?.name ?? id(item.linkId)}_${id(b.code)}`, 'boolean', [wrap('Description', description, '      '), wrap('Question', question, '      '), ...(i === 0 ? [...limitXml(item), ...checks()] : []), aliasXml(ALIAS.option, stable({ question: own.oid, code: b.code, was: markOfTexts(question), ...(description.length ? { help: markOfTexts(description) } : {}), ...(calc ? { calc } : {}) }))]);
    }));
    return boxes.map((b) => ({ oid: b.oid, mandatory: false, chosen: b.chosen, conditionOid: own.conditionOid }));
  };
  /** The text item for the free answer, asked for once "Other" is chosen. */
  const freeAnswerFor = (item, own, free, m, refs) => {
    const listed = entriesOf(item, () => []).length > 0; // options of a value set have no "Other"
    const box = oidOf.get(boxName(item.linkId, free.code));
    const oid = added(`${own.oid}.${box ? 'otherText' : 'other'}`, m?.other);
    oidOf.set(otherName(item.linkId), oid);
    itemDefs.push(() => partXml(oid, nameOfPart(m, oid) ?? `${m?.name ?? id(item.linkId)}_${box ? 'otherText' : 'other'}`, 'text', [wrap('Question', free.label, '      '), aliasXml(ALIAS.other, stable({ question: own.oid, ...(listed ? { code: free.code } : {}), was: markOfTexts(free.label) }))]));
    const subject = refText(box ?? refs[0].oid);
    if (!listed || !subject) return { oid, mandatory: false, conditionOid: own.conditionOid };
    const conditionOid = defOid('cond', { oid: id(`CD.${oid}`), name: `${m?.name ?? item.linkId} without a free answer`, type: '', description: [{ lang: defLang, text: `The free answer of "${m?.name ?? item.linkId}" is asked for once "${free.label[0].text}" is chosen.` }], formal: [{ context: 'XPath', text: notChosen(subject, box ? "'true'" : quoted(free.code)) }] });
    return { oid, mandatory: !!item.required, conditionOid };
  };

  // a group and, after it, the groups nested in it (ODM item groups do not nest);
  // those take over what the outer one says of all its questions: hidden, read-only
  const emitGroup = (node, fallbackName, out, outer = {}) => {
    const all1 = { hidden: isHidden(node) || !!outer.hidden, readOnly: !!node.readOnly || !!outer.readOnly, _readOnly: eitherOf(outer._readOnly, node._readOnly) };
    if (!all1._readOnly) { all1._readOnly = node._readOnly; warn(node.linkId, `The read-only condition of the group around "${node.linkId}" cannot be joined to its own (one of them is not FHIRPath), so it does not apply to it any more.`); }
    const g = { ...node, readOnly: all1.readOnly, _readOnly: all1._readOnly, extension: [...(node.extension || []), ...(all1.hidden && !isHidden(node) ? [{ url: FHIR.hidden, valueBoolean: true }] : [])] };
    const m = stored(g, 'itemgroup', null);
    const computes = (c) => { const m1 = stored(c, 'method'); return !!(m1?.def && !m1.fp && (!m1.start || fixedStart(c, true))) || constantOf(c, true) !== null || computedStart(c, true, inWords(c).spelled) !== undefined || fhirExt(c, FHIR.calculatedExpression).length > 0; };
    const hide = all1.hidden && (!!stored(g, 'condition')?.whole || !(g.item || []).some((c) => c.type !== 'group' && computes(c)));
    const conditionOid = conditionFor(g, 'the group', hide);
    const settings = settingsOf(g, { group: true, hidden: hide, ...inWords(node) });
    noted(g, settings);
    const missing = unheld(g, { settings: settings.lost, group: true });
    if (missing.length) warn(g.linkId, nowhere(`the group "${g.linkId}"`, missing));
    if ([FHIR.minOccurs, FHIR.maxOccurs].some((url) => fhirExt(g, url).some((e) => e._valueInteger))) warn(g.linkId, `The calculated number of entries of "${g.linkId}" has no ODM form and is not exported.`);
    const oid = unique('group', m?.oid ?? `IG.${g.linkId}`, !!m?.oid);
    groupOids.set(g.linkId, oid);
    const own = []; const nested = [];
    for (const c of g.item || []) (c.type === 'group' ? nested : own).push(c);
    const within = all1.hidden && !hide;
    // a question asked again and again is a repeating group; one with nothing beside it makes its own group that
    const isEntries = (c) => file.formulas.shapeOf(c.linkId) === 'entries';
    const alone = !g.repeats && own.length > 0 && own.every((c) => isEntries(c) || c.type === 'display') ? own.find(isEntries) : null;
    const refs = []; const repeated = [];
    let after; // the question before it, in the file
    for (const c of own) {
      const made = emitItem(c, within);
      if (isEntries(c) && c !== alone) repeated.push({ item: c, refs: made, after });
      else refs.push(...made);
      if (made.length) after = oidOf.get(c.linkId);
    }
    const description = (m ? m.hasDescription : g.text && g.text !== fallbackName) ? wrap('Description', texts(g.text, g), '      ') : '';
    // refMandatory: kept for an empty group, and by imports made before `required` was set
    out.push({ oid, conditionOid, mandatory: !!(g.required || m?.refMandatory), xml: () => `    <ItemGroupDef OID="${esc(oid)}" Name="${esc(m?.name ?? fallbackName ?? id(g.linkId))}" Repeating="${g.repeats || alone ? 'Yes' : 'No'}"${attrsOf(m?.attrs)}>\n${[description, ...refs.map(refXml), ...(alone ? [aliasXml(ALIAS.repeats, '{}')] : []), ...settings.aliases.map((a) => aliasXml(a.context, a.text()))].filter((x) => x !== '').join('\n')}\n    </ItemGroupDef>` });
    for (const { item: c, refs: [first, ...more], after: before } of repeated) {
      const was1 = stored(c, 'item');
      const entryOid = was1?.entries && !used.group.has(was1.entries) ? unique('group', was1.entries, true) : unique('group', `IG.${c.linkId}`);
      const said = { in: oid, ...(before === undefined ? {} : { after: before }), ...(first.mandatory ? { required: true } : {}) };
      // it is asked while its group is, then while its own condition holds
      const inner = [first, ...more].map((r) => (conditionOid || r.conditionOid !== first.conditionOid ? r : { ...r, conditionOid: undefined }));
      out.push({ oid: entryOid, conditionOid: conditionOid ?? first.conditionOid, mandatory: first.mandatory, xml: () => `    <ItemGroupDef OID="${esc(entryOid)}" Name="${esc(was1?.entriesName ?? was1?.name ?? id(c.linkId))}" Repeating="Yes">\n${[...inner.map(refXml), aliasXml(ALIAS.repeats, stable(said))].join('\n')}\n    </ItemGroupDef>` });
    }
    const gated = g.enableWhen?.length || fhirExt(g, FHIR.enableWhenExpression).length ? ` (the condition of "${g.linkId}" does not apply to it any more)` : '';
    for (const n of nested) { warn(n.linkId, `The group "${n.linkId}" is nested in "${g.linkId}"; ODM item groups do not nest, so it is exported as a group of its own${gated}.`); emitGroup(n, undefined, out, all1); }
    return out;
  };

  // forms: the form of the import, or one per top-level group that was a form, or all in one
  const formMeta = stored(q, 'form', null);
  const formGroups = (q.item || []).filter((i) => stored(i, 'formdef'));
  const forms = [];
  // a variable the form reads and does not define is asked for before the questions that read it
  const was = stored(q, 'variables', {});
  const typeAsWas = (type, before) => (before && (type === 'string' || (type === 'decimal' && before === 'integer')) ? before : type);
  const inputs = file.formulas.inputs.map(({ name, kind: type }) => ({ linkId: name, text: was[name]?.text || name, ...(was[name]?._text ? { _text: was[name]._text } : {}), type: typeAsWas(type, was[name]?.type), extension: [{ url: `${NS}item`, valueString: stable({ oid: was[name]?.oid ?? `V.${name}`, name, hasQuestion: true, aliases: [{ context: VARIABLE_ALIAS, name }] }) }] }));
  const pushed = [];
  const buildForm = (meta1, items, node) => {
    // hidden and read-only are said of each group of the form
    const outer = node ? { hidden: isHidden(node), readOnly: node.readOnly, _readOnly: node._readOnly } : {};
    const lost = node ? unheld(node, { group: true, settings: settingsOf(node, { group: true }).lost }) : [];
    if (node?.enableWhen?.length || fhirExt(node, FHIR.enableWhenExpression).length) lost.push('the show-when condition');
    if (node?.required) lost.push('the required flag'); // a FormRef's Mandatory comes from the study events
    if (lost.length) warn(node.linkId, nowhere(`the form "${node.linkId}"`, lost));
    const oid = unique('form', meta1?.oid ?? 'F.1', !!meta1?.oid);
    if (node) { groupOids.set(node.linkId, oid); formNodes.add(node.linkId); }
    const first = pushed.length;
    // questions outside a group go into one of their own where they stand, so the order stays
    const runs = [];
    for (const i of items) {
      if (i.type === 'group') runs.push(i);
      else if (runs.at(-1)?.loose) runs.at(-1).loose.push(i);
      else runs.push({ loose: [i] });
    }
    if (!forms.length && inputs.length) emitGroup({ linkId: 'Variables', text: 'Variables', type: 'group', item: inputs }, undefined, pushed);
    let n = 0;
    for (const run of runs) {
      if (!run.loose) emitGroup(run, undefined, pushed, outer);
      else if (run.loose.every((i) => i.type === 'display')) run.loose.forEach((i) => emitItem(i)); // notes alone make no group; each is reported
      else emitGroup({ linkId: `${oid}.main${++n > 1 ? n : ''}`, text: 'Questions', type: 'group', required: run.loose.some((i) => i.required), item: run.loose }, 'Questions', pushed, outer);
    }
    if (pushed.length === first) emitGroup({ linkId: `${oid}.main`, text: 'Questions', type: 'group', item: [] }, 'Questions', pushed); // a form needs a group
    const refs = pushed.slice(first);
    const description = !meta1?.hasDescription ? '' : wrap('Description', Array.isArray(meta1.description) ? meta1.description : texts(node?.text ?? '', node), '        ');
    forms.push({ oid, name: meta1?.name ?? q.title ?? 'Form', repeating: !!meta1?.repeating, refs, description, attrs: meta1?.attrs });
  };
  if (formMeta) buildForm(formMeta, q.item || [], null);
  else if (formGroups.length) {
    for (const f of formGroups) buildForm(stored(f, 'formdef'), f.item || [], f);
    const rest = (q.item || []).filter((i) => !formGroups.includes(i));
    if (rest.length) buildForm({ oid: 'F.other', name: 'Other' }, rest, null);
  } else buildForm({ oid: 'F.1', name: q.title || 'Form' }, q.item || [], null);
  itemGroups.push(...pushed);

  const studyOid = meta.study?.oid || `S.${id(q.id || q.title || 'study')}`;
  const edited = (now, was) => (now ?? '') !== (was ?? ''); // a title or description changed (or cleared) in the builder wins over the imported one
  const studyName = (meta.study && !edited(q.title, meta.title) ? meta.study.name : q.title) || q.title || 'Questionnaire';
  const studyDescription = (meta.study && !edited(q.description, meta.description) ? meta.study.description : q.description) || studyName;
  const stored1 = (Array.isArray(meta.events) ? meta.events : []).map((e) => ({ ...e, formRefs: [...(e.formRefs || [])] }));
  const referenced = new Set(stored1.flatMap((e) => e.formRefs.map((r) => r.oid)));
  if (stored1.length) for (const f of forms) if (!referenced.has(f.oid)) stored1[0].formRefs.push({ oid: f.oid, mandatory: 'No' }); // a form added in the builder is offered by the first event
  const events = (stored1.length ? stored1 : [{ oid: 'SE.1', name: 'Visit', repeating: 'No', type: 'Common', formRefs: forms.map((f) => ({ oid: f.oid, mandatory: 'Yes' })) }])
    .map((e) => ({ ...e, formRefs: (e.formRefs || []).filter((r) => forms.some((f) => f.oid === r.oid)) }))
    .filter((e) => e.formRefs.length);
  for (const e of stored1) {
    const gone = (e.formRefs || []).filter((r) => !forms.some((f) => f.oid === r.oid)).map((r) => `"${r.oid}"`);
    if (gone.length) warn(e.oid, `The study event "${e.oid}" refers to the form(s) ${gone.join(', ')}, which are not in the questionnaire any more${events.some((x) => x.oid === e.oid) ? '' : ': the event is not exported'}.`);
  }
  const eventsOut = events.length ? events : [{ oid: 'SE.1', name: 'Visit', repeating: 'No', type: 'Common', formRefs: forms.map((f) => ({ oid: f.oid, mandatory: 'Yes' })) }];

  const itemXml = itemDefs.map((make) => make());
  const groupXml = itemGroups.map((g) => g.xml());
  // the declarations the written-back vendor attributes need
  const body = [...forms.map((f) => attrsOf(f.attrs)), ...groupXml, ...itemXml, ...codeLists].join('');
  const declarations = Object.entries(meta.namespaces || {}).filter(([p]) => /^[A-Za-z_][\w.-]*$/.test(p) && body.includes(` ${p}:`)).map(([p, uri]) => ` xmlns:${p}="${esc(uri)}"`).join('');

  // the formulas of the variables name the questions as the file does
  const variableText = (e) => (e.url === FHIR.variable && file.formulas.definitions.has(e.valueExpression?.name) ? { ...e, valueExpression: { ...e.valueExpression, expression: oidsIn(anywhere(e.valueExpression.expression), '') } } : e);
  const withVariables = { ...q, extension: (q.extension || []).map(variableText) };
  const mdvOid = meta.mdv?.oid || 'MDV.1';
  const mdvName = meta.mdv?.name || studyName;
  const lines = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    `<ODM xmlns="${ODM_NS}"${declarations} ODMVersion="1.3.2" FileType="Snapshot" FileOID="${esc(meta.fileOid || `ODM.${id(studyOid)}`)}" CreationDateTime="${esc(now)}" Originator="FHIR Questionnaire Builder">`,
    `  <Study OID="${esc(studyOid)}">`,
    '    <GlobalVariables>',
    `      <StudyName>${esc(studyName)}</StudyName>`,
    `      <StudyDescription>${esc(studyDescription)}</StudyDescription>`,
    `      <ProtocolName>${esc(meta.study?.protocolName || studyName)}</ProtocolName>`,
    '    </GlobalVariables>',
    ...(units.length ? ['    <BasicDefinitions>', ...units.map((u) => `      <MeasurementUnit OID="${esc(u.oid)}" Name="${esc(u.name || u.oid)}">\n${wrap('Symbol', u.symbol || [], '        ') || `        <Symbol><TranslatedText>${esc(u.name || u.oid)}</TranslatedText></Symbol>`}${(u.aliases ?? []).map((a) => `\n  ${aliasXml(a.context, a.name)}`).join('')}\n      </MeasurementUnit>`), '    </BasicDefinitions>'] : ['    <BasicDefinitions/>']),
    `    <MetaDataVersion OID="${esc(mdvOid)}" Name="${esc(mdvName)}"${meta.mdv?.description ? ` Description="${esc(meta.mdv.description)}"` : ''}>`,
    '      <Protocol>',
    ...eventsOut.map((e, i) => `        <StudyEventRef StudyEventOID="${esc(e.oid)}" OrderNumber="${i + 1}" Mandatory="Yes"/>`),
    ...detailsOf(withVariables),
    '      </Protocol>',
    ...eventsOut.flatMap((e) => [
      `      <StudyEventDef OID="${esc(e.oid)}" Name="${esc(e.name)}" Repeating="${esc(e.repeating)}" Type="${esc(e.type)}">`,
      ...e.formRefs.map((r, i) => `        <FormRef FormOID="${esc(r.oid)}" OrderNumber="${i + 1}" Mandatory="${esc(r.mandatory || 'Yes')}"/>`),
      '      </StudyEventDef>',
    ]),
    ...forms.flatMap((f) => [
      `      <FormDef OID="${esc(f.oid)}" Name="${esc(f.name)}" Repeating="${f.repeating ? 'Yes' : 'No'}"${attrsOf(f.attrs)}>`,
      ...(f.description ? [f.description] : []),
      ...f.refs.map((g, i) => `        <ItemGroupRef ItemGroupOID="${esc(g.oid)}" OrderNumber="${i + 1}" Mandatory="${g.mandatory ? 'Yes' : 'No'}"${g.conditionOid ? ` CollectionExceptionConditionOID="${esc(g.conditionOid)}"` : ''}/>`),
      '      </FormDef>',
    ]),
    ...[...groupXml, ...itemXml, ...codeLists, ...[...defs.cond.values()].map((d) => defXml('cond', d)), ...[...defs.method.values()].map((d) => defXml('method', d))].filter(Boolean).map(indent),
    '    </MetaDataVersion>',
    '  </Study>',
    '</ODM>',
    '',
  ];
  deferredChecks.forEach((check) => check());
  for (const [linkId, names] of unspoken) warn(linkId, `The formula of "${linkId}" reads a question that has another type in ODM, so it is written in XPath only, with the variable ${names} written out: loaded here, it does not read the variable any more.`);
  for (const [from, name] of new Map(unresolved.map((u) => [stable(u), u])).values()) warn(from, `A FHIRPath formula of ${from ? `"${from}"` : 'a variable'} reads the question "${name}", which is not exported (a note, or not in the questionnaire): that reference is written as it is and finds no answer.`);
  const extras = [...new Set((q.extension || []).map((e) => e?.url).filter((u) => u && !u.startsWith(NS) && !u.endsWith('builder-target-version') && !isMetadataExtension(u) && u !== FHIR.variable))];
  if (extras.length) warn('', `Questionnaire extension(s) ${extras.map((u) => `"${u.split('/').pop()}"`).join(', ')} have no ODM form and are not exported.`);
  const metadata = ['contained', 'modifierExtension'].filter((f) => q[f]?.length);
  if (q.text?.div && q.text.status !== 'generated') metadata.push('narrative');
  if (metadata.length) warn('', `Questionnaire ${metadata.join(', ')} ${metadata.length > 1 ? 'have' : 'has'} no ODM form and ${metadata.length > 1 ? 'are' : 'is'} not exported.`);
  const xml = [...unwritten].reduce((text, oid) => text.split(` CollectionExceptionConditionOID="${esc(oid)}"`).join(''), lines.join('\n'));
  if (onlyHere.length) issues.push({ severity: 'info', nodeId: '', message: `ODM has no place for some settings (a starting value that can be changed, read-only without a value, a hidden calculation and the like): for ${[...new Set(onlyHere)].join(', ')} they are written as aliases, which this builder reads back and other programs do not.` });
  for (const [linkId, oid] of groupOids) opts.names?.set(linkId, { kind: formNodes.has(linkId) ? 'formdef' : 'itemgroup', oid });
  for (const [linkId, oid] of oidOf) opts.names?.set(linkId, { kind: 'item', oid });
  if (!opts.embedOriginal) return xml;
  // a vendor extension comes last in its MetaDataVersion
  const vendor = `      <fqb:${ORIGINAL_ELEMENT} xmlns:fqb="${esc(NS)}" fingerprint="${fingerprintOf(parseXml(xml))}" created="${esc(now)}">${esc(storable(q))}</fqb:${ORIGINAL_ELEMENT}>\n`;
  const end = xml.lastIndexOf('    </MetaDataVersion>');
  return xml.slice(0, end) + vendor + xml.slice(end);
}
