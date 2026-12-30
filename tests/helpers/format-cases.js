// The logic a questionnaire can hold, one small form per case, with the answer sets that exercise it.
const SDC = 'http://hl7.org/fhir/uv/sdc/StructureDefinition/sdc-questionnaire-';
const HL7 = 'http://hl7.org/fhir/StructureDefinition/';

const q = (linkId, type, more = {}) => ({ linkId, type, text: `Q_${linkId}`, ...more });
const group = (linkId, item, more = {}) => q(linkId, 'group', { item, ...more });
const expr = (name, expression) => ({ url: SDC + name, valueExpression: { language: 'text/fhirpath', expression } });
const A = (id, value = 'value') => `%resource.repeat(item).where(linkId='${id}').answer.${value}`;
const calc = (linkId, type, expression) => q(linkId, type, { readOnly: true, extension: [expr('calculatedExpression', expression)] });
const coding = (code) => ({ code, display: code.toUpperCase() }); // no code system: one case of its own measures that
const options = (...codes) => ({ answerOption: codes.map((c) => ({ valueCoding: coding(c) })) });
const rule = (question, operator, key, value) => ({ question, operator, [key]: value });
const when = (...enableWhen) => ({ enableWhen, ...(enableWhen.length > 1 ? { enableBehavior: 'all' } : {}) });
const target = (more = {}) => q('t', 'string', more);
const constraint = (expression) => ({ url: HL7 + 'questionnaire-constraint', extension: [
  { url: 'key', valueId: 'k1' }, { url: 'severity', valueCode: 'error' }, { url: 'human', valueString: 'broken rule' }, { url: 'expression', valueString: expression },
] });
const ext = (name, key, value) => ({ url: HL7 + name, [key]: value });

// per type: the source question, the FHIR answer keys, a value of the rule and answers below, equal to and above it
const TYPES = {
  boolean: { key: 'answerBoolean', value: 'valueBoolean', ref: true, answers: [false, true], operators: ['=', '!=', 'exists'] },
  integer: { key: 'answerInteger', value: 'valueInteger', ref: 5, answers: [4, 5, 6], operators: ['=', '!=', '>', '<=', 'exists'] },
  decimal: { key: 'answerDecimal', value: 'valueDecimal', ref: 1.5, answers: [1, 1.5, 2], operators: ['>', '<'] },
  string: { key: 'answerString', value: 'valueString', ref: 'x', answers: ['x', 'y'], operators: ['=', '!=', 'exists'] },
  date: { key: 'answerDate', value: 'valueDate', ref: '2020-01-01', answers: ['2019-12-31', '2020-01-01', '2020-01-02'], operators: ['=', '>', 'exists'] },
  dateTime: { key: 'answerDateTime', value: 'valueDateTime', ref: '2020-01-01T10:00:00', answers: ['2020-01-01T09:00:00', '2020-01-01T10:00:00', '2020-01-01T11:00:00'], operators: ['>'] },
  time: { key: 'answerTime', value: 'valueTime', ref: '10:00:00', answers: ['09:00:00', '10:00:00', '11:00:00'], operators: ['>'] },
  choice: { key: 'answerCoding', value: 'valueCoding', ref: coding('a'), answers: [coding('a'), coding('b')], operators: ['=', '!=', 'exists'], more: options('a', 'b') },
  'open-choice': { key: 'answerCoding', value: 'valueCoding', ref: coding('a'), answers: [coding('a'), coding('b')], operators: ['='], more: options('a', 'b') },
  url: { key: 'answerString', value: 'valueUri', ref: 'http://a.example', answers: ['http://a.example', 'http://b.example'], operators: ['='] },
  quantity: { key: 'answerQuantity', value: 'valueQuantity', ref: { value: 5 }, answers: [{ value: 4 }, { value: 5 }, { value: 6 }], operators: ['>'] },
  reference: { key: 'answerReference', value: 'valueReference', ref: { reference: 'Patient/1' }, answers: [{ reference: 'Patient/1' }, { reference: 'Patient/2' }], operators: ['='] },
};

