// Do the sample forms behave in ODK as in the builder? `gen <dir>` exports them with random answers and what the
// builder makes of them, `diff <dir>` compares that with what Harness.java read from JavaRosa. Run by run.sh.
import { readFileSync, writeFileSync, readdirSync, mkdirSync } from 'node:fs';
import { loadFhirpath } from '../../tests/helpers/fhirpath-node.js';
import { toSheets, fromFHIR } from '../../js/fhir/converters/xlsform/from-fhir.js';
import { buildQR } from '../../js/fhir/qr-builder.js';
import { buildVarEnv } from '../../js/fhir/calc.js';
import { evaluateNode } from '../../js/eval.js';
import { evalConstraints, decimalPlaces, temporalLimitError } from '../../js/fhir/form-checks.js';
import { regexMatches } from '../../js/fhir/safe-regex.js';
import { fhirModel } from '../../js/core/fhirpath.js';
import { FHIR } from '../../js/fhir/urls/fhir.js';
import { dayNumber } from '../../js/fhir/expr-builder/gallery/date-math.js';

const [, , mode, dir] = process.argv;
const fp = loadFhirpath();
const CASES = 100;

// differences that come from the form itself, not from the conversion
const KNOWN = new Map([
  ['xlsform-health-intake bmi calc', 'the workbook it came from divides by a height of 0'],
]);

const ext = (item, url) => item.extension?.find((e) => e.url === url);
const expressionOf = (item, url) => ext(item, url)?.valueExpression;
const isFhirPath = (e) => e?.expression && (!e.language || e.language === 'text/fhirpath');
/** The expression that keeps computing the value: a calculation, or the initial one of a read-only question. */
const computed = (item) => [expressionOf(item, FHIR.calculatedExpression), item.readOnly ? expressionOf(item, FHIR.initialExpression) : null].find(isFhirPath);
const INPUT_TYPES = ['integer', 'decimal', 'string', 'text', 'boolean', 'choice', 'date', 'dateTime', 'time'];
const LIMITS = [FHIR.constraint, FHIR.minValue, FHIR.maxValue, FHIR.minLength, FHIR.regex, FHIR.maxDecimalPlaces];

let seed = 7;
const random = (n) => { seed = (seed * 48271) % 2147483647; return seed % n; };
const pick = (list) => list[random(list.length)];

/** The form as exported: items with their place in ODK, the questions a case answers and what is compared. */
function prepare(q) {
  const sheets = toSheets(q, { fhirpath: fp });
  const [head, ...body] = sheets.survey;
  const cell = (row, column) => row[head.indexOf(column)] ?? '';
  // a renamed question keeps its linkId in `fhir_linkid`
  const linkIdOf = (r) => (cell(r, 'fhir_linkid') ? JSON.parse(cell(r, 'fhir_linkid')).id : cell(r, 'name'));
  const rows = new Map(body.filter((r) => !/^end /.test(r[0])).map((r) => [linkIdOf(r), r]));
  const items = [];
  const walk = (list, parents) => (list || []).forEach((item) => {
    items.push({ item, parents, inRepeat: parents.some((p) => p.repeats) });
    walk(item.item, [...parents, item]);
  });
  walk(q.item, []);
  const nameOf = (linkId) => cell(rows.get(linkId) ?? [], 'name');
  // the place in the sheet: a question nested under a question follows it, so the item tree is not the path
  const paths = new Map(), open = [];
  for (const r of body) {
    if (/^end /.test(r[0])) { open.pop(); continue; }
    paths.set(cell(r, 'name'), [...open, cell(r, 'name')].join('/'));
    if (/^begin /.test(r[0])) open.push(cell(r, 'name'));
  }
  const pathOf = (entry) => paths.get(nameOf(entry.item.linkId));
  const external = body.filter((r) => cell(r, 'fhir_variable') === 'external').map((r) => ({
    name: cell(r, 'name'),
    type: cell(r, 'fhir_type') === 'boolean' ? 'boolean' : /^select_one/.test(cell(r, 'type')) ? 'choice' : cell(r, 'type') === 'text' ? 'string' : cell(r, 'type'),
    default: cell(r, 'default'),
  }));
  const inputs = items.filter(({ item, inRepeat }) => !inRepeat && !item.readOnly && !computed(item) && !ext(item, FHIR.hidden) &&
    INPUT_TYPES.includes(item.type) && (item.type !== 'choice' || (!item.repeats && item.answerOption?.some((o) => o.valueCoding?.code))) && rows.has(item.linkId));
  const targets = [];
  for (const entry of items) {
    const { item, parents, inRepeat } = entry;
    const row = rows.get(item.linkId);
    if (!row || inRepeat) continue;
    const add = (kind) => targets.push({ ...entry, kind, path: pathOf(entry) });
    if ([...parents, item].some((i) => i.enableWhen || expressionOf(i, FHIR.enableWhenExpression)) && cell(row, 'relevant')) add('show');
    if (computed(item) && cell(row, 'calculation')) add('calc');
    const limited = item.maxLength || item.extension?.some((e) => LIMITS.includes(e.url));
    if (cell(row, 'constraint') && limited && inputs.includes(entry)) add('valid');
    const starts = !computed(item) && (item.initial?.length || isFhirPath(expressionOf(item, FHIR.initialExpression)));
    if (starts && cell(row, 'default')) add('start');
  }
  return { q, items, inputs, external, targets, pathOf };
}

