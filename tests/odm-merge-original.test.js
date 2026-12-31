// An edited ODM file that carries its original: what comes back from the original and what stays as it was edited.
import { describe, it, expect } from 'vitest';
import { loadFhirpath } from './helpers/fhirpath-node.js';
import { fromFHIR, parseOdm, toFHIR, withOriginal } from '../js/fhir/converters/odm/index.js';
import { FHIR } from '../js/fhir/urls/fhir.js';
import { APP_URL } from '../js/fhir/urls/app.js';

const fhirpath = loadFhirpath();
const hidden = { url: FHIR.hidden, valueBoolean: true };
const control = (code) => ({ url: FHIR.itemControl, valueCodeableConcept: { coding: [{ code }] } });
const help = (linkId, text) => ({ linkId, type: 'display', text, extension: [control('help')] });
const answered = (question) => [{ question, operator: 'exists', answerBoolean: true }];
const string = (linkId, more = {}) => ({ linkId, type: 'string', text: linkId.toUpperCase(), ...more });
const group = (linkId, item, more = {}) => ({ linkId, type: 'group', text: linkId.toUpperCase(), ...more, item });
const quest = (...item) => ({ resourceType: 'Questionnaire', status: 'active', url: 'http://example.org/q', title: 'Intake', contained: [{ resourceType: 'ValueSet', id: 'v' }], item });
const save = (q, opts = {}) => fromFHIR(q, { embedOriginal: true, fhirpath, ...opts });
const load = (xml) => { const issues = []; const q = withOriginal(parseOdm(xml), { title: 'file-name', fhirpath, issues }); return { q, issues, notes: issues.map((i) => i.message).join('\n') }; };
/** The questionnaire loaded after `edits`, [from, to] each, in its file. */
const edited = (q, ...edits) => load(edits.reduce((xml, [from, to]) => { const out = xml.replace(from, to); expect(out).not.toBe(xml); return out; }, save(q)));
const find = (items, id) => { for (const i of items ?? []) { const hit = i.linkId === id ? i : find(i.item, id); if (hit) return hit; } return null; };
const changed = (q, id, change) => { const out = structuredClone(q); change(find(out.item, id)); return out; };
const shape = (items) => (items ?? []).map((i) => (i.item?.length ? { [i.linkId]: shape(i.item) } : i.linkId));
const itemDef = (oid, body = '') => `<ItemDef OID="${oid}" Name="${oid}" DataType="text">${body}</ItemDef>\n`;
const ref = (tag, attribute, oid) => new RegExp(` *<${tag} ${attribute}="${oid}"[^>]*/>\\n`);
/** Moves the reference to one definition before that of another. */
const moved = (xml, tag, attribute, oid, before) => { const [line] = ref(tag, attribute, oid).exec(xml); return xml.replace(line, '').replace(ref(tag, attribute, before), (at) => line + at).replace(/ OrderNumber="\d+"/g, ''); };

const form = () => quest(
  { linkId: 'intro', type: 'display', text: 'Read this first' },
  string('loose', { definition: 'http://example.org/d' }),
  group('g', [
    string('name', { prefix: '1.', maxLength: 50, extension: [control('text-box'), { url: FHIR.minLength, valueInteger: 2 }], item: [help('name-tip', 'As in the passport'), string('nick')] }),
    { linkId: 'note', type: 'display', text: 'A note' },
    group('inner', [string('deep')], { enableWhen: answered('name') }),
    { linkId: 'age', type: 'integer', text: 'Age', extension: [{ url: FHIR.minValue, valueInteger: 1 }, { url: FHIR.maxValue, valueInteger: 120 }] },
    { linkId: 'color', type: 'choice', text: 'Color', answerOption: [{ valueString: 'Red' }, { valueString: 'Blue', extension: [{ url: FHIR.optionExclusive, valueBoolean: true }] }] },
    string('why', { enableWhen: [{ question: 'color', operator: '=', answerString: 'Red' }] }),
  ]),
  group('last', [{ linkId: 'end', type: 'boolean', text: 'Done?' }]),
);

