// Does ODK show a question of an exported XLSForm when the builder does? `gen <dir>` writes the forms and the
// builder's answers, `entries <dir>` completes the converted repeat form, `diff <dir>` compares them with what Harness.java read from JavaRosa. Run by run.sh.
import { readFileSync, writeFileSync, readdirSync, mkdirSync } from 'node:fs';
import { loadFhirpath } from '../../tests/helpers/fhirpath-node.js';
import { fromFHIR } from '../../js/fhir/converters/xlsform/from-fhir.js';
import { buildQR } from '../../js/fhir/qr-builder.js';
import { entryQR } from '../../js/fhir/calc.js';
import { evaluateNode } from '../../js/eval.js';
import { FHIR } from '../../js/fhir/urls/fhir.js';

const [, , mode, dir] = process.argv;
const fp = loadFhirpath();
const A = (id) => `%resource.repeat(item).where(linkId='${id}').answer`;
const number = (id) => `${A(id)}.first().select(valueDecimal | valueInteger)`;
const coding = (code) => ({ answerCoding: { code } });
const options = ['a', 'b'].map((code) => ({ valueCoding: { code } }));
const question = (linkId, type, extra = {}) => ({ linkId, type, text: linkId, ...(type === 'choice' ? { answerOption: options } : {}), ...extra });

function conditions(n, s, dt, b, c, m) {
  const code = `${A(c)}.first().valueCoding.code`;
  const text = `${A(s)}.first().valueString`;
  return [
    `${number(n)} > 5`, `5 >= ${number(n)}`, `${number(n)} = 5`, `${number(n)} != 5`, `(${number(n)} < 5).not()`, `(${number(n)} = 5).not()`,
    `iif(${number(n)} < 5, false, true)`, `iif(${number(n)} = 5, false, true)`,
    `${text} = 'x'`, `${text} != 'x'`, `((${text}).combine('').first()) != 'x'`, `((${text}).combine('').first()) = ''`,
    `${A(dt)}.first().valueDate.toDate() >= @2020-01-01`, `${A(dt)}.value < today()`, `(${A(dt)}.value = @2020-01-01).not()`,
    `${A(b)}.value`, `${A(b)}.value.not()`, `${A(b)}.first().valueBoolean != true`,
    `${code} = 'a'`, `'a' in ${A(c)}.valueCoding.code`, `('a' in ${A(c)}.valueCoding.code).not()`,
    `'a' in ${A(m)}.valueCoding.code`, `('a' in ${A(m)}.valueCoding.code).not()`,
    `${A(n)}.exists()`, `${A(m)}.empty()`, `${A(s)}.value.exists().not()`, `${A(dt)}.exists()`,
    `${number(n)} > 5 and ${text} = 'x'`, `(${number(n)} > 5 or ${text} = 'x').not()`, `(${number(n)} > 5 and ${text} = 'x').not()`,
    `(${number(n)} < 5 or ${text} != 'x') and ${A(b)}.value`, `iif(${number(n)} > 5 and ${text} = 'x', false, true)`,
    `((((${code}).combine('').first() = 'a')) ~ true).not()`,
  ];
}
function rules(n, s, dt, b, c, m) {
  return [
    [n, '=', { answerInteger: 5 }], [n, '!=', { answerInteger: 5 }], [n, '>', { answerInteger: 5 }], [n, '<=', { answerInteger: 5 }],
    [s, '=', { answerString: 'x' }], [s, '!=', { answerString: 'x' }], [dt, '>=', { answerDate: '2020-01-01' }], [dt, '!=', { answerDate: '2020-01-01' }],
    [b, '=', { answerBoolean: true }], [b, '!=', { answerBoolean: true }], [c, '=', coding('a')], [c, '!=', coding('a')],
    [m, '=', coding('a')], [m, '!=', coding('a')], [n, 'exists', { answerBoolean: true }], [n, 'exists', { answerBoolean: false }],
  ].map(([q, operator, value]) => ({ question: q, operator, ...value }));
}
const targets = (prefix, expressions, list) => [
  ...expressions.map((e, i) => question(`${prefix}e${i}`, 'string', { extension: [{ url: FHIR.enableWhenExpression, valueExpression: { language: 'text/fhirpath', expression: e } }] })),
  ...list.map((r, i) => question(`${prefix}r${i}`, 'string', { enableWhen: [r] })),
];