// ── answers ──
const literal = (type, v) => (v === '' ? null : type === 'boolean' ? String(v === true || v === 'yes') : type === 'string' || type === 'choice' ? `'${String(v).replace(/[\\']/g, '\\$&')}'` : type === 'date' || type === 'dateTime' ? `@${v}` : type === 'time' ? `@T${v}` : String(v));
const POOL = { gender: ['male', 'female', 'other'], proc: ['43644', 'x'], comorb: ['', 'diabetes, hypertension'], age: [10, 17, 18, 45, 65, 66], bmi: [16, 30, 35, 40] };

/** A local date and time as an answer holds it. */
const withZone = (text) => { const min = -new Date(text).getTimezoneOffset(); const two = (n) => String(Math.trunc(n)).padStart(2, '0'); return !min ? `${text}Z` : `${text}${min < 0 ? '-' : '+'}${two(Math.abs(min) / 60)}:${two(Math.abs(min) % 60)}`; };

function makeCases(form, length = CASES) {
  const numbers = new Set([0, 1, 2]);
  const texts = JSON.stringify(form.q).match(/\d+(\.\d+)?/g) || [];
  for (const n of texts.map(Number).filter((n) => n < 100000)) for (const v of [n - 1, n, n + 1]) if (v >= 0) numbers.add(Math.round(v * 100) / 100);
  const list = [...numbers];
  const dates = ['2000-01-01', '2020-06-15', '2999-01-01'];
  const moments = ['2020-01-31T22:30:00', '2020-03-07T22:30:00', '2024-02-29T00:00:00', '2020-06-15T10:00:00', '2999-01-01T12:00:00'].map(withZone);
  const times = ['00:00:00', '09:59:00', '10:00:00', '10:05:00', '23:45:00'];
  return Array.from({ length }, () => {
    const answers = {}, cells = [], variables = {};
    for (const { item } of form.inputs) {
      let v = '';
      if (random(6)) {
        if (item.type === 'integer') v = Math.round(pick(list));
        else if (item.type === 'decimal') v = pick(list) + pick([0, 0, 0.5, 0.25]);
        else if (item.type === 'string' || item.type === 'text') v = pick(['x', 'yes', 'abcdefgh', '+7 123 4567', 'a@b.co', 'x'.repeat(1 + random(12))]);
        else if (item.type === 'boolean') v = pick([true, false]);
        else if (item.type === 'date') v = pick(dates);
        else if (item.type === 'dateTime') v = pick(moments);
        else if (item.type === 'time') v = pick(times);
        else v = pick(item.answerOption.map((o) => o.valueCoding?.code).filter(Boolean));
      }
      if (v !== '') answers[item.linkId] = [item.type === 'choice' ? { ...item.answerOption.find((o) => o.valueCoding?.code === v).valueCoding } : v];
      cells.push(v === true ? 'yes' : v === false ? 'no' : String(v));
    }
    for (const e of form.external) {
      const v = e.type === 'boolean' ? pick([true, false]) : POOL[e.name] ? pick(POOL[e.name]) : e.type === 'decimal' ? pick(list) : e.type === 'date' ? pick(dates) : pick(['', 'x', e.default]);
      variables[e.name] = literal(e.type, v);
      cells.push(v === true ? 'yes' : v === false ? 'no' : String(v));
    }
    return { answers, cells, variables };
  });
}

