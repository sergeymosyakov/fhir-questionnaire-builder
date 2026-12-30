// @vitest-environment jsdom
// Show When rules in an ODM file: dates and times, "not equal" without an answer, and rules ODM text cannot say.
import { describe, it, expect } from 'vitest';
import { parseOdm, toFHIR, fromFHIR, validateOdm } from '../js/fhir/converters/odm/index.js';
import { compareValue } from '../js/eval.js';
import { parseExpr } from '../js/fhir/converters/formula/parse-xpath.js';
import { toFhirPath } from '../js/fhir/converters/formula/to-fhirpath.js';
import { quotedId } from '../js/fhir/converters/formula/text.js';
import { loadFhirpath } from './helpers/fhirpath-node.js';

const fp = loadFhirpath();
const form = (type, rules, behavior) => ({ resourceType: 'Questionnaire', status: 'draft', title: 'T', item: [{ linkId: 'g', type: 'group', text: 'G', item: [
  { linkId: 'd', type, text: 'D', ...(type === 'choice' ? { answerOption: [{ valueCoding: { code: 'x' } }, { valueCoding: { code: 'y' } }] } : {}) },
  { linkId: 'a', type: 'string', text: 'A', enableWhen: rules, ...(behavior ? { enableBehavior: behavior } : {}) },
] }] });
const rule = (operator, key, value) => ({ question: 'd', operator, [key]: value });
const find = (items, id) => { for (const i of items) { if (i.linkId === id) return i; const f = i.item && find(i.item, id); if (f) return f; } };

// is "a" shown after a trip through ODM, for each answer of "d" (undefined: no answer)
function shown(q, key, answers) {
  const issues = [];
  const back = toFHIR(parseOdm(fromFHIR(q, { issues })), { issues });
  const a = find(back.item, 'I.a');
  const expression = a.extension?.find((e) => e.url.endsWith('enableWhenExpression'))?.valueExpression.expression;
  expect(expression, issues.map((i) => i.message).join(' ')).toBeTruthy();
  return answers.map((v) => {
    const qr = { resourceType: 'QuestionnaireResponse', item: [{ linkId: 'I.d', answer: v === undefined ? [] : [{ [key]: v }] }] };
    return fp.evaluate(qr, expression, { resource: qr })[0] === true;
  });
}

describe('dates and times', () => {
  it.each([
    ['date', 'answerDate', 'valueDate', '2020-01-01', ['2019-12-31', '2020-01-01', '2020-01-02']],
    ['dateTime', 'answerDateTime', 'valueDateTime', '2020-01-01T10:00:00Z', ['2020-01-01T09:00:00Z', '2020-01-01T13:00:00+03:00', '2020-01-01T11:00:00Z']],
    ['time', 'answerTime', 'valueTime', '10:00:00', ['09:00:00', '10:00:00', '11:00:00']],
  ])('a %s rule holds in the file and after reading it back', (type, key, valueKey, value, [before, same, after]) => {
    const answers = [undefined, before, same, after];
    expect(shown(form(type, [rule('>', key, value)]), valueKey, answers)).toEqual([false, false, false, true]);
    expect(shown(form(type, [rule('=', key, value)]), valueKey, answers)).toEqual([false, false, true, false]);
    expect(shown(form(type, [rule('!=', key, value)]), valueKey, answers)).toEqual([true, true, false, true]);
  });
});

describe('values as the builder stores them', () => {
  it('writes a date-time picked in the builder (no time zone) and one with an offset', () => {
    for (const value of ['2020-01-01T10:00:00', '2020-01-01T10:00:00+03:00']) {
      const xml = fromFHIR(form('dateTime', [rule('=', 'answerDateTime', value)]));
      expect(xml).toContain('<FormalExpression Context="FHIRPath">');
      expect(xml).toContain(`@${value}`);
    }
    expect(shown(form('dateTime', [rule('>', 'answerDateTime', '2020-01-01T10:00:00')]), 'valueDateTime', ['2020-01-01T09:00:00', '2020-01-01T11:00:00'])).toEqual([false, true]);
  });
  it.each([
    ['integer', 'answerInteger', 5, 'valueInteger', 5, 6],
    ['decimal', 'answerDecimal', 1.5, 'valueDecimal', 1.5, 2],
    ['string', 'answerString', 'x', 'valueString', 'x', 'y'],
    ['choice', 'answerCoding', { code: 'x' }, 'valueCoding', { code: 'x' }, { code: 'y' }],
  ])('"not equal" on %s shows the question without an answer, as the builder does', (type, key, value, valueKey, same, other) => {
    expect(compareValue(undefined, rule('!=', key, value))).toBe(true);
    expect(shown(form(type, [rule('!=', key, value)]), valueKey, [undefined, same, other])).toEqual([true, false, true]);
  });
});