const cases = [];
// `inert`: why the builder itself does nothing here, so the case cannot measure a format yet
const add = (id, item, probes = [{}], more = {}, inert = undefined) => cases.push({ id, questionnaire: { resourceType: 'Questionnaire', status: 'draft', url: 'urn:case', title: 'Case', item, ...more }, probes, inert });
// probes: { linkId: { valueX: v } | [ … ] }, or { groupId: { entries: [probe, …] } }
const of = (linkId, key, values) => [{}, ...values.map((v) => ({ [linkId]: { [key]: v } }))];

for (const [type, t] of Object.entries(TYPES)) {
  for (const operator of t.operators) {
    const condition = operator === 'exists' ? rule('s', 'exists', 'answerBoolean', true) : rule('s', operator, t.key, t.ref);
    add(`show/${type} ${operator}`, [q('s', type, t.more), target(when(condition))], of('s', t.value, t.answers));
  }
}

const picked = (...codes) => ({ s: codes.map((c) => ({ valueCoding: coding(c) })) });
for (const operator of ['=', '!=']) add(`show/one of several choices ${operator}`, [q('s', 'choice', { ...options('a', 'b'), repeats: true }), target(when(rule('s', operator, 'answerCoding', coding('a'))))], [{}, picked('a'), picked('b'), picked('a', 'b')]);
add('show/a free answer =', [q('s', 'open-choice', options('a')), target(when(rule('s', '=', 'answerString', 'x')))], [{}, picked('a'), { s: { valueString: 'x' } }, { s: { valueString: 'y' } }]);
add('show/one of repeated texts =', [q('s', 'string', { repeats: true }), target(when(rule('s', '=', 'answerString', 'x')))], [{}, { s: [{ valueString: 'x' }] }, { s: [{ valueString: 'y' }, { valueString: 'x' }] }]);
const two = [q('a', 'integer'), q('b', 'integer')];
const pair = (a, b) => ({ ...(a === undefined ? {} : { a: { valueInteger: a } }), ...(b === undefined ? {} : { b: { valueInteger: b } }) });
const PAIRS = [pair(), pair(1), pair(undefined, 1), pair(1, 1), pair(9, 1), pair(1, 9), pair(9, 9)];
const over5 = (id) => rule(id, '>', 'answerInteger', 5);
add('show/two rules, all', [...two, target(when(over5('a'), over5('b')))], PAIRS);
add('show/two rules, any', [...two, target({ enableWhen: [over5('a'), over5('b')], enableBehavior: 'any' })], PAIRS);
add('show/on a group', [q('a', 'integer'), group('g', [target(), q('u', 'string')], when(over5('a')))], of('a', 'valueInteger', [1, 9]));
add('show/on a group and on its child', [...two, group('g', [target(when(over5('b'))), q('u', 'string')], when(over5('a')))], PAIRS);
add('show/a chain of three', [q('a', 'integer'), q('b', 'integer', when(over5('a'))), target(when(rule('b', '>', 'answerInteger', 1)))], PAIRS);
add('show/inside a repeating group', [group('g', [q('a', 'integer'), target(when(over5('a')))], { repeats: true })], [...of('a', 'valueInteger', [1, 9]), { g: { entries: [{ a: { valueInteger: 1 } }, { a: { valueInteger: 9 } }] } }]);

const shownIf = (expression) => target({ extension: [expr('enableWhenExpression', expression)] });
add('show expression/compare', [...two, shownIf(`${A('a')} > ${A('b')}`)], PAIRS);
add('show expression/and, or', [...two, shownIf(`${A('a')} > 5 or (${A('a')} = 1 and ${A('b')} = 1)`)], PAIRS);
add('show expression/not', [...two, shownIf(`(${A('a')} > 5).not()`)], PAIRS);
add('show expression/answered', [q('a', 'integer'), shownIf(`${A('a')}.exists()`)], of('a', 'valueInteger', [1]));
add('show expression/text contains', [q('s', 'string'), shownIf(`${A('s')}.contains('ab')`)], of('s', 'valueString', ['zab', 'zz']));
add('show expression/sum of two', [...two, shownIf(`${A('a')} + ${A('b')} > 5`)], PAIRS);
add('show expression/before a date', [q('d', 'date'), shownIf(`${A('d')} < @2020-01-01`)], of('d', 'valueDate', ['2019-01-01', '2021-01-01']));
add('show expression/yes-no', [q('s', 'boolean'), shownIf(`${A('s')} = true`)], of('s', 'valueBoolean', [false, true]));
add('show expression/variable', [q('a', 'integer'), shownIf('%doubled > 10')], of('a', 'valueInteger', [1, 9]), { extension: [{ url: HL7 + 'variable', valueExpression: { name: 'doubled', language: 'text/fhirpath', expression: `${A('a')} * 2` } }] });
add('show expression/with a rule', [...two, target({ ...when(over5('a')), extension: [expr('enableWhenExpression', `${A('b')} > 5`)] })], PAIRS);