// ── the builder ──
function builderState(form, answers, variables = {}) {
  const declared = (form.q.extension || []).filter((e) => e.url === FHIR.variable).map((e) => e.valueExpression);
  for (const item of form.items) for (const e of item.item.extension || []) if (e.url === FHIR.variable) declared.push(e.valueExpression);
  const list = declared.map((v) => (v.name in variables ? { ...v, expression: variables[v.name] ?? '{}' } : v));
  for (const [name, expression] of Object.entries(variables)) if (!list.some((v) => v.name === name)) list.unshift({ name, language: 'text/fhirpath', expression: expression ?? '{}' });
  const values = structuredClone(answers);
  for (const { item } of form.items) if (ext(item, FHIR.hidden) && !computed(item) && item.initial?.length && !(item.linkId in values)) values[item.linkId] = item.initial.map((v) => Object.values(v)[0]);
  const calculated = form.items.filter(({ item, inRepeat }) => !inRepeat && computed(item));
  let qr, env, enabled = values;
  for (let pass = 0; pass < 8; pass++) {
    qr = buildQR(form.q, enabled, undefined, { itemText: true });
    env = buildVarEnv(list, qr, fp, form.q);
    for (const { item } of calculated) {
      let result; // the logarithm of 0 or less is no answer
      try { [result] = fp.evaluate(qr, computed(item).expression, { resource: qr, ...env }, fhirModel()); } catch { result = undefined; }
      if (result === undefined || (typeof result === 'number' && !Number.isFinite(result))) delete values[item.linkId]; else values[item.linkId] = [result];
    }
    // as the builder does: a question that is switched off has no answer
    const state = { values: enabled, qr, env };
    enabled = Object.fromEntries(Object.entries(values).filter(([id]) => { const entry = form.items.find((e) => e.item.linkId === id); return !entry || entry.inRepeat || visible(state, [...entry.parents, entry.item]); }));
  }
  return { values: enabled, qr, env };
}

const nodeOf = (item) => ({ id: item.linkId, type: 'item', children: [], enableWhen: item.enableWhen, enableBehavior: item.enableBehavior, enableWhenExpression: expressionOf(item, FHIR.enableWhenExpression)?.expression });

function visible({ values, qr, env }, chain) {
  return chain.every((item) => {
    const results = [];
    evaluateNode(nodeOf(item), { fp, qr, envVars: env, answerStore: { getAll: (id) => values[id] ?? [] } }, results, false, []);
    return results[0].visible;
  });
}

const rawLimit = (e) => (e ? Object.fromEntries(Object.entries(e).filter(([k]) => k !== 'url')) : undefined);
/** Whether the builder takes the answer: its blocking rules and limits. */
function accepted({ qr, env }, item, value) {
  const rules = (item.extension || []).filter((e) => e.url === FHIR.constraint).map((c) => Object.fromEntries(c.extension.map((x) => [x.url, x.valueString ?? x.valueCode ?? x.valueId])));
  if (!evalConstraints({ constraint: rules }, fp, qr, env)) return false;
  const limit = (url) => { const e = ext(item, url); return e && (e.valueInteger ?? e.valueDecimal ?? e.valueDate ?? e.valueDateTime ?? e.valueTime ?? e.valueString); };
  const number = item.type === 'integer' || item.type === 'decimal';
  const min = limit(FHIR.minValue), max = limit(FHIR.maxValue);
  if (item.type === 'dateTime' || item.type === 'time') return !temporalLimitError({ itemType: item.type, _minValueRaw: rawLimit(ext(item, FHIR.minValue)), _maxValueRaw: rawLimit(ext(item, FHIR.maxValue)) }, value);
  if (min !== undefined && (number ? Number(value) < Number(min) : String(value) < String(min))) return false;
  if (max !== undefined && (number ? Number(value) > Number(max) : String(value) > String(max))) return false;
  const places = limit(FHIR.maxDecimalPlaces);
  if (number && places !== undefined && decimalPlaces(value) > places) return false;
  if (!number && typeof value === 'string') {
    if (limit(FHIR.minLength) && value.length < limit(FHIR.minLength)) return false;
    if (item.maxLength && value.length > item.maxLength) return false;
    if (limit(FHIR.regex) && !regexMatches(limit(FHIR.regex), value)) return false;
  }
  return true;
}