describe('the language of the formula', () => {
  it('is XPath, with the FHIRPath beside it for a rule on a date or time', () => {
    const dated = fromFHIR(form('date', [rule('=', 'answerDate', '2020-01-01')]));
    expect(dated).toContain("Context=\"XPath\">not((I.d = date('2020-01-01')))");
    expect(dated).toContain('Context="FHIRPath">/* as the XPath ');
    expect(fromFHIR(form('integer', [rule('=', 'answerInteger', 1)]))).not.toContain('Context="FHIRPath"');
    expect(fromFHIR(form('integer', [rule('=', 'answerInteger', 1)]))).toContain('Context="XPath">not((I.d = 1))');
  });
  it('keeps an imported condition inside the FHIRPath when a date rule is added to it', () => {
    const q = form('date', [rule('=', 'answerDate', '2020-01-01')]);
    q.item[0].item.push({ linkId: 'n', type: 'integer', text: 'N' });
    q.item[0].item[1].enableWhen = [{ question: 'n', operator: '>', answerInteger: 5 }];
    const imported = toFHIR(parseOdm(fromFHIR(q)));
    find(imported.item, 'I.a').enableWhen = [{ question: 'I.d', operator: '=', answerDate: '2020-01-01' }];
    const back = toFHIR(parseOdm(fromFHIR(imported)));
    const expression = find(back.item, 'I.a').extension.find((e) => e.url.endsWith('enableWhenExpression')).valueExpression.expression;
    const run = (n, d) => {
      const qr = { resourceType: 'QuestionnaireResponse', item: [{ linkId: 'I.n', answer: [{ valueInteger: n }] }, { linkId: 'I.d', answer: [{ valueDate: d }] }] };
      return fp.evaluate(qr, expression, { resource: qr })[0] === true;
    };
    expect([run(9, '2020-01-01'), run(1, '2020-01-01'), run(9, '2021-01-01')]).toEqual([true, false, false]);
  });
  it('keeps a date rule in XPath when it reads a repeat from outside: there is no FHIRPath for it', () => {
    const q = form('date', [rule('=', 'answerDate', '2020-01-01')]);
    const [d, a] = q.item[0].item;
    q.item = [{ linkId: 'r', type: 'group', repeats: true, text: 'R', item: [d] }, { linkId: 'o', type: 'group', text: 'O', item: [a] }];
    expect(fromFHIR(q)).toContain("Context=\"XPath\">not((I.d = date('2020-01-01')))");
  });
});

