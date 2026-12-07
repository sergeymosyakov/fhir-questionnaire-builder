// The item extension classes: each reads its extension onto a node and writes it back; the registry orders them and knows which to pass through.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import { itemExtensions, optionExtensions } from '../js/fhir/item-extensions/index.js';
import { itemInvariants } from '../js/fhir/invariants/index.js';
import { FHIR } from '../js/fhir/urls/fhir.js';
import { ITEM_ANSWER_CONSTRAINT_EXTENSION_URL, ITEM_DISABLED_DISPLAY_EXTENSION_URL } from '../js/fhir/format-registry.js';
import { validateTree } from '../js/fhir/validate.js';

const leaf = (itemType, extra = {}) => ({ type: 'item', itemType, children: [], ...extra });
const group = (extra = {}) => ({ type: 'group', children: [], ...extra });
const read = (extension, node, fhirItem = {}) => { itemExtensions.read({ ...fhirItem, extension }, node); return node; };
const urls = (node) => itemExtensions.write(node).extension.map((e) => e.url);

describe('every extension file is registered', () => {
  it('index.js imports each class file', () => {
    const index = fs.readFileSync('js/fhir/item-extensions/index.js', 'utf8');
    const files = fs.readdirSync('js/fhir/item-extensions').filter((f) => f.endsWith('.js') && !['index.js', 'item-extension.js', 'expression-extension.js', 'bound-extension.js'].includes(f));
    expect(files.filter((f) => !index.includes(`'./${f}'`))).toEqual([]);
  });
  it('the same for the answer option extensions and the invariants', () => {
    for (const [dir, base] of [['js/fhir/item-extensions/options', 'option-extension.js'], ['js/fhir/invariants', 'item-invariant.js']]) {
      const index = fs.readFileSync(`${dir}/index.js`, 'utf8');
      const files = fs.readdirSync(dir).filter((f) => f.endsWith('.js') && f !== 'index.js' && f !== base);
      expect(files.filter((f) => !index.includes(`'./${f}'`))).toEqual([]);
    }
  });
});

describe('reading and writing one extension', () => {
  const cases = [
    ['minLength', leaf('text'), { url: FHIR.minLength, valueInteger: 3 }, { _minLength: 3 }],
    ['regex', leaf('text'), { url: FHIR.regex, valueString: '^a$' }, { _regex: '^a$' }],
    ['maxDecimalPlaces', leaf('decimal'), { url: FHIR.maxDecimalPlaces, valueInteger: 2 }, { _maxDecimalPlaces: 2 }],
    ['columnCount', leaf('select'), { url: FHIR.columnCount, valuePositiveInt: 3 }, { _columnCount: 3 }],
    ['hidden', leaf('text'), { url: FHIR.hidden, valueBoolean: true }, { _hidden: true }],
    ['usageMode', leaf('text'), { url: FHIR.usageMode, valueCode: 'capture' }, { _usageMode: 'capture' }],
    ['calculatedExpression', leaf('integer'), { url: FHIR.calculatedExpression, valueExpression: { language: 'text/fhirpath', expression: '1 + 1' } }, { _calculatedExpr: '1 + 1' }],
    ['designNote', leaf('text'), { url: FHIR.designNote, valueMarkdown: 'note' }, { _designNote: 'note' }],
    ['itemControl', leaf('text'), { url: FHIR.itemControl, valueCodeableConcept: { coding: [{ system: FHIR.itemControlCS, code: 'slider' }] } }, { _itemControl: 'slider' }],
    ['unit', leaf('decimal'), { url: FHIR.unit, valueCoding: { system: 'http://unitsofmeasure.org', code: 'kg' } }, { quantityUnit: 'kg' }],
    ['mimeType', leaf('attachment'), { url: FHIR.mimeType, valueCode: 'image/png' }, { _mimeTypes: ['image/png'] }],
  ];
  it.each(cases)('%s reads onto the node and writes the same entry back', (_name, node, entry, props) => {
    const before = { ...node };
    read([entry], node);
    expect(node).toMatchObject(props);
    expect(itemExtensions.write(node).extension).toEqual([entry]);
    expect(Object.keys(props).every((k) => !(k in before))).toBe(true);
  });
});