const VALUES = { n: [null, 3, 5, 7], s: [null, 'x', 'y'], dt: [null, '2019-05-05', '2020-01-01', '2999-01-01'], b: [null, true, false], c: [null, 'a', 'b'], m: [null, ['a'], ['a', 'b'], ['b']] };
const TYPES = { n: 'integer', s: 'string', dt: 'date', b: 'boolean', c: 'choice', m: 'choice' };
const sources = (prefix = '') => Object.entries(TYPES).map(([id, type]) => question(prefix + id, type, id === 'm' ? { repeats: true } : {}));
const combos = (values) => Object.entries(values).reduce((all, [id, vs]) => all.flatMap((x) => vs.map((v) => ({ ...x, [id]: v }))), [{}]);
const cell = (v) => (v === null || v === undefined ? '' : v === true ? 'yes' : v === false ? 'no' : [v].flat().join(' '));

// every combination of answers, outside any repeat
function flat() {
  const ids = Object.keys(VALUES);
  const [e, r] = [conditions(...ids), rules(...ids)];
  // a rule and an expression on one question: both have to hold
  const both = r.map((rule, i) => question(`b${i}`, 'string', { enableWhen: [rule], extension: [{ url: FHIR.enableWhenExpression, valueExpression: { language: 'text/fhirpath', expression: e[(i * 2 + 1) % e.length] } }] }));
  const q = { resourceType: 'Questionnaire', status: 'draft', title: 'flat', item: [...sources(), ...targets('', e, r), ...both] };
  const cases = combos(VALUES).map((x) => ({ answers: Object.fromEntries(Object.entries(x).filter(([, v]) => v !== null).map(([k, v]) => [k, [v].flat()])), cells: ids.map((k) => cell(x[k])) }));
  return { q, columns: ids.map((k) => `${k}:${TYPES[k]}`), paths: q.item.slice(ids.length).map((t) => t.linkId), cases };
}

// two entries of a repeating group: every answer against an empty one and a different one
function repeating() {
  const inner = Object.keys(VALUES).map((k) => `r${k}`);
  const entry = [...sources('r'), ...targets('t', conditions(...inner), rules(...inner))];
  const q = { resourceType: 'Questionnaire', status: 'draft', title: 'repeating', item: [question('g', 'group', { repeats: true, item: entry })] };
  const keys = Object.keys(VALUES);
  const answered = (k, i) => VALUES[k][1 + (i % (VALUES[k].length - 1))];
  const entries = [Object.fromEntries(keys.map((k) => [k, null])), ...[0, 1, 2].map((i) => Object.fromEntries(keys.map((k) => [k, answered(k, i)])))];
  for (const k of keys) for (const v of VALUES[k].slice(1)) entries.push({ ...entries[1], [k]: v }, { ...entries[0], [k]: v });
  const row = (x) => Object.fromEntries(keys.filter((k) => x[k] !== null).map((k) => [`r${k}`, [x[k]].flat()]));
  const cases = entries.flatMap((a) => entries.map((b) => ({ answers: { g: [row(a), row(b)] }, cells: [a, b].flatMap((x) => keys.map((k) => cell(x[k]))) })));
  const columns = [0, 1].flatMap((i) => keys.map((k) => `g[${i}]/r${k}:${TYPES[k]}`));
  return { q, columns, paths: [0, 1].flatMap((i) => entry.slice(keys.length).map((t) => `g[${i}]/${t.linkId}`)), cases };
}