const shownAs = (v) => (v === undefined ? '' : v === true ? 'yes' : v === false ? 'no' : typeof v === 'object' ? String(v.value ?? v.code ?? v.asStr ?? v) : String(v));

function expected(form, state, target) {
  const value = state.values[target.item.linkId]?.[0];
  if (target.kind === 'show') return visible(state, [...target.parents, target.item]) ? '1' : '0';
  if (!visible(state, [...target.parents, target.item])) return '-';
  if (target.kind === 'valid') return value === undefined ? '-' : accepted(state, target.item, typeof value === 'object' ? value.code : value) ? 'ok' : 'refused';
  return shownAs(value);
}

/** What a question holds when the form opens. */
function started(form, target) {
  const { item } = target;
  if (item.initial?.length) return shownAs(Object.values(item.initial[0])[0]);
  const constants = Object.fromEntries(form.external.map((e) => [e.name, literal(e.type, e.default)]));
  const { qr, env } = builderState(form, {}, constants);
  try { return shownAs(fp.evaluate(qr, expressionOf(item, FHIR.initialExpression).expression, { resource: qr, ...env }, fhirModel())[0]); } catch { return ''; }
}

// ODK and the builder read the clock at different moments of the run
const usesNow = ({ item }) => [FHIR.calculatedExpression, FHIR.initialExpression].some((url) => /\bnow\(\)/.test(expressionOf(item, url)?.expression ?? ''));
const HOUR = 3600000;
const same = (builder, odk, now = false) => builder === odk || (now && Math.abs(Date.parse(builder) - Date.parse(odk)) < HOUR) || (/^\d{4}-\d{2}-\d{2}T/.test(builder) && builder.startsWith(odk) && odk !== '') || (builder !== '' && odk !== '' && Math.abs(Number(builder) - Number(odk)) < 1e-6);

// functions the samples do not use; fewer cases, since the days between two dates are slow to evaluate
function functionsForm() {
  const A = (id) => `%resource.repeat(item).where(linkId='${id}').answer.value`;
  const days = `${dayNumber(A('d'))} - ${dayNumber(A('e'))}`;
  const calc = [['decimal', `${A('n')}.abs() + 1`], ['decimal', `(${A('n')} - 3).sqrt()`], ['decimal', `(${A('n')} - 3).ln()`], ['decimal', `(${A('n')} - 3).log(10)`], ['integer', `(${A('n')} / 3 - 2).floor()`], ['integer', `(${A('n')} / 3 - 2).ceiling()`],
    ['integer', `(${A('n')} / 3 - 2).truncate()`], ['decimal', `(${A('n')} / 100).exp()`], ['integer', `${A('i')} div 7`], ['integer', `(${days}) div 7`], ['integer', `${dayNumber('today()')} - ${dayNumber(A('d'))}`],
    ['string', `${A('s')} + ${A('s')}.substring(2)`]];
  const show = [`${A('s')}.substring(2, 1) != 'b'`, `(${A('n')} - 3).sqrt() < 2`, `iif(iif(${A('b')}, ${A('n')} > 5, ${A('i')} > 1), true, false)`, `iif(${A('b')}, ${A('n')} > 5, ${A('i')} > 1).not()`];
  const item = (linkId, type, url, expression) => ({ linkId, text: linkId, type, ...(url ? { extension: [{ url, valueExpression: { language: 'text/fhirpath', expression } }] } : {}), ...(url === FHIR.calculatedExpression ? { readOnly: true } : {}) });
  return { resourceType: 'Questionnaire', status: 'draft', title: 'functions', item: [...Object.entries({ n: 'decimal', i: 'integer', s: 'string', d: 'date', e: 'date', b: 'boolean' }).map(([id, type]) => item(id, type)),
    ...calc.map(([type, e], i) => item(`calc${i}`, type, FHIR.calculatedExpression, e)), ...show.map((e, i) => item(`show${i}`, 'string', FHIR.enableWhenExpression, e))] };
}