describe('where an extension applies', () => {
  it('a group reads the extensions that make sense on a group and drops the others', () => {
    const g = read([{ url: FHIR.collapsible, valueCode: 'default-open' }, { url: FHIR.regex, valueString: '^a$' }, { url: FHIR.hidden, valueBoolean: true }], group());
    expect(g._collapsible).toBe('default-open');
    expect(g._hidden).toBe(true);
    expect(g._regex).toBeUndefined();
  });
  it('a display category is read from a display item and a group, not from a question', () => {
    const entry = { url: FHIR.displayCategory, valueCodeableConcept: { coding: [{ code: 'help' }] } };
    expect(read([entry], leaf('display'))._displayCategory).toBe('help');
    expect(read([entry], group())._displayCategory).toBe('help');
    expect(read([entry], leaf('text'))._displayCategory).toBeUndefined();
  });
  it('the unit is read for numbers and quantities, and written for numbers only', () => {
    expect(urls(leaf('quantity', { quantityUnit: 'kg' }))).toEqual([FHIR.unitOption]);
    expect(urls(leaf('decimal', { quantityUnit: 'kg' }))).toEqual([FHIR.unit]);
  });
  it('minOccurs is written only for a required repeating item', () => {
    expect(urls(leaf('text', { repeats: true, _minOccurs: 1 }))).toEqual([]);
    expect(urls(leaf('text', { repeats: true, _minOccurs: 1, mandatory: true }))).toEqual([FHIR.minOccurs]);
  });
  it('a constraint on a group with an "any child" rule is written for the rule', () => {
    const g = group({ logicWithParent: 'OR', children: [{ id: 'a' }, { id: 'b' }] });
    const [rule] = itemExtensions.write(g).extension;
    expect(rule.url).toBe(FHIR.constraint);
    expect(JSON.stringify(rule)).toContain("linkId='a'");
    expect(read([rule], group()).logicWithParent).toBe('OR');
  });
});

describe('older URLs and repeated entries', () => {
  it('reads the older URL an extension used to have, and writes the current one', () => {
    expect(read([{ url: FHIR.entryFormatSdc, valueString: 'dd/mm' }], leaf('text'))._entryFormat).toBe('dd/mm');
    expect(read([{ url: FHIR.hiddenSdc, valueBoolean: true }], leaf('text'))._hidden).toBe(true);
    expect(read([{ url: FHIR.preferredTerminologyServerSdc, valueUrl: 'http://tx' }], leaf('text'))._preferredTermServer).toBe('http://tx');
    expect(urls(leaf('text', { _entryFormat: 'x', _hidden: true, _preferredTermServer: 'http://tx' }))).toEqual([FHIR.entryFormat, FHIR.hidden, FHIR.preferredTerminologyServer]);
  });
  it('a single-valued extension takes the first entry, a repeating one takes them all', () => {
    const node = read([{ url: FHIR.regex, valueString: 'first' }, { url: FHIR.regex, valueString: 'second' }, { url: FHIR.mimeType, valueCode: 'a/b' }, { url: FHIR.mimeType, valueCode: 'c/d' }], leaf('attachment'));
    expect(node._regex).toBe('first');
    expect(node._mimeTypes).toEqual(['a/b', 'c/d']);
  });
  it('the builder-private answerConstraint and disabledDisplay are read for a question, not a group', () => {
    const entries = [{ url: ITEM_ANSWER_CONSTRAINT_EXTENSION_URL, valueCode: 'optionsOnly' }, { url: ITEM_DISABLED_DISPLAY_EXTENSION_URL, valueCode: 'protected' }];
    expect(read(entries, leaf('select'))).toMatchObject({ _answerConstraint: 'optionsOnly', _disabledDisplay: 'protected' });
    expect(read(entries, group())._answerConstraint).toBeUndefined();
    expect(urls(leaf('select', { _answerConstraint: 'optionsOnly' }))).toEqual([]); // written natively; the version moves it
  });
});

describe('the order extensions are written in', () => {
  it('follows the registration order, so the output stays the same', () => {
    const node = leaf('integer', { _baseType: 'x', _calculatedExpr: '1', _minLength: 1, _hidden: true, _sliderStep: 1, _maxDecimalPlaces: 0 });
    expect(urls(node)).toEqual([FHIR.baseType, FHIR.calculatedExpression, FHIR.minLength, FHIR.hidden, FHIR.maxDecimalPlaces, FHIR.sliderStepValue]);
  });
  it('the rendering extensions go on item.text', () => {
    const out = itemExtensions.write(leaf('text', { _renderStyle: 'color: red', _renderMarkdown: '**a**' }));
    expect(out.extension).toEqual([]);
    expect(out._text.map((e) => e.url)).toEqual([FHIR.renderingStyle, FHIR.renderingMarkdown]);
  });
});