add('calculation/sum', [...two, calc('c', 'integer', `${A('a')} + ${A('b')}`)], PAIRS);
add('calculation/divide and round', [...two, calc('c', 'decimal', `(${A('a')} / ${A('b')}).round(2)`)], [pair(), pair(1, 3), pair(9, 2)]);
add('calculation/if then else', [q('a', 'integer'), calc('c', 'string', `iif(${A('a')} > 5, 'high', 'low')`)], of('a', 'valueInteger', [1, 9]));
add('calculation/join texts', [q('s', 'string'), q('u', 'string'), calc('c', 'string', `${A('s')} & '-' & ${A('u')}`)], [{}, { s: { valueString: 'a' } }, { s: { valueString: 'a' }, u: { valueString: 'b' } }]);
add('calculation/text length', [q('s', 'string'), calc('c', 'integer', `${A('s')}.length()`)], of('s', 'valueString', ['abc']));
add('calculation/upper case', [q('s', 'string'), calc('c', 'string', `${A('s')}.upper()`)], of('s', 'valueString', ['abc']));
add('calculation/yes-no result', [q('a', 'integer'), calc('c', 'boolean', `${A('a')} > 5`)], of('a', 'valueInteger', [1, 9]));
add('calculation/chain', [q('a', 'integer'), calc('b', 'integer', `${A('a')} * 2`), calc('c', 'integer', `${A('b')} + 1`)], of('a', 'valueInteger', [3]));
add('calculation/variable', [q('a', 'integer'), calc('c', 'integer', '%doubled + 1')], of('a', 'valueInteger', [3]), { extension: [{ url: HL7 + 'variable', valueExpression: { name: 'doubled', language: 'text/fhirpath', expression: `${A('a')} * 2` } }] });
add('calculation/sum over a repeating group', [group('g', [q('a', 'integer')], { repeats: true }), calc('c', 'integer', `${A('a')}.aggregate($this + $total, 0)`)], [...of('a', 'valueInteger', [3]), { g: { entries: [{ a: { valueInteger: 3 } }, { a: { valueInteger: 4 } }] } }]);
add('calculation/count of chosen', [q('s', 'choice', { ...options('a', 'b', 'c'), repeats: true }), calc('c', 'integer', `${A('s')}.count()`)], [{}, { s: [{ valueCoding: coding('a') }, { valueCoding: coding('b') }] }]);
const scored = { answerOption: [['a', 1], ['b', 5]].map(([c, w]) => ({ valueCoding: coding(c), extension: [ext('itemWeight', 'valueDecimal', w)] })) };
add('calculation/score by option weights', [q('s', 'choice', scored), q('u', 'choice', scored), calc('c', 'decimal', `${A('s')}.weight() + ${A('u')}.weight()`)], [{}, { s: { valueCoding: coding('b') }, u: { valueCoding: coding('a') } }]);
add('calculation/a date ten days later', [q('d', 'date'), calc('c', 'date', `${A('d')} + 10 days`)], of('d', 'valueDate', ['2020-01-01']));

add('starting value/text', [q('s', 'string', { initial: [{ valueString: 'x' }] })]);
add('starting value/number', [q('s', 'integer', { initial: [{ valueInteger: 7 }] })]);
add('starting value/yes-no', [q('s', 'boolean', { initial: [{ valueBoolean: true }] })]);
add('starting value/date', [q('s', 'date', { initial: [{ valueDate: '2020-01-01' }] })]);
add('starting value/chosen option', [q('s', 'choice', { answerOption: [{ valueCoding: coding('a') }, { valueCoding: coding('b'), initialSelected: true }] })]);
add('starting value/several chosen', [q('s', 'choice', { repeats: true, answerOption: [{ valueCoding: coding('a'), initialSelected: true }, { valueCoding: coding('b'), initialSelected: true }] })]);
add('starting value/quantity', [q('s', 'quantity', { initial: [{ valueQuantity: { value: 5, unit: 'mg' } }] })]);
add('starting value/expression', [q('s', 'integer', { extension: [expr('initialExpression', '2 + 3')] })]);