// times, date-times, patterns and yes/no answers in formulas, which the samples hardly use
function clocksForm() {
  const A = (id, value) => `%resource.repeat(item).where(linkId='${id}').answer.first().${value}`;
  const [dt, ot, tm, d, b, s, l] = [A('dt', 'valueDateTime'), A('ot', 'valueDateTime'), A('tm', 'valueTime'), A('d', 'valueDate'), A('b', 'valueBoolean'), A('s', 'valueString'), A('l', 'valueString')];
  const calc = [['dateTime', `${dt} + 2 hours`], ['dateTime', `${dt} - 90 minutes`], ['dateTime', `${dt} + 45 seconds`], ['dateTime', `${dt} + 3 days`], ['dateTime', `${dt} - 2 weeks`], ['dateTime', `${dt} + 1 month`], ['dateTime', `${dt} - 1 year`],
    ['dateTime', `${dt} + 1 hour + 30 minutes`], ['dateTime', `${dt} + 1 day + 1 hour`], ['time', `${tm} + 30 minutes`], ['time', `${tm} - 11 hours`], ['time', `${tm} + 1 hour + 45 seconds`],
    ['string', `'At ' & ${dt}.toString()`], ['string', `${dt}.toString()`], ['string', `${dt}.toString().substring(0, 10)`], ['string', `'At ' & ${tm}.toString()`], ['string', `${dt}.toString().substring(11, 5)`], ['string', `(${tm} + 1 hour).toString()`], ['string', `'Is ' & ${b}.toString()`], ['string', `'Is ' + ${b}.toString()`], ['string', `iif(${b}.toString() = 'false', 'no', 'other')`],
    ['string', `iif(${tm} > @T10:00:00, 'late', 'early')`], ['boolean', `${dt} > @2020-03-01T00:00:00Z`], ['boolean', `${s}.matches('b')`]];
  const show = [`${dt} > @2020-03-01T00:00:00Z`, `${dt} <= ${ot}`, `${dt} = ${ot}`, `${dt} != ${ot}`, `(${dt} < ${ot}).not()`, `${dt} > now()`, `${dt} + 1 day > ${ot}`, `${dt} > now() - 2 hours`, `${dt} > @2020-06-15`, `(${dt} >= @2020-06-15).not()`, `${dt} < ${d}`,
    `${tm} > @T10:00:00`, `${tm} = @T10:05:00`, `${tm} != @T10:05:00`, `(${tm} <= @T10:00:00).not()`, `${tm} + 30 minutes > @T10:00:00`, `iif(${b}, ${tm}, @T11:00:00) > @T10:30:00`,
    `${s}.matches('b')`, `${s}.matches('^[a-h]+$')`, `${s}.matches('^x|h$')`, `${s}.matches('b').not()`, `${l}.matches('[0-9]{3}')`, `${b}.toString() = 'false'`, `${dt} != @2020-06-15`, `(${dt} = @2020-06-15).not()`, `${dt} = @2020-06-15`];
  const item = (linkId, type, extension = [], more = {}) => ({ linkId, text: linkId, type, ...(extension.length ? { extension } : {}), ...more });
  const expression = (url, text) => [{ url, valueExpression: { language: 'text/fhirpath', expression: text } }];
  const rules = [['dt', '>', { answerDateTime: '2020-03-01T00:00:00Z' }], ['dt', '!=', { answerDateTime: withZone('2020-06-15T10:00:00') }], ['dt', '=', { answerDateTime: withZone('2020-06-15T10:00:00') }], ['dt', '>', { answerDateTime: '2020-06-15' }], ['tm', '>=', { answerTime: '10:00:00' }], ['tm', '=', { answerTime: '10:05:00' }], ['tm', '!=', { answerTime: '10:05:00' }]];
  return { resourceType: 'Questionnaire', status: 'draft', title: 'clocks', item: [
    ...Object.entries({ dt: 'dateTime', ot: 'dateTime', tm: 'time', d: 'date', b: 'boolean', s: 'string', l: 'text' }).map(([id, type]) => item(id, type)),
    item('from', 'dateTime', [{ url: FHIR.minValue, valueDateTime: withZone('2020-03-07T22:30:00') }, { url: FHIR.maxValue, valueDateTime: withZone('2024-02-29T00:00:00') }]),
    item('daily', 'dateTime', [{ url: FHIR.minValue, valueDateTime: '2020-03-07' }, { url: FHIR.maxValue, valueDateTime: '2020-06-15' }]),
    item('open', 'time', [{ url: FHIR.minValue, valueTime: '10:00:00' }, { url: FHIR.maxValue, valueTime: '10:05:00' }]), item('split', 'time', [{ url: FHIR.minValue, valueTime: '09:59:00.500' }]), item('lines', 'text', [{ url: FHIR.regex, valueString: '^.{1,10}$' }]),
    ...['b', '^[a-z]+$', '^a|h$', '[0-9]{3} [0-9]', '^.{2,3}$'].map((p, i) => item(`p${i}`, 'string', [{ url: FHIR.regex, valueString: p }])),
    ...calc.map(([type, e], i) => item(`calc${i}`, type, expression(FHIR.calculatedExpression, e), { readOnly: true })), ...show.map((e, i) => item(`show${i}`, 'string', expression(FHIR.enableWhenExpression, e))),
    ...rules.map(([question, operator, value], i) => item(`rule${i}`, 'string', [], { enableWhen: [{ question, operator, ...value }] }))] };
}