describe('what stays in pass-through', () => {
  it('an extension nobody knows', () => expect(itemExtensions.isPassThrough({ url: 'http://x/y' }, {})).toBe(true));
  it('an itemWeight on the item itself (it belongs on an answer option) is kept, not dropped', () => expect(itemExtensions.isPassThrough({ url: FHIR.itemWeight, valueDecimal: 1 }, {})).toBe(true));
  it('a known extension the importer takes', () => expect(itemExtensions.isPassThrough({ url: FHIR.regex, valueString: 'a' }, {})).toBe(false));
  it('a known extension in a shape the importer does not take', () => {
    expect(itemExtensions.isPassThrough({ url: FHIR.shortText, valueCode: 'x' }, {})).toBe(true);
    expect(itemExtensions.isPassThrough({ url: FHIR.minValue, valueString: 'x' }, { type: 'string' })).toBe(true);
    expect(itemExtensions.isPassThrough({ url: FHIR.minValue, valueDate: '2020-01-01' }, { type: 'date' })).toBe(false);
  });
  it('a date bound keeps its value key', () => {
    const node = read([{ url: FHIR.maxValue, valueDate: '2030-01-01' }], leaf('date'), { type: 'date' });
    expect(itemExtensions.write(node).extension).toEqual([{ url: FHIR.maxValue, valueDate: '2030-01-01' }]);
  });
});

describe('answer option extensions', () => {
  const item = { answerOption: [
    { valueCoding: { code: 'a', display: 'A', extension: [{ url: FHIR.itemWeight, valueDecimal: 2 }] }, extension: [{ url: FHIR.ordinalValue, valueDecimal: 1 }, { url: FHIR.optionPrefix, valueString: 'A.' }, { url: FHIR.optionExclusive, valueBoolean: true }] },
    { valueCoding: { code: 'b' }, extension: [{ url: FHIR.answerMediaLegacy, valueAttachment: { url: 'u' } }] },
  ] };
  it('reads each into a map keyed by the option code', () => {
    const node = {};
    optionExtensions.read(item, node);
    expect(node).toEqual({ _optionOrdinals: { a: 1 }, _optionPrefixes: { a: 'A.' }, _optionExclusives: { a: true }, _optionWeights: { a: 2 }, _answerMedias: { b: { url: 'u' } } });
  });
  it('writes them in a fixed order and says which URLs it manages', () => {
    const node = { _optionOrdinals: { a: 1 }, _optionPrefixes: { a: 'A.' }, _optionExclusives: { a: true }, _optionWeights: { a: 2 }, _answerMedias: { a: { url: 'u' } } };
    expect(optionExtensions.write(node, 'a').map((e) => e.url)).toEqual([FHIR.ordinalValue, FHIR.optionPrefix, FHIR.optionExclusive, FHIR.itemWeight, FHIR.answerMedia]);
    expect(optionExtensions.manages(FHIR.answerMediaLegacy)).toBe(true);
    expect(optionExtensions.manages('http://x/y')).toBe(false);
  });
});

describe('R4 invariants', () => {
  const display = { type: 'item', itemType: 'display' };
  it('forbid what the export leaves out and report the same', () => {
    const node = { ...display, _codes: [{ code: '1' }], mandatory: true, repeats: true, _readOnly: true, _helpText: 'h' };
    for (const field of ['code', 'required', 'repeats', 'readOnly', 'helpText']) expect(itemInvariants.forbids(node, field)).toBe(true);
    expect(itemInvariants.issues(node)).toHaveLength(5);
  });
  it('leave a question alone', () => {
    const node = leaf('text', { _codes: [{ code: '1' }], mandatory: true, _readOnly: true, _maxLength: 5 });
    expect(itemInvariants.issues(node)).toEqual([]);
  });
  it('allow maxLength on an open-choice shown as a list, forbid it on a date', () => {
    expect(itemInvariants.forbids(leaf('radio', { _fhirOpenChoice: true, _maxLength: 5 }), 'maxLength')).toBe(false);
    expect(itemInvariants.forbids(leaf('date', { _maxLength: 5 }), 'maxLength')).toBe(true);
  });
  it('make an answerValueSet on a checkbox an error', () => {
    const [issue] = itemInvariants.issues(leaf('checkbox', { _answerValueSet: 'http://vs' }));
    expect(issue.severity).toBe('error');
    expect(issue.message).toContain('que-5');
  });
});

describe('the validator uses the same invariants', () => {
  const issues = (node) => validateTree([{ id: 'q', type: 'item', title: 'Q', ...node }], {}).map((i) => i.message);
  it('does not warn about maxLength on an open-choice shown as a list (the export keeps it)', () => {
    expect(issues({ itemType: 'radio', _fhirOpenChoice: true, _maxLength: 5 }).some((m) => m.includes('que-10'))).toBe(false);
  });
  it('warns about maxLength on a date and says the same thing the export does', () => {
    expect(issues({ itemType: 'date', _maxLength: 5 }).some((m) => m.includes('que-10'))).toBe(true);
  });
  it('warns about minOccurs without required through the extension', () => {
    expect(issues({ itemType: 'text', repeats: true, _minOccurs: 1 }).some((m) => m.includes('questionnaire-minOccurs'))).toBe(true);
  });
});