// answers one row cannot hold: a quantity beside its unit, a question asked twice, a reference and an address
function answers() {
  const units = ['kg', 'g'].map((code) => ({ url: FHIR.unitOption, valueCoding: { system: 'http://unitsofmeasure.org', code, display: code } }));
  const list = [
    ['w', '=', { answerQuantity: { value: 5, code: 'kg' } }], ['w', '!=', { answerQuantity: { value: 5, code: 'kg' } }], ['w', '>', { answerQuantity: { value: 5 } }], ['w', 'exists', { answerBoolean: false }],
    ['t', '=', { answerString: 'x' }], ['t', '!=', { answerString: 'x' }], ['t', 'exists', { answerBoolean: true }],
    ['tw', '=', { answerQuantity: { value: 5, code: 'kg' } }], ['tw', '!=', { answerQuantity: { value: 5, code: 'kg' } }], ['tw', '<=', { answerQuantity: { value: 5 } }],
    ['ref', '=', { answerReference: { reference: 'Patient/1' } }], ['ref', '!=', { answerReference: { reference: 'Patient/1' } }], ['u', '=', { answerString: 'http://x' }], ['u', '!=', { answerString: 'http://x' }],
  ].map(([q, operator, value]) => ({ question: q, operator, ...value }));
  const expressions = [
    `${A('w')}.first().valueQuantity.value * 2 > 10`, `${A('w')}.first().valueQuantity.code = 'kg'`, `${A('t')}.exists()`, `${A('t')}.empty()`,
    `${A('ref')}.first().valueReference.reference = 'Patient/1'`, `${A('u')}.first().valueUri != 'http://x'`,
  ];
  const q = { resourceType: 'Questionnaire', status: 'draft', title: 'answers', item: [
    question('w', 'quantity', { extension: units }), question('t', 'string', { repeats: true }), question('tw', 'quantity', { repeats: true, extension: units }), question('ref', 'reference'), question('u', 'url'),
    ...targets('', expressions, list),
  ] };
  const quantities = [null, [5, 'kg'], [5, 'g'], [7, 'kg']];
  const values = { w: [...quantities, [null, 'kg']], // a unit alone is no answer
    t0: [null, 'x', 'y'], t1: [null, 'x'], tw0: quantities, tw1: [null, [5, 'kg'], [3, 'g']], ref: [null, 'Patient/1', 'Patient/2'], u: [null, 'http://x', 'y'] };
  const quantity = (v) => ({ value: v[0], unit: v[1], code: v[1] });
  const some = (list) => list.filter((v) => v !== null);
  const cases = combos(values).map((x) => {
    const given = { w: some([x.w]).filter((v) => v[0] !== null).map(quantity), t: some([x.t0, x.t1]), tw: some([x.tw0, x.tw1]).map(quantity), ref: some([x.ref]).map((reference) => ({ reference })), u: some([x.u]) };
    return {
      answers: Object.fromEntries(Object.entries(given).filter(([, v]) => v.length)),
      cells: Object.values(x).flatMap((v, i) => (values[Object.keys(values)[i]].some(Array.isArray) ? [cell(v?.[0]), cell(v?.[1])] : [cell(v)])),
    };
  });
  const twice = (id, type) => [0, 1].flatMap((i) => (type === 'quantity' ? [`${id}_entries[${i}]/${id}:decimal`, `${id}_entries[${i}]/${id}_unit:choice`] : [`${id}_entries[${i}]/${id}:${type}`]));
  return { q, columns: ['w:decimal', 'w_unit:choice', ...twice('t', 'string'), ...twice('tw', 'quantity'), 'ref:string', 'u:string'], paths: q.item.slice(5).map((t) => t.linkId), cases };
}