function forms() {
  const samples = new URL('../../sampledata/', import.meta.url);
  seed = 7;
  return readdirSync(samples).filter((f) => f.endsWith('.json')).map((file) => ({ name: file.replace(/(\.fhir)?\.json$/, ''), q: JSON.parse(readFileSync(new URL(file, samples), 'utf8')) }))
    .filter(({ q }) => q.resourceType === 'Questionnaire')
    .concat({ name: 'functions', q: functionsForm() }, { name: 'clocks', q: clocksForm() })
    .map(({ name, q }) => ({ name, ...prepare(q) }))
    .filter((form) => form.targets.length)
    .map((form) => ({ ...form, cases: makeCases(form, form.name === 'functions' ? 25 : CASES) }));
}

mkdirSync(`${dir}/behaviour`, { recursive: true });
if (mode === 'gen') {
  for (const form of forms()) {
    const base = `${dir}/behaviour/${form.name}`;
    writeFileSync(`${base}.xlsx`, fromFHIR(form.q, { fhirpath: fp }));
    const columns = [...form.inputs.map((i) => `${form.pathOf(i)}|${i.item.type}`), ...form.external.map((e) => `${e.name}|${e.type}`)];
    writeFileSync(`${base}.tsv`, [columns.join('\t'), form.targets.map((t) => `${t.path}|${t.kind}`).join('\t'), ...form.cases.map((c) => c.cells.join('\t'))].join('\n') + '\n');
  }
} else if (mode === 'diff') {
  let bad = 0;
  const count = {};
  for (const form of forms()) {
    const lines = readFileSync(`${dir}/behaviour/${form.name}.jr`, 'utf8').split('\n').filter(Boolean).map((l) => l.split('\t'));
    if (lines.length !== form.cases.length + 1) throw new Error(`${form.name}: ${lines.length - 1} of ${form.cases.length} cases came back`);
    const [start, ...odk] = lines;
    const states = form.cases.map((c) => builderState(form, c.answers, c.variables));
    form.targets.forEach((target, t) => {
      let checked = 0, wrong = null;
      const compare = (mine, theirs, answers) => {
        const [relevant, value, valid] = theirs.split('|');
        if (mine === '-') return;
        const got = target.kind === 'show' ? relevant : target.kind === 'valid' ? (valid === '1' ? 'ok' : 'refused') : value;
        checked++;
        if (!same(mine, got, usesNow(target))) wrong ??= { builder: mine, odk: got, answers };
      };
      if (target.kind === 'start') compare(started(form, target), start[t], 'on opening');
      else odk.forEach((line, k) => compare(expected(form, states[k], target), line[t], form.cases[k].cells.join(' ; ')));
      const id = `${form.name} ${target.item.linkId} ${target.kind}`;
      count[target.kind] ??= [0, 0, 0];
      count[target.kind][1]++;
      if (!checked) { count[target.kind][2]++; console.log(`never reached: ${id}`); return; }
      if (!wrong) count[target.kind][0]++;
      else if (KNOWN.has(id)) console.log(`known: ${id}: ${KNOWN.get(id)}`);
      else { bad++; console.log(`${id}: ${JSON.stringify(wrong)}`); }
    });
  }
  console.log('same as the builder [same, compared, never reached]', JSON.stringify(count));
  console.log(`differences: ${bad}`);
  if (bad) process.exit(1);
}