describe('a date rule next to other conditions', () => {
  const date = rule('=', 'answerDate', '2020-01-01');
  // the form with a second question "n" the rules of "a" may read
  const withOther = (other, rules, extra) => {
    const q = form('date', rules);
    q.item[0].item.splice(1, 0, { linkId: 'n', text: 'N', type: 'integer', ...other });
    Object.assign(q.item[0].item[2], extra);
    return q;
  };
  const run = (xml, values) => {
    const expression = find(toFHIR(parseOdm(xml)).item, 'I.a').extension.find((e) => e.url.endsWith('enableWhenExpression')).valueExpression.expression;
    const qr = { resourceType: 'QuestionnaireResponse', item: Object.entries(values).map(([id, v]) => ({ linkId: `I.${id}`, answer: [v] })) };
    return fp.evaluate(qr, expression, { resource: qr })[0] === true;
  };
  const day = (d) => ({ valueDate: d });
  const nine = { valueInteger: 9 };
  const other = { question: 'n', operator: '>', answerInteger: 5 };

  it.each([
    ['a question with several answers', { repeats: true }],
    ['a date question that repeats', { repeats: true, type: 'date' }],
  ])('is written beside a rule on %s', (_name, extra) => {
    const r = extra.type === 'date' ? { question: 'n', operator: '=', answerDate: '2021-01-01' } : other;
    const xml = fromFHIR(withOther(extra, [date, r]));
    const n = extra.type === 'date' ? day('2021-01-01') : nine;
    expect([run(xml, { d: day('2020-01-01'), n }), run(xml, { d: day('2019-01-01'), n })]).toEqual([true, false]);
  });
  it('is written beside a rule on a question that accepts its own answer', () => {
    const q = withOther({ type: 'open-choice', answerOption: [{ valueCoding: { code: 'x' } }] }, [date, { question: 'n', operator: '=', answerCoding: { code: 'x' } }]);
    expect(run(fromFHIR(q), { d: day('2020-01-01'), n: { valueCoding: { code: 'x' } } })).toBe(true);
  });
  it('joins a rule added after a trip through ODM, both ways round', () => {
    for (const [first, then] of [[date, other], [other, date]]) {
      const imported = toFHIR(parseOdm(fromFHIR(withOther({}, [first]))));
      find(imported.item, 'I.a').enableWhen = [{ ...then, question: `I.${then.question}` }];
      const issues = [];
      const xml = fromFHIR(imported, { issues });
      expect(issues.filter((i) => /joined|no ODM form/.test(i.message))).toEqual([]);
      expect([run(xml, { d: day('2020-01-01'), n: nine }), run(xml, { d: day('2019-01-01'), n: nine }), run(xml, { d: day('2020-01-01'), n: { valueInteger: 1 } })]).toEqual([true, false, false]);
    }
  });
  it('joins a show-when expression and rules', () => {
    const ewe = { url: 'http://hl7.org/fhir/uv/sdc/StructureDefinition/sdc-questionnaire-enableWhenExpression', valueExpression: { language: 'text/fhirpath', expression: "%resource.repeat(item).where(linkId='n').answer.valueInteger > 5" } };
    const xml = fromFHIR(withOther({}, [date], { extension: [ewe] }));
    expect(xml).toContain('Context="FHIRPath"');
    const values = (d, n) => ({ d: day(d), n: { valueInteger: n } });
    expect([run(xml, values('2020-01-01', 9)), run(xml, values('2019-01-01', 9)), run(xml, values('2020-01-01', 1))]).toEqual([true, false, false]);
  });
  it('stays in XPath, both kept, when the imported condition has no FHIRPath', () => {
    const file = fromFHIR(withOther({}, [other])).replace('not((I.n &gt; 5))', 'sin(I.n) = 1');
    const imported = toFHIR(parseOdm(file));
    find(imported.item, 'I.a').enableWhen = [{ ...date, question: 'I.d' }];
    const issues = [];
    expect(fromFHIR(imported, { issues })).toContain("Context=\"XPath\">(sin(I.n) = 1) or not((I.d = date('2020-01-01')))");
    expect(issues.filter((i) => /joined|no ODM form/.test(i.message))).toEqual([]);
  });

  const EWE = 'http://hl7.org/fhir/uv/sdc/StructureDefinition/sdc-questionnaire-enableWhenExpression';
  const withExpression = (expression, language = 'text/fhirpath') => withOther({}, [other], { extension: [{ url: EWE, valueExpression: { language, expression } }] });
  it.each([
    ['in another language', 'Is Adult', 'text/cql'],
    ['walking the items in another way', '%resource.item.item.exists()', 'text/fhirpath'],
    ['that does not parse', '%resource.repeat(item).where(', 'text/fhirpath'],
    ['calling what does not exist', 'foo()', 'text/fhirpath'],
  ])('an expression %s does not take the rules down with it', (_name, expression, language) => {
    const issues = [];
    const xml = fromFHIR(withExpression(expression, language), { issues, fhirpath: fp });
    expect(xml).toContain('Context="XPath">not((I.n &gt; 5))');
    expect(issues.map((i) => i.message).join(' ')).toMatch(/expression cannot be joined .*: only the rest is exported/);
    expect([run(xml, { n: nine }), run(xml, { n: { valueInteger: 1 } })]).toEqual([true, false]);
  });
  it.each([
    "%resource.item.where(linkId='g').item.where(linkId='n').answer.valueInteger > 0",
    "%resource.repeat(item).where(linkId='n').answer.valueInteger > 0 // positive",
  ])('joins the expression %s, whatever the groups are called in the file', (expression) => {
    const xml = fromFHIR(withExpression(expression), { fhirpath: fp });
    expect(xml).toContain('Context="FHIRPath"');
    expect([run(xml, { n: nine }), run(xml, { n: { valueInteger: 1 } })]).toEqual([true, false]);
  });
  it.each([
    ['a quantity', { type: 'quantity' }, 'valueQuantity.value > 1'],
    ['a choice from a contained value set', { type: 'choice', answerValueSet: '#vs' }, "valueCoding.code = 'x'"],
  ])('joins an expression reading %s, which is text in the file, in XPath only', (_name, extra, path) => {
    const q = withOther({}, [other], { extension: [{ url: EWE, valueExpression: { language: 'text/fhirpath', expression: `%resource.repeat(item).where(linkId='w').answer.${path}` } }] });
    q.item[0].item.push({ linkId: 'w', text: 'W', ...extra });
    const xml = fromFHIR(q, { fhirpath: fp });
    expect(xml).toContain(' or not((I.n &gt; 5))');
    expect(xml).not.toContain('Context="FHIRPath"');
    const [yes, no] = extra.type === 'quantity' ? ['2', '1'] : ['x', 'y'];
    expect([run(xml, { n: nine, w: { valueString: yes } }), run(xml, { n: nine, w: { valueString: no } }), run(xml, { n: { valueInteger: 1 }, w: { valueString: yes } })]).toEqual([true, false, false]);
  });
  it('joins an expression over a text question without a length limit', () => {
    const q = withOther({}, [other], { extension: [{ url: EWE, valueExpression: { language: 'text/fhirpath', expression: "%resource.repeat(item).where(linkId='w').answer.valueString = 'abc'" } }] });
    q.item[0].item.push({ linkId: 'w', type: 'text', text: 'W' });
    const xml = fromFHIR(q, { fhirpath: fp });
    expect([run(xml, { n: nine, w: { valueString: 'abc' } }), run(xml, { n: nine, w: { valueString: 'zzz' } })]).toEqual([true, false]);
  });
  it('joins an expression that names its questions as a list', () => {
    const q = withExpression("%resource.repeat(item).where(linkId in ('n')).answer.valueInteger > 0");
    const xml = fromFHIR(q, { fhirpath: fp });
    expect(xml).toMatch(/Context="XPath">not\(.* &gt; 0\) or not\(\(I\.n &gt; 5\)\)/);
    expect(xml).toContain("linkId in ('I.n')");
    expect([run(xml, { n: nine }), run(xml, { n: { valueInteger: 1 } })]).toEqual([true, false]);
  });
  it('still writes the file when the draft cannot be read back', () => {
    const q = withOther({ type: 'choice', answerOption: [{ valueCoding: { code: 'x', display: 'y'.repeat(70000) } }] }, [date]);
    q.item[0].item[1].text = 'z'.repeat(70000);
    expect(fromFHIR(q)).toContain("not((I.d = date('2020-01-01')))");
  });
  it('a joined expression holds only when it is true, as in the builder', () => {
    const xml = fromFHIR(withOther({}, [date], { extension: [{ url: EWE, valueExpression: { language: 'text/fhirpath', expression: "'abc'" } }] }));
    expect(run(xml, { d: day('2020-01-01') })).toBe(false);
  });
  it('takes the types from the file: a choice from a contained value set is text there', () => {
    const q = withOther({ type: 'choice', answerValueSet: '#vs' }, [date, { question: 'n', operator: '=', answerCoding: { code: 'x' } }]);
    expect(run(fromFHIR(q), { d: day('2020-01-01'), n: { valueString: 'x' } })).toBe(true);
  });
  it('says so when rules are written that cannot be read back', () => {
    const issues = [];
    fromFHIR(withOther({ type: 'string' }, [date, { question: 'n', operator: '>', answerString: 'b' }]), { issues });
    expect(issues.map((i) => i.message).join(' ')).toContain('cannot read them back');
  });
  it('writes an imported condition in another language back when the added rule cannot be said', () => {
    const file = fromFHIR(withOther({}, [other])).replace('Context="XPath">not((I.n &gt; 5))', 'Context="Python">n &gt; 5');
    const imported = toFHIR(parseOdm(file));
    find(imported.item, 'I.a').enableWhen = [{ question: 'I.n', operator: '=', answerQuantity: { value: 1 } }];
    const issues = [];
    const xml = fromFHIR(imported, { issues });
    expect(xml).toContain('Context="Python">n &gt; 5');
    expect(issues.map((i) => i.message).join(' ')).not.toMatch(/only the|cannot be joined/);
  });
  it('does not give an imported condition\'s name to rules that leave it out', () => {
    const file = fromFHIR(withOther({}, [other])).replace('Context="XPath">not((I.n &gt; 5))', 'Context="Python">n &gt; 5').replace('Name="a not shown"', 'Name="Skip for men"');
    const imported = toFHIR(parseOdm(file));
    find(imported.item, 'I.a').enableWhen = [{ ...other, question: 'I.n' }];
    const xml = fromFHIR(imported);
    expect(xml).not.toContain('Skip for men');
  });
  it('keeps the imported date condition when the two have no language in common', () => {
    const imported = toFHIR(parseOdm(fromFHIR(withOther({ type: 'string' }, [date])).replace(/<FormalExpression Context="XPath">.*?<\/FormalExpression>/, '')));
    find(imported.item, 'I.a').enableWhen = [{ question: 'I.n', operator: '>', answerString: 'b' }];
    const issues = [];
    expect(fromFHIR(imported, { issues })).toContain('Context="FHIRPath"');
    expect(issues.map((i) => i.message).join(' ')).toContain('show-when rules cannot be joined');
  });
  it('sees that a group nested in a repeat has left it in the file', () => {
    const q = form('date', [date]);
    const [d] = q.item[0].item;
    q.item = [{ linkId: 'r', type: 'group', repeats: true, text: 'R', item: [d, { linkId: 'inner', type: 'group', text: 'I', item: [{ linkId: 'z', type: 'string', text: 'Z' }], enableWhen: [date] }] }];
    const issues = [];
    fromFHIR(q, { issues });
    expect(issues.some((i) => i.nodeId === 'inner' && /cannot read them back/.test(i.message))).toBe(true);
  });
});

