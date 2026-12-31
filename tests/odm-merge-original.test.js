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
const allTexts = (items) => (items ?? []).flatMap((i) => [i.text, ...allTexts(i.item)]);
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
    expect(notes).toMatch(/"name" is not in the file any more, so what stood in it and ODM cannot hold is gone too: "nick"/);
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
    const { q, notes } = edited(form(), [/ *<Alias Context="fhir\.(url|status)"[^>]*>\n/, ''], [/ *<Alias Context="fhir\.(url|status)"[^>]*>\n/, '']);
    expect(q).toMatchObject({ status: 'active', url: 'http://example.org/q' });
    expect(notes).toMatch(/none of the details any more that the export wrote as aliases \(fhir\.\w+/);
  });
});

describe('a file that cannot be compared', () => {
  it.each([
    ['was written by another version', (xml) => xml.replace(/fingerprint="[^"]*"/, 'fingerprint="1"'), /another version of the builder/],
    ['has another original in it', (xml) => xml.replace('&quot;linkId&quot;:&quot;age&quot;', '&quot;linkId&quot;:&quot;years&quot;'), /or the original questionnaire stored in it was changed/],
  ])('is converted as it is when it %s', (_, change, says) => {
    const { q, notes } = load(change(save(form())));
    expect(q.title).toBe('file-name');
    expect(find(q.item, 'I.name')).not.toBeNull();
    expect(notes).toMatch(says);
  });

  it('is converted as it is when the original has a linkId twice', () => {
    const { q, notes } = edited(quest(string('a'), group('g', [string('a', { text: 'Again' })])), ['>Again<', '>Once more<']);
    expect(notes).toContain('The original questionnaire stored in the file could not be compared with it');
    expect(allTexts(q.item)).toEqual(expect.arrayContaining(['A', 'Once more']));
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

describe('names shared in the file', () => {
  const formDef = (oid, name) => ({ url: `${APP_URL.odmNs}formdef`, valueString: JSON.stringify({ oid, name, repeating: false, attrs: {} }) });
  const groupDef = (oid) => ({ url: `${APP_URL.odmNs}itemgroup`, valueString: JSON.stringify({ oid, name: oid, hasDescription: true, attrs: {} }) });
  const itemDefOf = (oid) => ({ url: `${APP_URL.odmNs}item`, valueString: JSON.stringify({ oid, name: oid, dataType: 'text', attrs: {}, aliases: [], units: [], hasQuestion: true }) });

  it('of a form and its group stay two', () => {
    const one = (oid, q) => group(oid, [group(`${oid}_2`, [string(q, { prefix: '1.' })], { extension: [groupDef(oid)] })], { extension: [formDef(oid, `Form ${oid}`)] });
    const original = quest(one('DM', 'age'), one('VS', 'hr'), { linkId: 'n', type: 'display', text: 'Note' });
    const { q, issues } = edited(original, ['>HR<', '>Heart rate<']);
    expect(q).toEqual(changed(original, 'hr', (i) => { i.text = 'Heart rate'; }));
    expect(issues).toEqual([]);
  });

  it('of a group and a question in it stay two', () => {
    const original = quest(group('BP', [string('BP_2', { prefix: '1.', extension: [itemDefOf('BP')] }), string('hr', { prefix: '2.' })], { extension: [groupDef('BP')] }));
    const { q } = edited(original, ['>HR<', '>Heart rate<']);
    expect(q).toEqual(changed(original, 'hr', (i) => { i.text = 'Heart rate'; }));
  });
});

describe('OIDs numbered anew', () => {
  const original = () => quest(group('g', [string('a', { prefix: '1.' }), string('b', { prefix: '2.' }), string('c', { prefix: '3.' })]));

  it('follow the names of the questions when one was put before them', () => {
    const xml = save(original()).replaceAll('"I.c"', '"I.d"').replaceAll('"I.b"', '"I.c"').replaceAll('"I.a"', '"I.b"')
      .replace(/( *)<ItemRef ItemOID="I\.b"/, '<ItemRef ItemOID="I.a" Mandatory="No"/>\n$&').replace(/ OrderNumber="\d+"/g, '')
      .replace(/ *<ItemDef /, (at) => `<ItemDef OID="I.a" Name="fresh" DataType="text"><Question><TranslatedText>Fresh</TranslatedText></Question></ItemDef>\n${at}`);
    const { q } = load(xml);
    expect(q.item[0].item.map((i) => [i.prefix, i.text])).toEqual([[undefined, 'Fresh'], ['1.', 'A'], ['2.', 'B'], ['3.', 'C']]);
    expect(q.item[0].item.slice(1).map((i) => i.linkId)).toEqual(['a', 'b', 'c']);
  });

  it('do not give a question what a deleted one had', () => {
    const xml = save(original()).replace(ref('ItemRef', 'ItemOID', 'I.a'), '').replace(/ *<ItemDef OID="I\.a"[^]*?<\/ItemDef>\n/, '').replaceAll('"I.b"', '"I.a"');
    expect(load(xml).q.item[0].item).toEqual(original().item[0].item.slice(1).map((i) => expect.objectContaining({ linkId: i.linkId, prefix: i.prefix, text: i.text })));
  });

  it('in a whole file leave everything as it was', () => {
    const renumbered = [...new Set([...save(form()).matchAll(/<(?:ItemDef|ItemGroupDef) OID="([^"]*)"/g)].map((m) => m[1]))]
      .reduce((xml, oid, n) => { const at = xml.indexOf('<fqb:'); return xml.slice(0, at).split(`"${oid}"`).join(`"N.${n}"`).split(new RegExp(`(?<![\\w."])${oid.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\w.])`)).join(`N.${n}`) + xml.slice(at); }, save(form()));
    const { q, notes } = load(renumbered);
    expect(shape(q.item)).toEqual(shape(form().item));
    expect(find(q.item, 'why').enableWhen).toEqual(find(form().item, 'why').enableWhen);
    expect(notes).not.toMatch(/was edited/);
  });

  it('and another name leave the only form the questionnaire itself', () => {
    const { q } = edited(form(), ['FormDef OID="F.1" Name="', 'FormDef OID="F.X" Name="X'], [/FormOID="F\.1"/, 'FormOID="F.X"']);
    expect(shape(q.item)).toEqual(shape(form().item));
  });
});

describe('options', () => {
  const texts = (text) => ({ extension: [{ url: FHIR.translation, extension: [{ url: 'lang', valueCode: 'fr' }, { url: 'content', valueString: text }] }] });
  const choice = (answerOption, more = {}) => quest({ linkId: 'x', type: 'choice', text: 'X', answerOption, ...more });
  const plain = () => [{ valueString: 'Red', _valueString: texts('Rouge') }, { valueString: 'Blue', _valueString: texts('Bleu') }];

  it('keep their translations when they get codes', () => {
    const { q } = edited(choice(plain()), [/>Red</, '>Dark red<']);
    expect(q.item[0].answerOption).toEqual([
      { valueCoding: { code: 'Red', display: 'Dark red' }, _valueCoding: { _display: texts('Rouge') } },
      { valueCoding: { code: 'Blue', display: 'Blue' }, _valueCoding: { _display: texts('Bleu') } },
    ]);
  });

  it('stay plain when a translation was edited', () => {
    const { q } = edited(choice(plain()), ['>Rouge<', '>Rouge vif<']);
    expect(q.item[0].answerOption).toEqual([{ valueString: 'Red', _valueString: texts('Rouge vif') }, plain()[1]]);
  });

  it.each([['valueString', 'Red', 'Green', 'Green'], ['valueInteger', 1, '2', 2]])('as plain as before (%s) take a new one', (key, first, code, value) => {
    const { q } = edited(choice([{ [key]: first }]), [/ *<\/CodeList>/, `<CodeListItem CodedValue="${code}"><Decode><TranslatedText>${code}</TranslatedText></Decode></CodeListItem>$&`]);
    expect(q.item[0].answerOption).toEqual([{ [key]: first }, { [key]: value }]);
  });

  it('of integers get codes when the new one is none', () => {
    const { q } = edited(choice([{ valueInteger: 1 }]), [/ *<\/CodeList>/, '<CodeListItem CodedValue="many"><Decode><TranslatedText>many</TranslatedText></Decode></CodeListItem>$&']);
    expect(q.item[0].answerOption).toEqual([{ valueCoding: { code: '1', display: '1' } }, { valueCoding: { code: 'many', display: 'many' } }]);
  });

  it('that ODM cannot hold stay where they were', () => {
    const date = { valueDate: '2020-01-01' };
    const reference = { valueReference: { reference: 'Patient/1' } };
    const coded = (code, display) => ({ valueCoding: { code, display } });
    expect(edited(choice([date, coded('a', 'A'), reference, coded('b', 'B')]), ['>A<', '>Aa<']).q.item[0].answerOption).toEqual([date, coded('a', 'Aa'), reference, coded('b', 'B')]);
  });

  it('keep their settings under another code', () => {
    const none = (code) => ({ valueCoding: { code, display: 'None' }, extension: [{ url: FHIR.optionExclusive, valueBoolean: true }] });
    expect(edited(choice([{ valueCoding: { code: 'a', display: 'A' } }, none('n')]), ['CodedValue="n"', 'CodedValue="none"']).q.item[0].answerOption[1]).toEqual(none('none'));
  });

  it('that got codes are told of where a formula outside the file reads them', () => {
    const reads = { url: FHIR.variable, valueExpression: { name: 'v', language: 'text/fhirpath', expression: "%resource.item.where(linkId='x').answer.value = 'Red'" } };
    expect(edited({ ...choice(plain()), extension: [reads] }, [/>Red</, '>Dark red<']).notes).toMatch(/A formula of the form itself reads a question whose answers are of another type now/);
    const own = choice(plain()); own.item.push(string('y', { extension: [reads] }));
    expect(edited(own, [/>Red</, '>Dark red<']).notes).toMatch(/A formula of "y" reads a question whose answers are of another type now/);
  });
});

describe('what goes and stays with an edit', () => {
  it('keeps the other parts of an edited rule', () => {
    const rule = (human) => ({ url: FHIR.constraint, extension: [{ url: 'key', valueId: 'k' }, { url: 'requirements', valueString: 'why' }, { url: 'severity', valueCode: 'error' }, { url: 'expression', valueString: "%resource.item.where(linkId='a').answer.value.length() < 10" }, { url: 'human', valueString: human }] });
    const rules = edited(quest(string('a', { extension: [rule('Short')] })), ['>Short<', '>Shorter<']).q.item[0].extension.filter((e) => e.url === FHIR.constraint);
    expect(rules).toHaveLength(1);
    expect(rules[0].extension).toEqual(expect.arrayContaining(rule('Shorter').extension));
  });

  const ruleOf = (key, expression, human) => ({ url: FHIR.constraint, extension: [{ url: 'key', valueId: key }, { url: 'severity', valueCode: 'error' }, { url: 'expression', valueString: expression }, { url: 'human', valueString: human }] });
  it('keeps a rule that ODM cannot hold beside an edited one, and tells when what it reads has codes now', () => {
    const unwritten = ruleOf('one', "%resource.item.where(linkId='color').answer.value = 'Red' implies %context.answer.exists()", 'Needed');
    const original = quest({ linkId: 'color', type: 'choice', text: 'Color', answerOption: [{ valueString: 'Red' }, { valueString: 'Blue' }] }, string('b', { extension: [unwritten, ruleOf('two', "%resource.item.where(linkId='b').answer.value.length() < 9", 'Short')] }));
    const rulesOf = (q) => find(q.item, 'b').extension.filter((e) => e.url === FHIR.constraint);
    const one = edited(original, ['>Short<', '>Shorter<']);
    expect(rulesOf(one.q)[0]).toEqual(unwritten);
    expect(rulesOf(one.q)[1].extension.at(-1).valueString).toBe('Shorter');
    const two = edited(original, ['>Red<', '>Dark red<']);
    expect(rulesOf(two.q)).toEqual(rulesOf(original));
    expect(two.issues.map((i) => i.message).filter((m) => /A formula of "b" reads a question whose answers are of another type now/.test(m))).toHaveLength(1);
  });

  it('takes a formula of the file as it is when only the options it reads got codes, without calling it edited', () => {
    expect(edited(form(), [/>Red</, '>Dark red<']).notes).not.toMatch(/"why" was edited/);
  });

  it('keeps the formatting of a label when only its translation was edited', () => {
    const formatted = { url: 'http://hl7.org/fhir/StructureDefinition/rendering-xhtml', valueString: '<b>Hello</b>' };
    const french = (content) => ({ url: FHIR.translation, extension: [{ url: 'lang', valueCode: 'fr' }, { url: 'content', valueString: content }] });
    const original = quest(string('a', { text: 'Hello', _text: { extension: [formatted, french('Bonjour')] } }));
    const { q, issues } = edited(original, ['>Bonjour<', '>Salut<']);
    expect(q.item[0]._text.extension).toEqual([formatted, french('Salut')]);
    expect(issues).toEqual([]);
    expect(edited(original, ['>Hello<', '>Hi<']).notes).toContain('"a" was edited, so this was not restored from the original: formatting of the text.');
  });

  it('names the notes of a group that is gone', () => {
    const { q, notes } = load(moved(save(quest(group('a', [{ linkId: 'n', type: 'display', text: 'Note' }, string('x')]), group('c', [string('z')]))), 'ItemRef', 'ItemOID', 'I.x', 'I.z').replace(ref('ItemGroupRef', 'ItemGroupOID', 'IG.a'), ''));
    expect(shape(q.item)).toEqual([{ c: ['x', 'z'] }]);
    expect(notes).toContain('"a" is not in the file any more, so what stood in it and ODM cannot hold is gone too: "n".');
    const outer = quest(group('a', [string('x'), group('in', [string('y')])]));
    expect(load(save(outer).replace(ref('ItemGroupRef', 'ItemGroupOID', 'IG.a'), '')).notes).toContain('"in" stood in "a", which is not in the file any more.');
  });

  it('names what reads a deleted question: a calculation, a variable of the form', () => {
    const reads = (name) => ({ url: name ? FHIR.variable : FHIR.calculatedExpression, valueExpression: { ...(name ? { name } : {}), language: 'text/fhirpath', expression: "%resource.item.where(linkId='g').item.where(linkId='a').answer.value" } });
    const original = { ...quest(group('g', [string('a'), string('b', { readOnly: true, extension: [reads()] })])), extension: [reads('v')] };
    const { notes } = load(save(original).replace(ref('ItemRef', 'ItemOID', 'I.a'), ''));
    expect(notes).toContain('"b" reads "a", which is not in the file any more.');
    expect(notes).toContain('The form itself reads "a", which is not in the file any more.');
  });

  const formNote = (oid) => ({ url: `${APP_URL.odmNs}formdef`, valueString: JSON.stringify({ oid, name: oid, repeating: false, attrs: {} }) });
  const twoForms = (more) => quest(group('F', [string('loose'), group('g', [string('x')])], { ...more, extension: [formNote('F'), ...(more.extension ?? [])] }), group('F2', [group('k', [string('y')])], { extension: [formNote('F2')] }));
  const says = { hidden: (n) => !!n.extension?.some((e) => e.url === FHIR.hidden), 'read-only': (n) => !!n.readOnly };
  const LOST = { hidden: (xml, oid) => xml.replace(new RegExp(`(ItemGroupOID="${oid}"[^>]*) CollectionExceptionConditionOID="[^"]*"`), '$1'), 'read-only': (xml, oid) => xml.replace(new RegExp(`(<ItemGroupDef OID="${oid}"[^]*?)\\s*<Alias Context="fhir\\.readOnly"[^>]*/>`), '$1') };
  it.each([
    ['hidden', { extension: [hidden] }, 'IG\\.g', ['loose']], ['hidden', { extension: [hidden] }, 'IG\\.F\\.main', ['g']],
    ['read-only', { readOnly: true }, 'IG\\.g', ['loose']], ['read-only', { readOnly: true }, 'IG\\.F\\.main', ['g']],
  ])('keeps a form %s but for the part that is not any more (%#)', (what, more, oid, still) => {
    const xml = save(twoForms(more));
    const out = LOST[what](xml, oid);
    expect(out).not.toBe(xml);
    const { q } = load(out);
    expect(shape(q.item)).toEqual(shape(twoForms(more).item));
    expect(['F', 'loose', 'g'].filter((id) => says[what](find(q.item, id)))).toEqual(still);
  });

  it('says that a setting of the group for loose questions is not kept', () => {
    const { q, notes } = edited(form(), [/(<ItemGroupDef OID="IG\.F\.1\.main")/, '$1 SASDatasetName="Q"']);
    expect(q).toEqual(form());
    expect(notes).toMatch(/only holds questions that stand outside a group, so what was changed of the group itself is not kept/);
  });

  it('takes aliases that are all gone for lost, not edited', () => {
    const original = quest(string('s', { initial: [{ valueString: 'x' }] }), string('h', { extension: [hidden] }), string('r', { readOnly: true }), { linkId: 'm', type: 'choice', repeats: true, text: 'M', code: [{ system: 'http://loinc.org', code: '1-1' }], answerOption: [{ valueCoding: { system: 'http://s', code: 'a', display: 'A' } }, { valueCoding: { system: 'http://s', code: 'b', display: 'B' } }] });
    expect(load(save(original).replace(/ *<Alias [^>]*\/>\n/g, '')).q).toEqual(original);
  });
});