add('check/required', [q('s', 'string', { required: true })], of('s', 'valueString', ['x']));
add('check/required while shown', [q('a', 'integer'), q('s', 'string', { required: true, ...when(over5('a')) })], [{}, { a: { valueInteger: 9 } }, { a: { valueInteger: 9 }, s: { valueString: 'x' } }]);
add('check/minimum and maximum', [q('s', 'integer', { extension: [ext('minValue', 'valueInteger', 3), ext('maxValue', 'valueInteger', 7)] })], of('s', 'valueInteger', [1, 5, 9]));
add('check/date range', [q('s', 'date', { extension: [ext('minValue', 'valueDate', '2020-01-01'), ext('maxValue', 'valueDate', '2020-12-31')] })], of('s', 'valueDate', ['2019-01-01', '2020-01-01', '2020-06-01', '2021-01-01']));
add('check/maximum length', [q('s', 'string', { maxLength: 3 })], of('s', 'valueString', ['ab', 'abcd']));
add('check/minimum length', [q('s', 'string', { extension: [ext('minLength', 'valueInteger', 3)] })], of('s', 'valueString', ['ab', 'abcd']));
add('check/pattern', [q('s', 'string', { extension: [ext('regex', 'valueString', '^[0-9]{3}$')] })], of('s', 'valueString', ['123', 'ab']));
add('check/decimal places', [q('s', 'decimal', { extension: [ext('maxDecimalPlaces', 'valueInteger', 1)] })], of('s', 'valueDecimal', [1.5, 1.25]));
add('check/rule by expression', [q('s', 'integer', { extension: [constraint(`${A('s')}.empty() or ${A('s')} > 5`)] })], of('s', 'valueInteger', [1, 9]));
add('check/rule over two answers', [q('a', 'integer'), q('b', 'integer', { extension: [constraint(`${A('b')}.empty() or ${A('b')} > ${A('a')}`)] })], PAIRS);

add('access/read only', [q('s', 'string', { readOnly: true, initial: [{ valueString: 'x' }] })]);
add('access/read only yes-no', [q('s', 'boolean', { readOnly: true, initial: [{ valueBoolean: true }] })]);
add('access/read only choice', [q('s', 'choice', { ...options('a', 'b'), readOnly: true, initial: [{ valueCoding: coding('b') }] })]);
add('access/read only group', [group('g', [q('s', 'string')], { readOnly: true })]);
add('access/hidden question', [q('s', 'string', { extension: [ext('questionnaire-hidden', 'valueBoolean', true)] }), target()]);
add('access/hidden group', [group('g', [q('s', 'string'), q('u', 'string')], { extension: [ext('questionnaire-hidden', 'valueBoolean', true)] }), target()]);

add('answers/several choices', [q('s', 'choice', { ...options('a', 'b'), repeats: true })], [{}, { s: [{ valueCoding: coding('a') }, { valueCoding: coding('b') }] }]);
add('answers/other as free text', [q('s', 'open-choice', options('a'))], of('s', 'valueString', ['other words']));
add('answers/repeated text', [q('s', 'string', { repeats: true })], [{}, { s: [{ valueString: 'a' }, { valueString: 'b' }] }]);
add('answers/quantity with a unit', [q('s', 'quantity')], of('s', 'valueQuantity', [{ value: 5, unit: 'mg', code: 'mg', system: 'http://unitsofmeasure.org' }]));
add('answers/reference', [q('s', 'reference')], of('s', 'valueReference', [{ reference: 'Patient/1' }]));
add('answers/url', [q('s', 'url')], of('s', 'valueUri', ['http://a.example']));
add('answers/options of a code system', [q('s', 'choice', { answerOption: ['a', 'b'].map((c) => ({ valueCoding: { system: 'http://example.org/c', ...coding(c) } })) })], of('s', 'valueCoding', [{ system: 'http://example.org/c', ...coding('b') }]));

export const CASES = cases;