describe('a rule ODM text cannot say', () => {
  it.each([
    ['an incomplete date', 'date', rule('=', 'answerDate', '2020-01')],
    ['a day that does not exist', 'date', rule('=', 'answerDate', '2020-02-30')],
    ['a date-time without seconds', 'dateTime', rule('=', 'answerDateTime', '2020-01-01T10:00')],
    ['an hour that does not exist', 'time', rule('=', 'answerTime', '24:00:00')],
    ['a time zone that does not exist', 'dateTime', rule('=', 'answerDateTime', '2020-01-01T10:00:00+99:00')],
    ['a rule without a value', 'date', { question: 'd', operator: '=' }],
    ['a text with both kinds of quotes', 'string', rule('=', 'answerString', `a'b"c`)],
    ['a time without seconds', 'time', rule('=', 'answerTime', '10:00')],
    ['a quantity', 'quantity', rule('=', 'answerQuantity', { value: 1 })],
  ])('%s is reported and leaves no empty condition behind', (_name, type, r) => {
    const issues = [];
    const xml = fromFHIR(form(type, [r]), { issues });
    expect(issues.some((i) => i.nodeId === 'a' && /show-when condition has no ODM form .*a value ODM text cannot say: a quantity/.test(i.message))).toBe(true);
    expect(xml).not.toContain('ConditionDef');
    expect(xml).not.toContain('CollectionExceptionConditionOID');
    expect(validateOdm(parseOdm(xml))).toEqual([]);
  });
  it('keeps the imported condition when a rule added to it cannot be said', () => {
    const q = form('integer', [rule('>', 'answerInteger', 5)]);
    const imported = toFHIR(parseOdm(fromFHIR(q)));
    find(imported.item, 'I.a').enableWhen = [{ question: 'I.d', operator: '=', answerQuantity: { value: 1 } }];
    const xml = fromFHIR(imported);
    expect(xml).toContain('<FormalExpression Context="XPath">not((I.d &gt; 5))</FormalExpression>');
    expect(xml).toContain('CollectionExceptionConditionOID');
  });
});