describe('an ODM file that says the same', () => {
  it('gives the whole original back', () => {
    const { q, issues } = load(save(form()));
    expect(q).toEqual(form());
    expect(issues).toEqual([]);
  });

  it.each([['2020-01-01T00:00:00Z', 'the time of the export'], [undefined, 'now']])('is compared with a file made at %s', (now) => {
    const xml = save(form(), { now }).replace(/ CreationDateTime="[^"]*"/, ' CreationDateTime="2031-05-05T00:00:00Z"');
    expect(load(xml).q).toEqual(form());
  });

  it('is compared by its own date when the stored original has none', () => {
    expect(load(save(form()).replace(/ created="[^"]*"/, '')).q).toEqual(form());
  });
});

describe('an edited question', () => {
  it('keeps what ODM cannot hold beside a new text', () => {
    const { q, issues } = edited(form(), ['>NAME<', '>Full name<']);
    expect(q).toEqual(changed(form(), 'name', (i) => { i.text = 'Full name'; }));
    expect(issues).toEqual([]);
  });

  it('takes a new help text under the name the help had', () => {
    expect(edited(form(), ['As in the passport', 'As you like']).q).toEqual(changed(form(), 'name-tip', (i) => { i.text = 'As you like'; }));
  });

  it('takes the mandatory flag', () => {
    expect(edited(form(), [/(ItemOID="I\.age"[^>]*Mandatory=)"No"/, '$1"Yes"']).q).toEqual(changed(form(), 'age', (i) => { i.required = true; }));
  });

  it.each([['40', 40], ['400', 400]])('takes the length %s without becoming another kind of text', (length, maxLength) => {
    expect(edited(form(), ['Length="50"', `Length="${length}"`]).q).toEqual(changed(form(), 'name', (i) => { i.maxLength = maxLength; }));
  });

  it('takes a new smallest value and leaves the largest', () => {
    expect(edited(form(), ['<CheckValue>1<', '<CheckValue>18<']).q).toEqual(changed(form(), 'age', (i) => { i.extension[0].valueInteger = 18; }));
  });

  it('has no smallest value once its check was deleted', () => {
    const { q } = edited(form(), [/ *<RangeCheck Comparator="GE"[^]*?<\/RangeCheck>\n/, '']);
    expect(find(q.item, 'age').extension).toEqual([{ url: FHIR.maxValue, valueInteger: 120 }]);
  });

  it('has a warning in place of a limit that was made soft, not both', () => {
    const { q } = edited(form(), ['Comparator="GE" SoftHard="Hard"', 'Comparator="GE" SoftHard="Soft"']);
    const { extension } = find(q.item, 'age');
    expect(extension.some((e) => e.url === FHIR.minValue)).toBe(false);
    expect(extension.filter((e) => e.url === FHIR.constraint)).toHaveLength(1);
  });

  it('keeps the rules beside an edited one', () => {
    const rule = (key, n) => ({ url: FHIR.constraint, extension: [{ url: 'key', valueId: key }, { url: 'severity', valueCode: 'error' }, { url: 'expression', valueString: `%resource.item.where(linkId='a').answer.value.length() < ${n}` }, { url: 'human', valueString: `Under ${n}` }] });
    const { q } = edited(quest(string('a', { extension: [rule('one', 10), rule('two', 20)] })), ['>Under 20<', '>Shorter<']);
    const [one, two] = q.item[0].extension.filter((e) => e.url === FHIR.constraint);
    expect(one).toEqual(rule('one', 10));
    expect(two.extension.find((e) => e.url === 'human').valueString).toBe('Shorter');
  });

  it('has a new condition with everything else as it was', () => {
    const { q } = edited(form(), [/not\(\(I\.color = 'Red'\)\)/, "not(I.color = 'Blue')"]);
    const why = find(q.item, 'why');
    expect(why.enableWhen).toBeUndefined();
    expect(why.extension.find((e) => e.url === FHIR.enableWhenExpression).valueExpression.expression).toContain("linkId='color'");
    expect(find(q.item, 'inner')).toEqual(find(form().item, 'inner'));
  });

  it('of another type loses the settings of the old one, and says so', () => {
    const { q, notes } = edited(form(), ['Name="name" DataType="text"', 'Name="name" DataType="integer"']);
    const name = find(q.item, 'name');
    expect(name).toMatchObject({ type: 'integer', prefix: '1.' });
    expect(name.extension.some((e) => e.url === FHIR.itemControl)).toBe(false);
    expect(notes).toMatch(/"name" was edited, so this was not restored from the original: .*itemControl/);
  });

  it('keeps an edited Name of the file for the next export', () => {
    const { q } = edited(form(), ['Name="age"', 'Name="AGE_YEARS"']);
    expect(fromFHIR(q, { fhirpath })).toContain('OID="I.age" Name="AGE_YEARS"');
  });

  it('is told that the name of its condition is not kept', () => {
    const { q, notes } = edited(form(), ['Name="why not shown"', 'Name="mine"']);
    expect(q).toEqual(form());
    expect(notes).toMatch(/name, type or description of the condition of "why"/);
  });
});

describe('edited codes and options', () => {
  const codes = [{ system: 'http://loinc.org', code: '1-1', display: 'One' }, { system: 'http://loinc.org', code: '2-2', display: 'Two' }, { display: 'no code' }];

  it('keeps the display of the codes that stay and those the file never had', () => {
    const { q } = edited(quest(string('a', { code: codes })), [/ *<Alias Context="http:\/\/loinc.org" Name="1-1"\/>\n/, '']);
    expect(q.item[0].code).toEqual(codes.slice(1));
  });

  it('changes one option and leaves the settings of the others', () => {
    const { q } = edited(form(), [/>Red</, '>Dark red<']);
    expect(find(q.item, 'color').answerOption).toEqual([{ valueCoding: { code: 'Red', display: 'Dark red' } }, { extension: [{ url: FHIR.optionExclusive, valueBoolean: true }], valueCoding: { code: 'Blue', display: 'Blue' } }]);
  });

  it.each([['itself', /(CodedValue="Red"[^]*?)>Red</, '$1>Dark red<'], ['beside it', /(CodedValue="Blue"[^]*?)>Blue</, '$1>Dark blue<']])('asks for an option as it is now where another question reads it, when the label of the option %s was edited', (_, from, to) => {
    const { q } = edited(form(), [from, to]);
    expect(find(q.item, 'color').answerOption.every((o) => o.valueCoding)).toBe(true);
    const why = find(q.item, 'why');
    expect(why.enableWhen).toBeUndefined(); // answerString 'Red' would never be the answer
    expect(why.extension.find((e) => e.url === FHIR.enableWhenExpression).valueExpression.expression).toMatch(/'Red'/);
  });

  it('keeps the score and the start of an option with a new label', () => {
    const answerOption = [{ valueCoding: { system: 'http://s', code: 'a', display: 'A', extension: [{ url: FHIR.ordinalValue, valueDecimal: 3 }] } }, { valueCoding: { code: 'b', display: 'B' } }];
    const { q } = edited(quest({ linkId: 'x', type: 'choice', text: 'X', answerOption, initial: [{ valueCoding: { code: 'a' } }] }), ['>A<', '>Aa<']);
    expect(q.item[0].answerOption[0].valueCoding).toEqual({ ...answerOption[0].valueCoding, display: 'Aa' });
    expect(q.item[0].initial).toEqual([{ valueCoding: { code: 'a' } }]);
  });
});

describe('the tree of the original', () => {
  const xmlOf = () => save(form());

  it('is there again after an edit elsewhere', () => {
    const { q } = edited(form(), ['>Done?<', '>Ready?<']);
    expect(shape(q.item)).toEqual(shape(form().item));
  });

  it('has a new question where the file has it', () => {
    const { q } = load(xmlOf().replace(ref('ItemRef', 'ItemOID', 'I.age'), (at) => `        <ItemRef ItemOID="NEW" Mandatory="No"/>\n${at}`).replace(/ OrderNumber="\d+"/g, '').replace('<ItemDef ', `${itemDef('NEW')}<ItemDef `));
    expect(shape(find(q.item, 'g').item)).toEqual([{ name: ['name-tip', 'nick'] }, 'NEW', 'note', { inner: ['deep'] }, 'age', 'color', 'why']);
  });

  it('has a moved question where it was moved to', () => {
    const { q } = load(moved(xmlOf(), 'ItemRef', 'ItemOID', 'I.why', 'I.name'));
    expect(shape(find(q.item, 'g').item)).toEqual(['why', { name: ['name-tip', 'nick'] }, 'note', { inner: ['deep'] }, 'age', 'color']);
    expect(find(q.item, 'why')).toEqual(find(form().item, 'why'));
  });

  it('has a question of another group there', () => {
    const { q } = load(moved(xmlOf(), 'ItemRef', 'ItemOID', 'I.age', 'I.end'));
    expect(shape(find(q.item, 'last').item)).toEqual(['age', 'end']);
    expect(find(q.item, 'age')).toEqual(find(form().item, 'age'));
  });

  it('puts a group that was moved out of its group beside it, and says what does not hold for it', () => {
    const q0 = quest(group('a', [string('x'), group('b', [string('y')])], { enableWhen: answered('z') }), group('c', [string('z')]));
    const { q, notes } = load(moved(save(q0), 'ItemGroupRef', 'ItemGroupOID', 'IG.b', 'IG.a'));
    expect(shape(q.item)).toEqual([{ b: ['y'] }, { a: ['x'] }, { c: ['z'] }]);
    expect(notes).toMatch(/"b" does not follow "a".*does not apply to it/);
  });

  it('takes a group out of one that repeats now', () => {
    const q0 = quest(group('a', [string('x'), group('b', [string('y')])]));
    const { q } = edited(q0, [/(OID="IG\.a"[^>]*Repeating=)"No"/, '$1"Yes"']);
    expect(shape(q.item)).toEqual([{ a: ['x'] }, { b: ['y'] }]);
    expect(find(q.item, 'a').repeats).toBe(true);
  });

  it('puts a new group after one whose condition would hide it', () => {
    const q0 = quest(group('a', [string('x'), group('b', [string('y')])], { enableWhen: answered('z') }), group('c', [string('z')]));
    const { q, notes } = load(save(q0).replace(ref('ItemGroupRef', 'ItemGroupOID', 'IG.b'), (at) => `<ItemGroupRef ItemGroupOID="N" Mandatory="No"/>\n${at}`).replace(/ OrderNumber="\d+"/g, '').replace('<ItemGroupDef ', '<ItemGroupDef OID="N" Name="N" Repeating="No"><ItemRef ItemOID="NEW" Mandatory="No"/></ItemGroupDef>\n<ItemGroupDef ').replace('<ItemDef ', `${itemDef('NEW')}<ItemDef `));
    expect(shape(q.item)).toEqual([{ a: ['x', { b: ['y'] }] }, { N: ['NEW'] }, { c: ['z'] }]);
    expect(notes).toMatch(/"N" stands inside "a"/);
  });

  it('shows a group whose hidden setting was taken away, and only that one', () => {
    const q0 = quest(group('a', [string('x'), group('b', [string('y')])], { extension: [hidden] }), string('z'));
    const { q } = edited(q0, [/(ItemGroupOID="IG\.b"[^>]*) CollectionExceptionConditionOID="CD\.HIDDEN"/, '$1']);
    expect(shape(q.item)).toEqual([{ a: ['x'] }, { b: ['y'] }, 'z']);
    expect(find(q.item, 'a').extension).toEqual([hidden]);
    expect(find(q.item, 'b').extension).toBeUndefined();
  });

  it('keeps a group hidden when only the one around it is shown now', () => {
    const q0 = quest(group('a', [string('x'), group('b', [string('y')])], { extension: [hidden] }), string('z'));
    const { q } = edited(q0, [/(ItemGroupOID="IG\.a"[^>]*) CollectionExceptionConditionOID="CD\.HIDDEN"/, '$1']);
    expect(shape(q.item)).toEqual([{ a: ['x', { b: ['y'] }] }, 'z']);
    expect(find(q.item, 'a').extension).toBeUndefined();
    expect(find(q.item, 'b').extension).toEqual([hidden]);
  });

  it('loses a deleted question and the condition that reads it, and says what stood under it', () => {
    const { q, notes } = edited(form(), [ref('ItemRef', 'ItemOID', 'I.name'), '']);
    expect(find(q.item, 'name')).toBeNull();
    expect(find(q.item, 'inner').enableWhen).toBeUndefined();
    expect(notes).toMatch(/collection condition "CD\.inner" of "inner" is kept but not applied/);
    expect(notes).toMatch(/"name" is not in the file any more, so what stood under it is gone too: "nick"/);
  });

  it('knows a question whose OID was changed by its name', () => {
    const { q } = load(save(form()).replaceAll('I.age', 'IT.AGE').replace('>Age<', '>Years<'));
    expect(shape(q.item)).toEqual(shape(form().item));
    expect(find(q.item, 'age')).toMatchObject({ text: 'Years', type: 'integer' });
    expect(fromFHIR(q, { fhirpath })).toContain('OID="IT.AGE"');
  });

  it('has a second use of a question as a question of its own', () => {
    const { q } = load(save(form()).replace(ref('ItemRef', 'ItemOID', 'I.end'), (at) => at + at.replace(/ OrderNumber="\d+"/, '').replace('I.end', 'I.age')));
    expect(find(q.item, 'age')).toEqual(find(form().item, 'age'));
    expect(shape(find(q.item, 'last').item)).toEqual(['end', 'I.age_2']);
  });

  it('has the first form as a group once the file has two', () => {
    const { q } = load(save(form()).replace(/( *)<\/FormDef>\n/, (end) => `${end}<FormDef OID="F.2" Name="Second" Repeating="No"><ItemGroupRef ItemGroupOID="N" Mandatory="No"/></FormDef>\n`).replace('<ItemGroupDef ', '<ItemGroupDef OID="N" Name="N" Repeating="No"><ItemRef ItemOID="NEW" Mandatory="No"/></ItemGroupDef>\n<ItemGroupDef ').replace('<ItemDef ', `${itemDef('NEW')}<ItemDef `));
    expect(shape(q.item)).toEqual([{ 'F.1': shape(form().item) }, { 'F.2': [{ N: ['NEW'] }] }]);
  });
});

describe('the form itself', () => {
  it('takes a new title and keeps what ODM has no place for', () => {
    const { q } = edited(form(), ['<StudyName>Intake<', '<StudyName>Visit<']);
    expect(q).toMatchObject({ title: 'Visit', status: 'active', url: 'http://example.org/q', contained: form().contained, item: form().item });
  });

  it('keeps an edited study for the next export', () => {
    const { q } = edited(form(), [/<Study OID="[^"]*"/, '<Study OID="ST.9"']);
    expect(q.title).toBe('Intake');
    expect(fromFHIR(q, { fhirpath })).toMatch(/<Study OID="ST\.9">[^]*<StudyName>Intake</);
  });

  it('keeps notes other converters left in the original', () => {
    const q0 = quest(string('a', { extension: [{ url: `${APP_URL.xlsformNs}type`, valueString: 'text' }] }), string('b'));
    expect(edited(q0, ['>B<', '>Bb<']).q.item[0]).toEqual(q0.item[0]);
    expect(edited(q0, ['>A<', '>Aa<']).q.item[0].extension).toEqual(q0.item[0].extension);
  });

  it('takes the metadata from the original when a program dropped all of it', () => {
    const { q } = edited(form(), [/ *<Alias Context="fhir\.(url|status)"[^>]*>\n/, ''], [/ *<Alias Context="fhir\.(url|status)"[^>]*>\n/, '']);
    expect(q).toMatchObject({ status: 'active', url: 'http://example.org/q' });
  });
});

describe('a file that cannot be compared', () => {
  it.each([
    ['was written by another version', (xml) => xml.replace(/fingerprint="[^"]*"/, 'fingerprint="1"'), /another version of the builder/],
    ['holds a linkId twice', (xml) => xml.replace('&quot;linkId&quot;:&quot;age&quot;', '&quot;linkId&quot;:&quot;color&quot;'), /another version|could not be compared/],
  ])('is converted as it is when it %s', (_, change, says) => {
    const { q, notes } = load(change(save(form())));
    expect(q.title).toBe('file-name');
    expect(find(q.item, 'I.name')).not.toBeNull();
    expect(notes).toMatch(says);
  });

  it('is converted when it carries no original', () => {
    const xml = fromFHIR(form(), { fhirpath });
    expect(load(xml).q).toEqual(toFHIR(parseOdm(xml), { title: 'file-name' }));
  });
});

describe('every attribute and text of the definitions', () => {
  const small = quest(string('a', { required: true, maxLength: 9 }), group('g', [{ linkId: 'c', type: 'choice', text: 'C', answerOption: [{ valueCoding: { code: 'x', display: 'X' } }] }, group('h', [string('b', { enableWhen: answered('a'), item: [help('b-h', 'Help')] })])]));
  const xml = save(small);
  const [from, to] = [xml.indexOf('<FormDef'), xml.indexOf('<fqb:')];
  const edits = [...xml.matchAll(/ (?!OrderNumber)([\w:]+)="([^"]*)"|>([^<>\n]+)</g)].filter((m) => m.index > from && m.index < to)
    .map((m) => { const next = m[1] === undefined ? `>${m[3]}Z<` : ` ${m[1]}="${m[2] === 'Yes' ? 'No' : m[2] === 'No' ? 'Yes' : /^\d+$/.test(m[2]) ? Number(m[2]) + 7 : `${m[2]}Z`}"`; return [`${m[0]} → ${next} at ${m.index}`, xml.slice(0, m.index) + next + xml.slice(m.index + m[0].length)]; });

  it('changes the questionnaire or is told of', () => {
    const silent = edits.filter(([, text]) => { const { q, issues } = load(text); return !issues.length && JSON.stringify(q) === JSON.stringify(small); });
    expect(edits.length).toBeGreaterThan(40);
    expect(silent.map(([what]) => what)).toEqual([]);
  });
});