// what is counted over the entries of a repeating group, read from outside it
function counts() {
  const G = `%resource.item.where(linkId='g')`;
  const E = (id) => `%resource.descendants().where(linkId='${id}').answer`; // unlike repeat(item) it counts equal entries one by one
  const list = [
    `${G}.count() > 1`, `${G}.count() = 3`, `${G}.exists()`, `${G}.empty()`, `${G}.where(item.where(linkId='a').answer.valueInteger > 5).count() = 1`, `${G}.where(item.where(linkId='a').answer.exists()).count() = 2`,
    `${G}.where(item.where(linkId='a').answer.valueInteger > ${number('n')}).exists()`, `${G}.where(item.where(linkId='s').answer.valueString != 'x').count() > 0`, `${G}.where(item.where(linkId='a').answer.valueInteger > 5 and item.where(linkId='s').answer.valueString = 'x').empty()`,
    `${G}.where((item.where(linkId='a').answer.valueInteger > 5).not()).count() = 1`, `${G}.where(item.where(linkId='tm').answer.valueTime > @T10:00:00).count() = 1`,
    `${E('a')}.count() = 1`, `${E('a')}.exists()`, `${E('a')}.empty()`, `${E('a')}.where(value > 5).exists()`, `${E('a')}.where(valueInteger = 5).count() = 1`, `${E('s')}.where(valueString != 'x').exists()`,
    `${A('c')}.where(valueCoding.code = 'a').exists()`, `${A('c')}.where(valueCoding.code != 'a').exists()`, `${A('c')}.where(valueCoding.code = 'a').empty()`, `${A('m')}.where(valueCoding.code = 'a').exists()`, `${A('m')}.where(valueCoding.code != 'a').exists()`, `${A('n')}.where(value > 5).empty()`, `${E('a')}.valueInteger.sum() = 10`, `${E('a')}.valueInteger.sum() < 12`,
    `${G}.where(item.where(linkId='several').answer.where(valueCoding.code = 'a').exists()).count() = 1`, `${G}.where('b' in item.where(linkId='several').answer.valueCoding.code).empty()`,
  ];
  const row = [question('a', 'integer'), question('s', 'string'), question('tm', 'time'), question('several', 'choice', { repeats: true })];
  const q = { resourceType: 'Questionnaire', status: 'draft', title: 'counts', item: [question('g', 'group', { repeats: true, item: row }), question('n', 'integer'), question('c', 'choice'), question('m', 'choice', { repeats: true }), ...targets('', list, [])] };
  const values = { a0: [null, 5, 7], s0: [null, 'x', 'y'], t0: ['09:00:00', '10:30:00'], several: [null, ['a'], ['b', 'a']], a1: [null, 5], s1: [null, 'x'], t1: [null, '10:30:00'], n: VALUES.n, c: VALUES.c };
  const several = { a: ['a', 'b'], b: ['b'] }; // goes with `c`: the two never meet in one formula
  const kept = (o) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== null).map(([k, v]) => [k, [v].flat()]));
  const cases = combos(values).map((x) => ({ ...x, m: several[x.c] ?? null })).map((x) => ({ answers: { g: [kept({ a: x.a0, s: x.s0, tm: x.t0, several: x.several }), kept({ a: x.a1, s: x.s1, tm: x.t1 })], ...kept({ n: x.n, c: x.c, m: x.m }) }, cells: Object.values(x).map(cell) }));
  const columns = [...[0, 1].flatMap((i) => row.slice(0, i ? 3 : 4).map((r) => `g[${i}]/${r.linkId}:${r.type}`)), 'n:integer', 'c:choice', 'm:choice'];
  return { q, columns, paths: q.item.slice(4).map((t) => t.linkId), cases };
}

const nodeOf = (item) => ({
  id: item.linkId, type: 'item', children: [], enableWhen: item.enableWhen,
  enableWhenExpression: item.extension?.find((e) => e.url === FHIR.enableWhenExpression)?.valueExpression?.expression,
});

/** What the builder shows: one bit per target, in the order of `paths`. */
function shown({ q, paths }, answers) {
  const items = new Map();
  const walk = (list) => (list || []).forEach((i) => { items.set(i.linkId, i); walk(i.item); });
  walk(q.item);
  const answerStore = { getAll: (id, path) => (path || []).reduce((m, s) => m?.[s.id]?.[s.idx], answers)?.[id] ?? [] };
  const ctx = { fp, qr: buildQR(q, answers), qrFor: (path) => entryQR(q, answers, undefined, path), answerStore };
  return paths.map((p) => {
    const at = /^(\w+)\[(\d)\]\/(\w+)$/.exec(p);
    const results = [];
    evaluateNode(nodeOf(items.get(at ? at[3] : p)), ctx, results, false, at ? [{ id: at[1], idx: Number(at[2]) }] : []);
    return results[0].visible ? '1' : '0';
  }).join('');
}