describe('what the review found', () => {
  const two = (items) => ({ resourceType: 'Questionnaire', status: 'draft', title: 'T', item: [{ linkId: 'g', type: 'group', text: 'G', item: items }] });
  const messages = (q) => { const issues = []; fromFHIR(q, { issues }); return issues.map((i) => i.message).join(' '); };
  const imported = (xpath) => toFHIR(parseOdm(fromFHIR(two([
    { linkId: 'n', type: 'integer', text: 'N' }, { linkId: 'd', type: 'date', text: 'D' }, { linkId: 'q', type: 'quantity', text: 'Q' }, { linkId: 'a', type: 'string', text: 'A', enableWhen: [{ question: 'n', operator: '>', answerInteger: 0 }] },
  ])).replace(/<FormalExpression Context="XPath">[^<]*</, `<FormalExpression Context="XPath">${xpath}<`)));

  it.each([['=', [false, true, false]], ['!=', [true, false, true]]])('a yes/no "%s" rule holds after reading it back, alone and beside a date rule', (operator, expected) => {
    expect(shown(form('boolean', [rule(operator, 'answerBoolean', true)]), 'valueBoolean', [undefined, true, false])).toEqual(expected);
    const q = two([{ linkId: 'd', type: 'boolean', text: 'D' }, { linkId: 'e', type: 'date', text: 'E' }, { linkId: 'a', type: 'string', text: 'A', enableBehavior: 'all', enableWhen: [rule(operator, 'answerBoolean', true), { question: 'e', operator: 'exists', answerBoolean: true }, { question: 'e', operator: '>', answerDate: '2020-01-01' }] }]);
    expect(messages(q)).not.toContain('cannot read them back');
  });

  it('compares two yes/no answers, and still not one with another word or a text', () => {
    const typeOf = (n) => ({ a: { type: 'boolean' }, b: { type: 'boolean' }, t: { type: 'string' } })[n];
    const path = (e) => toFhirPath(parseExpr(e), { typeOf, repeatChain: [] });
    expect(path('${a} = ${b}')).toContain('valueBoolean = ');
    expect(path('${a} != false()')).toContain('= false, false, true)');
    expect(path("${a} = 'maybe'")).toBeNull();
    expect(path('${a} = ${t}')).toBeNull();
  });

  it.each([['=', [false, true, false]], ['!=', [true, false, true]]])('a "%s" rule on a url reads the url answer', (operator, expected) => {
    expect(shown(form('url', [rule(operator, 'answerString', 'http://a.example')]), 'valueUri', [undefined, 'http://a.example', 'http://b.example'])).toEqual(expected);
  });

  it('reads the url answer in selected() too', () => {
    const typeOf = () => ({ type: 'url', uri: true });
    expect(toFhirPath(parseExpr("selected(${u}, 'x')"), { typeOf, repeatChain: [] })).toContain('.valueUri.split(');
  });

  it.each([
    ['plain options', 'c', { type: 'choice', answerOption: [{ valueString: 'x' }] }, "answer.valueString = 'x'"],
    ['a quantity, under a name with an apostrophe', "it's", { type: 'quantity' }, 'answer.valueQuantity.value > 1'],
  ])('joins an expression that reads %s, in XPath only: its type is another one in the file', (_, linkId, more, tail) => {
    const expression = `%resource.repeat(item).where(linkId='${quotedId(linkId)}').${tail}`;
    const q = two([{ linkId, text: 'C', ...more }, { linkId: 'n', type: 'integer', text: 'N' },
      { linkId: 'a', type: 'string', text: 'A', enableWhen: [{ question: 'n', operator: '>', answerInteger: 5 }], extension: [{ url: 'http://hl7.org/fhir/uv/sdc/StructureDefinition/sdc-questionnaire-enableWhenExpression', valueExpression: { language: 'text/fhirpath', expression } }] }]);
    expect(messages(q)).not.toContain('cannot be joined');
    const xml = fromFHIR(q);
    expect(xml).toContain(' or not((I.n &gt; 5))');
    expect(xml).not.toContain('Context="FHIRPath"');
  });

  it('joins an expression over an integer question that offers options', () => {
    const q = two([{ linkId: 'c', type: 'integer', text: 'C', answerOption: [{ valueInteger: 1 }] }, { linkId: 'n', type: 'integer', text: 'N' },
      { linkId: 'a', type: 'string', text: 'A', enableWhen: [{ question: 'n', operator: '>', answerInteger: 5 }], extension: [{ url: 'http://hl7.org/fhir/uv/sdc/StructureDefinition/sdc-questionnaire-enableWhenExpression', valueExpression: { language: 'text/fhirpath', expression: "%resource.repeat(item).where(linkId='c').answer.valueInteger > 0" } }] }]);
    expect(messages(q)).not.toContain('cannot be joined');
  });

  it('keeps an imported condition in XPath when the date rules added to it cannot be written', () => {
    const q = imported('I.n &gt; 5');
    find(q.item, 'I.a').enableWhen = [{ question: 'I.d', operator: '>', answerDate: '2020-01-01' }, { question: 'I.q', operator: '>', answerQuantity: { value: 1 } }];
    const xml = fromFHIR(q);
    expect(xml).toContain('<FormalExpression Context="XPath">');
    expect(xml).not.toContain('<FormalExpression Context="FHIRPath">');
  });
});