// what the exporter has to mend before ODK opens a form: names, missing text, a formula it cannot write
const unknown = { url: FHIR.calculatedExpression, valueExpression: { language: 'text/fhirpath', expression: '%unknown.value' } };
const edge = { resourceType: 'Questionnaire', status: 'draft', title: 'edge', item: [
  question("patient's 1", 'choice'), question('A 1', 'string'), question('a_1', 'string'), question('next', 'string', { enableWhen: [{ question: 'A 1', operator: '=', answerString: 'x' }] }),
  { linkId: 'bare', type: 'string' },
  question('computed', 'integer', { readOnly: true, extension: [unknown, { url: FHIR.hidden, valueBoolean: true }] }),
  question('kept', 'integer', { readOnly: true, initial: [{ valueInteger: 7 }], extension: [unknown, { url: FHIR.hidden, valueBoolean: true }] }),
  question('quoted', 'string', { readOnly: true, initial: [{ valueString: `it's "x"` }], extension: [unknown, { url: FHIR.hidden, valueBoolean: true }] }),
  question('tiny', 'decimal', { readOnly: true, initial: [{ valueDecimal: 1e-7 }], extension: [unknown, { url: FHIR.hidden, valueBoolean: true }] }),
  question('apostrophe', 'string', { enableWhen: [{ question: 'a_1', operator: '=', answerString: "it's" }] }),
] };

const FORMS = { flat, repeating, answers, counts };

if (mode === 'gen') {
  for (const [name, make] of Object.entries(FORMS)) {
    const form = make();
    writeFileSync(`${dir}/${name}.xlsx`, fromFHIR(form.q, { fhirpath: fp }));
    writeFileSync(`${dir}/${name}.tsv`, [form.columns.join('\t'), form.paths.join(','), ...form.cases.map((c) => c.cells.join('\t'))].join('\n') + '\n');
    writeFileSync(`${dir}/${name}.app`, form.cases.map((c) => shown(form, c.answers)).join('\n') + '\n');
  }
  // every sample, so that a form ODK refuses to open is noticed
  mkdirSync(`${dir}/samples`, { recursive: true });
  writeFileSync(`${dir}/samples/edge-cases.xlsx`, fromFHIR(edge, { fhirpath: fp }));
  const samples = new URL('../../sampledata/', import.meta.url);
  for (const file of readdirSync(samples).filter((f) => f.endsWith('.json'))) {
    const q = JSON.parse(readFileSync(new URL(file, samples), 'utf8'));
    if (q.resourceType === 'Questionnaire') writeFileSync(`${dir}/samples/${file.replace(/(\.fhir)?\.json$/, '')}.xlsx`, fromFHIR(q, { fhirpath: fp }));
  }
} else if (mode === 'entries') {
  // pyxform writes one entry of a repeat into the form's data; the second one the cases answer is a copy of it
  for (const [form, ...repeats] of [['repeating', 'g'], ['answers', 't_entries', 'tw_entries'], ['counts', 'g']]) {
    const file = `${dir}/${form}.xml`;
    let xml = readFileSync(file, 'utf8');
    for (const name of repeats) {
      const two = xml.replace(new RegExp(`<${name}>[\\s\\S]*?</${name}>`), (entry) => entry + entry);
      if (two === xml) throw new Error(`The repeat ${name} was not found in the form.`);
      xml = two;
    }
    writeFileSync(file, xml);
  }
} else if (mode === 'diff') {
  let bad = 0;
  for (const [name, make] of Object.entries(FORMS)) {
    const { paths, cases } = make();
    const lines = (ext) => readFileSync(`${dir}/${name}.${ext}`, 'utf8').trim().split('\n');
    const [app, odk] = [lines('app'), lines('jr')];
    if (odk.length !== cases.length) throw new Error(`${name}: ${odk.length} of ${cases.length} cases came back`);
    paths.forEach((path, t) => {
      const wrong = cases.map((_, k) => k).filter((k) => app[k][t] !== odk[k][t]);
      bad += wrong.length;
      if (wrong.length) console.log(`${name} ${path}: ${wrong.length} differ, first ${JSON.stringify(cases[wrong[0]].answers)} builder=${app[wrong[0]][t]} odk=${odk[wrong[0]][t]}`);
    });
    console.log(`${name}: ${cases.length * paths.length} checks`);
  }
  console.log(`differences: ${bad}`);
  if (bad) process.exit(1);
}
