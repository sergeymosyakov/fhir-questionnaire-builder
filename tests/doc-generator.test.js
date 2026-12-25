// ── Unit tests: generateQuestionnaireDoc() documentation model builder ────────
import { describe, it, expect, vi, beforeAll } from 'vitest';

// generateQuestionnaireDoc() delegates to validateTree(), which calls
// window.fhirpath for FHIRPath syntax checks — stub so the module loads in Node.
beforeAll(() => {
  globalThis.window = { fhirpath: { compile: vi.fn() } };
});

const { generateQuestionnaireDoc, DOC_LEGEND, buildItemTree } = await import('../js/fhir/doc-generator.js');
const { COPYRIGHT_HTML } = await import('../js/core/copyright.js');
const { parseOptions } = await import('../js/utils.js');
const { loadFhirpath } = await import('./helpers/fhirpath-node.js');
const fp = loadFhirpath();

// `options` shorthand ("code=label,...") is converted to _rawAnswerOptions —
// the only field the production code reads.
const makeItem = (overrides = {}) => {
  const item = {
    id: 'q1', type: 'item', title: 'Question 1',
    itemType: 'text', options: '', mandatory: false, repeats: false,
    enableWhen: [], enableBehavior: 'all', enableWhenExpression: '',
    constraint: [], children: [],
    ...overrides,
  };
  if (!item._rawAnswerOptions && item.options) {
    item._rawAnswerOptions = parseOptions(item.options).map(({ code, display }) => ({ valueCoding: { code, display } }));
  }
  delete item.options;
  return item;
};

const baseDeps = (tree, extra = {}) => ({
  tree, questMeta: { title: 'Demo', status: 'draft' }, values: {}, variables: [], translations: {},
  ...extra,
});

describe('generateQuestionnaireDoc — empty tree', () => {
  it('returns an empty item list with no validation/audit issues', () => {
    const doc = generateQuestionnaireDoc(baseDeps([]));
    expect(doc.items).toEqual([]);
    expect(doc.validation).toEqual([]);
    expect(doc.audit).toEqual([]);
  });

  it('includes the legend and the shared copyright notice', () => {
    const doc = generateQuestionnaireDoc(baseDeps([]));
    expect(doc.legend).toBe(DOC_LEGEND);
    expect(doc.copyrightHtml).toBe(COPYRIGHT_HTML);
  });

  it('legend documents the Group/Question badges (one per line), translation, and appearance notations', () => {
    const labels = DOC_LEGEND.map(l => l.label);
    expect(labels).toContain('Group');
    expect(labels).toContain('Question');
    expect(labels).toContain('Translation');
    expect(labels).toContain('Appearance');
  });
});

describe('generateQuestionnaireDoc — variables & contained resources', () => {
  it('defaults to empty arrays when not supplied', () => {
    const doc = generateQuestionnaireDoc(baseDeps([]));
    expect(doc.variables).toEqual([]);
    expect(doc.contained).toEqual([]);
  });

  it('passes through the questionnaire-level variables and contained resources verbatim', () => {
    const variables = [{ name: 'age', expression: '%patient.birthDate' }];
    const contained = [{ resourceType: 'ValueSet', id: 'vs1', status: 'active' }];
    const doc = generateQuestionnaireDoc(baseDeps([], { variables, contained }));
    expect(doc.variables).toEqual(variables);
    expect(doc.contained).toEqual(contained);
  });
});

describe('generateQuestionnaireDoc — answerValueSet', () => {
  it('is null when the item has no answerValueSet', () => {
    const doc = generateQuestionnaireDoc(baseDeps([makeItem()]));
    expect(doc.items[0].answerSource.valueSet).toBeNull();
  });

  it('describes an external URL reference as non-local', () => {
    const item = makeItem({ _answerValueSet: 'http://example.org/fhir/ValueSet/smoking-status' });
    const doc = generateQuestionnaireDoc(baseDeps([item]));
    expect(doc.items[0].answerSource.valueSet).toEqual({ ref: 'http://example.org/fhir/ValueSet/smoking-status', local: false });
  });

  it('resolves a local #contained reference by name/title', () => {
    const item = makeItem({ _answerValueSet: '#ussg-fhh' });
    const contained = [{ resourceType: 'ValueSet', id: 'ussg-fhh', title: 'USSG Family Health History' }];
    const doc = generateQuestionnaireDoc(baseDeps([item], { contained }));
    expect(doc.items[0].answerSource.valueSet).toEqual({
      ref: '#ussg-fhh', local: true, id: 'ussg-fhh', name: 'USSG Family Health History', found: true,
    });
  });

  it('flags a local reference that has no matching contained resource', () => {
    const item = makeItem({ _answerValueSet: '#missing' });
    const doc = generateQuestionnaireDoc(baseDeps([item], { contained: [] }));
    expect(doc.items[0].answerSource.valueSet).toEqual({ ref: '#missing', local: true, id: 'missing', name: null, found: false });
  });
});

describe('generateQuestionnaireDoc — answerExpression & candidateExpression', () => {
  it('are null when absent', () => {
    const doc = generateQuestionnaireDoc(baseDeps([makeItem()]));
    expect(doc.items[0].answerSource.expression).toBeNull();
    expect(doc.items[0].answerSource.candidate).toBeNull();
  });

  it('carry the raw FHIRPath as code, same {tree,code} shape as calculated/initial', () => {
    const item = makeItem({ _answerExpression: '%resource.descendants()', _candidateExpression: '%context.repeat(item)' });
    const doc = generateQuestionnaireDoc(baseDeps([item]));
    const { expression, candidate } = doc.items[0].answerSource;
    expect(expression.code).toBe('%resource.descendants()');
    expect(candidate.code).toBe('%context.repeat(item)');
  });
});

describe('generateQuestionnaireDoc — media attachments', () => {
  it('itemMedia is null when absent, passed through verbatim when present', () => {
    const attachment = { contentType: 'image/png', url: 'https://example.org/x.png', title: 'Diagram' };
    const doc = generateQuestionnaireDoc(baseDeps([makeItem({ _itemMedia: attachment })]));
    expect(doc.items[0].itemMedia).toEqual(attachment);
    expect(generateQuestionnaireDoc(baseDeps([makeItem()])).items[0].itemMedia).toBeNull();
  });

  it('attaches per-option answerMedia by option code, null when absent', () => {
    const media = { contentType: 'image/png', url: 'https://example.org/y.png' };
    const item = makeItem({ options: 'y=Yes,n=No', _answerMedias: { y: media } });
    const doc = generateQuestionnaireDoc(baseDeps([item]));
    const opts = doc.items[0].options;
    expect(opts.find(o => o.code === 'y').answerMedia).toEqual(media);
    expect(opts.find(o => o.code === 'n').answerMedia).toBeNull();
  });
});

describe('generateQuestionnaireDoc — extended item properties', () => {
  it('default to null/false/empty when the underlying node property is absent', () => {
    const doc = generateQuestionnaireDoc(baseDeps([makeItem()]));
    const e = doc.items[0];
    expect(e.shortText).toBeNull();
    expect(e.entryFormat).toBeNull();
    expect(e.columnCount).toBeNull();
    expect(e.choiceColumns).toBeNull();
    expect(e.collapsible).toBeNull();
    expect(e.openLabel).toBeNull();
    expect(e.isSubject).toBe(false);
    expect(e.observationExtract).toBeNull();
    expect(e.maxLength).toBeNull();
    expect(e.maxDecimalPlaces).toBeNull();
    expect(e.answerConstraint).toBeNull();
    expect(e.codes).toBeNull();
    expect(e.disabledDisplay).toBeNull();
    expect(e.designNote).toBeNull();
    expect(e.itemControl).toBeNull();
    expect(e.initialValue).toBeNull();
    expect(e.choiceOrientation).toBeNull();
    expect(e.displayCategory).toBeNull();
    expect(e.usageMode).toBeNull();
    expect(e.signatureRequired).toBeNull();
    expect(e.definition).toBeNull();
    expect(e.baseType).toBeNull();
    expect(e.fhirType).toBeNull();
    expect(e.minValue).toBeNull();
    expect(e.maxValue).toBeNull();
    expect(e.sliderStep).toBeNull();
    expect(e.supportLinks).toBeNull();
    expect(e.maxFileSizeMB).toBeNull();
    expect(e.mimeTypes).toBeNull();
    expect(e.referenceResourceType).toBeNull();
    expect(e.referenceProfiles).toBeNull();
    expect(e.referenceFilter).toBeNull();
    expect(e.unit).toBeNull();
    expect(e.unitOptions).toBeNull();
    expect(e.unitValueSet).toBeNull();
    expect(e.regex).toBeNull();
    expect(e.preferredTermServer).toBeNull();
    expect(e.unknownExtensionCount).toBeNull();
  });

  it('surface each property verbatim from the node when present', () => {
    const item = makeItem({
      _shortText: 'BMI', _entryFormat: 'MM/DD/YYYY', _columnCount: 2,
      _choiceColumns: [{ path: 'code', label: 'Code' }],
      _collapsible: 'default-closed', _openLabel: 'Other, please specify',
      _isSubject: true, _observationExtract: false,
      _maxLength: 100, _maxDecimalPlaces: 2, _answerConstraint: 'optionsOrString',
      _codes: [{ system: 'http://loinc.org', code: '12345-6', display: 'Test code' }],
      _disabledDisplay: 'protected', _designNote: 'Ask gently — sensitive topic', _itemControl: 'autocomplete',
    });
    const doc = generateQuestionnaireDoc(baseDeps([item]));
    const e = doc.items[0];
    expect(e.shortText).toBe('BMI');
    expect(e.entryFormat).toBe('MM/DD/YYYY');
    expect(e.columnCount).toBe(2);
    expect(e.choiceColumns).toEqual([{ path: 'code', label: 'Code' }]);
    expect(e.collapsible).toBe('default-closed');
    expect(e.openLabel).toBe('Other, please specify');
    expect(e.isSubject).toBe(true);
    expect(e.observationExtract).toBe(false);
    expect(e.maxLength).toBe(100);
    expect(e.maxDecimalPlaces).toBe(2);
    expect(e.answerConstraint).toBe('optionsOrString');
    expect(e.codes).toEqual([{ system: 'http://loinc.org', code: '12345-6', display: 'Test code' }]);
    expect(e.disabledDisplay).toBe('protected');
    expect(e.designNote).toBe('Ask gently — sensitive topic');
    expect(e.itemControl).toBe('autocomplete');
  });

  it('keeps observationExtract tri-state: true is distinct from "not set" (null)', () => {
    const doc = generateQuestionnaireDoc(baseDeps([makeItem({ _observationExtract: true })]));
    expect(doc.items[0].observationExtract).toBe(true);
  });

  it('surfaces answer-type layout and numeric/slider constraints verbatim', () => {
    const item = makeItem({
      _choiceOrientation: 'horizontal', _displayCategory: 'instructions',
      _minValue: 1, _maxValue: 10, _sliderStep: 1,
    });
    const doc = generateQuestionnaireDoc(baseDeps([item]));
    const e = doc.items[0];
    expect(e.choiceOrientation).toBe('horizontal');
    expect(e.displayCategory).toBe('instructions');
    expect(e.minValue).toBe(1);
    expect(e.maxValue).toBe(10);
    expect(e.sliderStep).toBe(1);
  });

  it('surfaces support link URLs, attachment constraints, states, and definition binding', () => {
    const item = makeItem({
      _supportLinks: ['https://example.org/help'],
      _maxFileSizeMB: 5, _mimeTypes: ['image/png', 'application/pdf'],
      _usageMode: 'capture-display',
      _signatureRequired: [{ system: 'urn:iso-astm:E1762-95:2013', code: '1.2.840.10065.1.12.1.1', display: 'Author' }],
      _definition: 'http://hl7.org/fhir/StructureDefinition/Patient#Patient.birthDate',
      _baseType: 'Patient', _fhirType: 'date',
    });
    const doc = generateQuestionnaireDoc(baseDeps([item]));
    const e = doc.items[0];
    expect(e.supportLinks).toEqual(['https://example.org/help']);
    expect(e.maxFileSizeMB).toBe(5);
    expect(e.mimeTypes).toEqual(['image/png', 'application/pdf']);
    expect(e.usageMode).toBe('capture-display');
    expect(e.signatureRequired).toEqual([{ system: 'urn:iso-astm:E1762-95:2013', code: '1.2.840.10065.1.12.1.1', display: 'Author' }]);
    expect(e.definition).toBe('http://hl7.org/fhir/StructureDefinition/Patient#Patient.birthDate');
    expect(e.baseType).toBe('Patient');
    expect(e.fhirType).toBe('date');
  });

  it('surfaces reference/quantity item config, regex, and per-item terminology server', () => {
    const item = makeItem({
      itemType: 'reference', referenceResource: 'Practitioner',
      _referenceProfiles: ['http://example.org/fhir/StructureDefinition/my-practitioner'],
      _referenceFilter: 'active=true',
      quantityUnit: 'kg', _unitOptions: [{ system: 'http://unitsofmeasure.org', code: 'kg', display: 'kg' }],
      _unitValueSet: 'http://example.org/fhir/ValueSet/weight-units',
      _regex: '^[A-Z]{2}\\d{4}$',
      _preferredTermServer: 'https://tx.example.org/fhir',
    });
    const doc = generateQuestionnaireDoc(baseDeps([item]));
    const e = doc.items[0];
    expect(e.referenceResourceType).toBe('Practitioner');
    expect(e.referenceProfiles).toEqual(['http://example.org/fhir/StructureDefinition/my-practitioner']);
    expect(e.referenceFilter).toBe('active=true');
    expect(e.unit).toBe('kg');
    expect(e.unitOptions).toEqual([{ system: 'http://unitsofmeasure.org', code: 'kg', display: 'kg' }]);
    expect(e.unitValueSet).toBe('http://example.org/fhir/ValueSet/weight-units');
    expect(e.regex).toBe('^[A-Z]{2}\\d{4}$');
    expect(e.preferredTermServer).toBe('https://tx.example.org/fhir');
  });

  it('counts preserved unknown extensions, and omits the count when none exist', () => {
    const withUnknown = makeItem({ _unknownExtensions: [{ url: 'http://example.org/custom', valueString: 'x' }] });
    const doc = generateQuestionnaireDoc(baseDeps([withUnknown]));
    expect(doc.items[0].unknownExtensionCount).toBe(1);
    expect(generateQuestionnaireDoc(baseDeps([makeItem()])).items[0].unknownExtensionCount).toBeNull();
  });

  it('flags the initially-selected answer option, and only that one', () => {
    const item = makeItem({ options: 'y=Yes,n=No', _initialSelected: 'y' });
    const doc = generateQuestionnaireDoc(baseDeps([item]));
    const opts = doc.items[0].options;
    expect(opts.find(o => o.code === 'y').initialSelected).toBe(true);
    expect(opts.find(o => o.code === 'n').initialSelected).toBe(false);
  });
});

describe('generateQuestionnaireDoc — Hidden flag', () => {
  it('adds the Hidden icon to flags and documents it in the legend', () => {
    const doc = generateQuestionnaireDoc(baseDeps([makeItem({ _hidden: true })]));
    expect(doc.items[0].flags).toContain('\uD83D\uDE48');
    expect(DOC_LEGEND.map(l => l.label)).toContain('Hidden');
  });

  it('omits the icon when the item is not hidden', () => {
    const doc = generateQuestionnaireDoc(baseDeps([makeItem()]));
    expect(doc.items[0].flags).not.toContain('\uD83D\uDE48');
  });
});

describe('generateQuestionnaireDoc — initialValue (fixed, non-expression)', () => {
  it('is null when absent', () => {
    const doc = generateQuestionnaireDoc(baseDeps([makeItem()]));
    expect(doc.items[0].initialValue).toBeNull();
  });

  it('formats a boolean initial value as Yes/No', () => {
    const doc = generateQuestionnaireDoc(baseDeps([makeItem({ _initialValue: true })]));
    expect(doc.items[0].initialValue).toEqual(['Yes']);
  });

  it('formats a Quantity-shaped initial value as "value unit"', () => {
    const doc = generateQuestionnaireDoc(baseDeps([makeItem({ _initialValue: { value: '5', unit: 'kg' } })]));
    expect(doc.items[0].initialValue).toEqual(['5 kg']);
  });

  it('formats a Reference-shaped initial value as the reference string', () => {
    const doc = generateQuestionnaireDoc(baseDeps([makeItem({ _initialValue: { reference: 'Patient/123' } })]));
    expect(doc.items[0].initialValue).toEqual(['Patient/123']);
  });

  it('formats multiple initial values (repeating item) as one entry per value', () => {
    const doc = generateQuestionnaireDoc(baseDeps([makeItem({ _initialValues: ['a', 'b'] })]));
    expect(doc.items[0].initialValue).toEqual(['a', 'b']);
  });
});

describe('generateQuestionnaireDoc — per-option ordinal/prefix/exclusive/weight', () => {
  it('default to null/false when absent', () => {
    const item = makeItem({ options: 'y=Yes,n=No' });
    const doc = generateQuestionnaireDoc(baseDeps([item]));
    for (const o of doc.items[0].options) {
      expect(o.ordinal).toBeNull();
      expect(o.prefix).toBeNull();
      expect(o.exclusive).toBe(false);
      expect(o.weight).toBeNull();
    }
  });

  it('are attached per-option by code when present', () => {
    const item = makeItem({
      options: 'y=Yes,n=No',
      _optionOrdinals: { y: 1 }, _optionPrefixes: { y: 'A.' }, _optionExclusives: { n: true }, _optionWeights: { y: 2.5 },
    });
    const doc = generateQuestionnaireDoc(baseDeps([item]));
    const [y, n] = doc.items[0].options;
    expect(y).toMatchObject({ ordinal: 1, prefix: 'A.', exclusive: false, weight: 2.5 });
    expect(n).toMatchObject({ ordinal: null, prefix: null, exclusive: true, weight: null });
  });
});

describe('generateQuestionnaireDoc — prefix', () => {
  it('is null when the item has no _prefix', () => {
    const doc = generateQuestionnaireDoc(baseDeps([makeItem()]));
    expect(doc.items[0].prefix).toBeNull();
  });

  it('surfaces node._prefix as entry.prefix', () => {
    const doc = generateQuestionnaireDoc(baseDeps([makeItem({ _prefix: '9.4' })]));
    expect(doc.items[0].prefix).toBe('9.4');
  });
});

describe('generateQuestionnaireDoc — cardinality', () => {
  it('non-mandatory, non-repeating item is 0..1', () => {
    const doc = generateQuestionnaireDoc(baseDeps([makeItem()]));
    expect(doc.items[0].cardinality).toBe('0..1');
  });

  it('mandatory item is 1..1', () => {
    const doc = generateQuestionnaireDoc(baseDeps([makeItem({ mandatory: true })]));
    expect(doc.items[0].cardinality).toBe('1..1');
  });

  it('repeating item with no maxOccurs is 0..*', () => {
    const doc = generateQuestionnaireDoc(baseDeps([makeItem({ repeats: true })]));
    expect(doc.items[0].cardinality).toBe('0..*');
  });

  it('mandatory + repeating with an explicit maxOccurs uses it', () => {
    const doc = generateQuestionnaireDoc(baseDeps([makeItem({ mandatory: true, repeats: true, _maxOccurs: 3 })]));
    expect(doc.items[0].cardinality).toBe('1..3');
  });
});

describe('generateQuestionnaireDoc — flags', () => {
  it('sets one flag glyph per active feature', () => {
    const doc = generateQuestionnaireDoc(baseDeps([makeItem({
      mandatory: true, repeats: true, _readOnly: true, _calculatedExpr: '1+1',
      enableWhen: [{ question: 'x', operator: '=', answerBoolean: true }],
      constraint: [{ key: 'c1', severity: 'error', human: 'must be set', expression: 'true' }],
      _supportLinks: ['https://example.org'],
    })]));
    const f = doc.items[0].flags;
    expect(f).toContain('*');
    expect(f).toContain('\u21BB');
    expect(f).toContain('\uD83D\uDD12');
    expect(f).toContain('\u26A1');
    expect(f).toContain('\uD83D\uDC41');
    expect(f).toContain('\u26A0\uFE0F');
    expect(f).toContain('\uD83D\uDD17');
  });

  it('is an empty string when nothing applies', () => {
    const doc = generateQuestionnaireDoc(baseDeps([makeItem()]));
    expect(doc.items[0].flags).toBe('');
  });
});

describe('generateQuestionnaireDoc — appearance', () => {
  it('is null when no custom presentation is set', () => {
    const doc = generateQuestionnaireDoc(baseDeps([makeItem()]));
    expect(doc.items[0].appearance).toBeNull();
  });

  it('describes bold/italic/color from _renderStyle, with no xhtml/markdown source', () => {
    const doc = generateQuestionnaireDoc(baseDeps([makeItem({ _renderStyle: 'font-weight:bold;font-style:italic;color:#ff0000' })]));
    expect(doc.items[0].appearance).toEqual({ summary: 'bold, italic, color: #ff0000', xhtml: null, markdown: null });
  });

  it('notes custom XHTML/Markdown formatting and carries the raw source verbatim', () => {
    const doc = generateQuestionnaireDoc(baseDeps([makeItem({ _renderXhtml: '<b>hi</b>' })]));
    expect(doc.items[0].appearance).toEqual({ summary: 'custom XHTML formatting', xhtml: '<b>hi</b>', markdown: null });
    const doc2 = generateQuestionnaireDoc(baseDeps([makeItem({ _renderMarkdown: '**hi**' })]));
    expect(doc2.items[0].appearance).toEqual({ summary: 'custom Markdown formatting', xhtml: null, markdown: '**hi**' });
  });

  it('combines style and rich-text notes when both are present', () => {
    const doc = generateQuestionnaireDoc(baseDeps([makeItem({ _renderStyle: 'font-weight:bold', _renderMarkdown: '**hi**' })]));
    expect(doc.items[0].appearance).toEqual({ summary: 'bold; custom Markdown formatting', xhtml: null, markdown: '**hi**' });
  });
});

// Tree-node builders matching doc-generator.js's shape, for concise assertions.
const leaf = (human, code = null) => ({ type: 'LEAF', human, code });
const and  = (...children) => ({ type: 'AND', children });
const or   = (...children) => ({ type: 'OR', children });
const not  = (child) => ({ type: 'NOT', child });

describe('generateQuestionnaireDoc — visibility', () => {
  it('renders a single standard enableWhen as a bare leaf, no code', () => {
    const tree = [
      makeItem({ id: 'q1', title: 'Allergies?' }),
      makeItem({ id: 'q2', title: 'Which allergies?', enableWhen: [{ question: 'q1', operator: '=', answerBoolean: true }] }),
    ];
    const doc = generateQuestionnaireDoc(baseDeps(tree));
    const q2 = doc.items.find(i => i.id === 'q2');
    expect(q2.visibility).toEqual({ tree: leaf('the value selected for \u00ABAllergies?\u00BB equals Yes'), code: null });
  });

  it('spells out comparison operators as words, never as a bare symbol', () => {
    const tree = [
      makeItem({ id: 'q1', title: 'Age' }),
      makeItem({ id: 'q2', enableWhen: [{ question: 'q1', operator: '>=', answerInteger: 18 }] }),
    ];
    const doc = generateQuestionnaireDoc(baseDeps(tree));
    expect(doc.items.find(i => i.id === 'q2').visibility.tree).toEqual(leaf('the value selected for \u00ABAge\u00BB is at least 18'));
  });

  it('joins multiple AND/OR conditions as sibling leaves under one AND/OR node', () => {
    const tree = [
      makeItem({ id: 'q1', title: 'Q1' }),
      makeItem({ id: 'q2', title: 'Q2' }),
      makeItem({
        id: 'q3',
        enableWhen: [
          { question: 'q1', operator: '=', answerBoolean: true },
          { question: 'q2', operator: '=', answerBoolean: false },
        ],
      }),
    ];
    const doc = generateQuestionnaireDoc(baseDeps(tree));
    expect(doc.items.find(i => i.id === 'q3').visibility.tree).toEqual(and(
      leaf('the value selected for \u00ABQ1\u00BB equals Yes'),
      leaf('the value selected for \u00ABQ2\u00BB equals No'),
    ));
  });

  it('phrases the exists operator (with/without an answer) in words', () => {
    const tree = [
      makeItem({ id: 'q1', title: 'Q1' }),
      makeItem({ id: 'q2', enableWhen: [{ question: 'q1', operator: 'exists', answerBoolean: true }] }),
      makeItem({ id: 'q3', enableWhen: [{ question: 'q1', operator: 'exists', answerBoolean: false }] }),
    ];
    const doc = generateQuestionnaireDoc(baseDeps(tree));
    expect(doc.items.find(i => i.id === 'q2').visibility.tree).toEqual(leaf('a value is selected for \u00ABQ1\u00BB'));
    expect(doc.items.find(i => i.id === 'q3').visibility.tree).toEqual(leaf('no value is selected for \u00ABQ1\u00BB'));
  });

  it('prefers enableWhenExpression, keeping the raw FHIRPath as the top-level code', () => {
    const item = makeItem({ enableWhenExpression: "%resource.item.where(linkId='q1').answer.exists()" });
    const doc = generateQuestionnaireDoc(baseDeps([item]));
    expect(doc.items[0].visibility.code).toBe("%resource.item.where(linkId='q1').answer.exists()");
  });

  it('describes the enableWhen rules and an expression beside them as both needed', () => {
    const tree = [makeItem({ id: 'q1', title: 'Q1' }), makeItem({ id: 'q2', enableWhen: [{ question: 'q1', operator: 'exists', answerBoolean: true }], enableWhenExpression: 'false' })];
    const { visibility } = generateQuestionnaireDoc(baseDeps(tree)).items.find((i) => i.id === 'q2');
    expect(visibility.tree).toEqual({ type: 'AND', children: [leaf('a value is selected for \u00ABQ1\u00BB'), leaf(null, 'false')] });
    expect(visibility.code).toBe('false');
  });

  it('without fp, the tree is a single unrecognized leaf holding the full text as code', () => {
    const item = makeItem({ enableWhenExpression: "%resource.item.where(linkId='q1').answer.exists()" });
    const doc = generateQuestionnaireDoc(baseDeps([item]));
    expect(doc.items[0].visibility.tree).toEqual(leaf(null, "%resource.item.where(linkId='q1').answer.exists()"));
  });

  it('is null when no visibility condition is set', () => {
    const doc = generateQuestionnaireDoc(baseDeps([makeItem()]));
    expect(doc.items[0].visibility).toBeNull();
  });
});

describe('generateQuestionnaireDoc — expression human interpretation (with fp)', () => {
  it('describes an enableWhenExpression item reference in plain English', () => {
    const tree = [
      makeItem({ id: 'q1', title: 'Smoker?' }),
      makeItem({ id: 'q2', enableWhenExpression: "%resource.item.where(linkId='q1').answer.exists()" }),
    ];
    const doc = generateQuestionnaireDoc(baseDeps(tree, { fp }));
    const q2 = doc.items.find(i => i.id === 'q2');
    expect(q2.visibility.tree).toEqual(leaf('the answer to \u00ABSmoker?\u00BB has an answer', "%resource.item.where(linkId='q1').answer.exists()"));
    expect(q2.visibility.code).toBe("%resource.item.where(linkId='q1').answer.exists()");
  });

  it('describes a calculatedExpression built from two item references', () => {
    const tree = [
      makeItem({ id: 'weight', title: 'Weight' }),
      makeItem({ id: 'height', title: 'Height' }),
      makeItem({
        id: 'bmi',
        _calculatedExpr: "%resource.item.where(linkId='weight').answer.valueDecimal / %resource.item.where(linkId='height').answer.valueDecimal",
      }),
    ];
    const doc = generateQuestionnaireDoc(baseDeps(tree, { fp }));
    const bmi = doc.items.find(i => i.id === 'bmi');
    expect(bmi.calculated.tree.human).toBe('the answer to \u00ABWeight\u00BB divided by the answer to \u00ABHeight\u00BB');
  });

  it('describes an initialExpression literal', () => {
    const item = makeItem({ id: 'q1', _initialExpr: '5' });
    const doc = generateQuestionnaireDoc(baseDeps([item], { fp }));
    expect(doc.items[0].initial).toEqual({ tree: leaf('5', '5'), code: '5' });
  });

  it('falls back to an unrecognized leaf (code only) when the expression is not a modeled shape', () => {
    const item = makeItem({ id: 'q1', _calculatedExpr: 'today().is-not-a-real-fn-xyz()' });
    const doc = generateQuestionnaireDoc(baseDeps([item], { fp }));
    expect(doc.items[0].calculated.tree).toEqual(leaf(null, 'today().is-not-a-real-fn-xyz()'));
  });

  it('calculated/initial are null when the fields are unset', () => {
    const doc = generateQuestionnaireDoc(baseDeps([makeItem()], { fp }));
    expect(doc.items[0].calculated).toBeNull();
    expect(doc.items[0].initial).toBeNull();
  });
});

describe('generateQuestionnaireDoc — real-world compound expressions (aggregate-over-set + and/or)', () => {
  // Common in externally-authored questionnaires (e.g. payer medical-policy
  // forms): a parent "criteria met" checkbox computed from several children,
  // often as `where(linkId='a' or 'b' or …).answer.valueBoolean.allTrue()`
  // ANDed with an "all referenced items are answered" guard. The block model
  // alone can't represent this (falls to `raw`) — describeExpr must recover it
  // via expandAggregateOverSet (the same helper Build's condition editor uses),
  // expanding it into a nested AND/OR of leaves rather than one leaf.
  const critTree = () => [
    makeItem({ id: 'c1', title: 'Criterion A' }),
    makeItem({ id: 'c2', title: 'Criterion B' }),
  ];

  it('describes a bare allTrue() aggregate as an AND of per-item comparisons', () => {
    const tree = [...critTree(), makeItem({
      id: 'parent',
      _calculatedExpr: "%resource.item.where(linkId='c1' or 'c2').answer.valueBoolean.allTrue()",
    })];
    const doc = generateQuestionnaireDoc(baseDeps(tree, { fp }));
    expect(doc.items.find(i => i.id === 'parent').calculated.tree).toEqual(and(
      leaf('the answer to \u00ABCriterion A\u00BB equals Yes', "%resource.item.where(linkId='c1').answer.valueBoolean = true"),
      leaf('the answer to \u00ABCriterion B\u00BB equals Yes', "%resource.item.where(linkId='c2').answer.valueBoolean = true"),
    ));
  });

  it('describes a bare anyTrue() aggregate as an OR of per-item comparisons', () => {
    const tree = [...critTree(), makeItem({
      id: 'parent',
      _calculatedExpr: "%resource.item.where(linkId='c1' or 'c2').answer.valueBoolean.anyTrue()",
    })];
    const doc = generateQuestionnaireDoc(baseDeps(tree, { fp }));
    const result = doc.items.find(i => i.id === 'parent').calculated.tree;
    expect(result.type).toBe('OR');
    expect(result.children.map(c => c.human)).toEqual([
      'the answer to \u00ABCriterion A\u00BB equals Yes',
      'the answer to \u00ABCriterion B\u00BB equals Yes',
    ]);
  });

  it('describes the full real-world compound shape as a top-level AND of the aggregate and the answered-guard', () => {
    const expr = "%resource.item.where(linkId='c1' or 'c2').answer.valueBoolean.allTrue() and "
      + "(%resource.item.where(linkId='c1').answer.valueBoolean.exists() and %resource.item.where(linkId='c2').answer.valueBoolean.exists())";
    const tree = [...critTree(), makeItem({ id: 'parent', _calculatedExpr: expr })];
    const doc = generateQuestionnaireDoc(baseDeps(tree, { fp }));
    const result = doc.items.find(i => i.id === 'parent').calculated.tree;
    expect(result.type).toBe('AND');
    expect(result.children).toHaveLength(2);
    expect(result.children[0].type).toBe('AND'); // the allTrue() aggregate, expanded
    expect(result.children[0].children.map(c => c.human)).toEqual([
      'the answer to \u00ABCriterion A\u00BB equals Yes',
      'the answer to \u00ABCriterion B\u00BB equals Yes',
    ]);
    expect(result.children[1].type).toBe('AND'); // the answered-guard
    expect(result.children[1].children.map(c => c.human)).toEqual([
      'the answer to \u00ABCriterion A\u00BB has an answer',
      'the answer to \u00ABCriterion B\u00BB has an answer',
    ]);
  });

  it('recovers the count($this=true) >= 1 idiom as an anyTrue()-equivalent OR', () => {
    const expr = "%resource.item.where(linkId='c1' or 'c2').answer.valueBoolean.where($this = true).count() >= 1";
    const tree = [...critTree(), makeItem({ id: 'parent', _calculatedExpr: expr })];
    const doc = generateQuestionnaireDoc(baseDeps(tree, { fp }));
    const result = doc.items.find(i => i.id === 'parent').calculated.tree;
    expect(result.type).toBe('OR');
    expect(result.children.map(c => c.human)).toEqual([
      'the answer to \u00ABCriterion A\u00BB equals Yes',
      'the answer to \u00ABCriterion B\u00BB equals Yes',
    ]);
  });

  it('decomposes a top-level OR/NOT in an enableWhenExpression into tree nodes', () => {
    const tree = [
      makeItem({ id: 'q1', title: 'Q1' }),
      makeItem({ id: 'q2', title: 'Q2' }),
      makeItem({
        id: 'q3',
        enableWhenExpression: "%resource.item.where(linkId='q1').answer.exists() or not(%resource.item.where(linkId='q2').answer.exists())",
      }),
    ];
    const doc = generateQuestionnaireDoc(baseDeps(tree, { fp }));
    const result = doc.items.find(i => i.id === 'q3').visibility.tree;
    expect(result).toEqual(or(
      leaf('the answer to \u00ABQ1\u00BB has an answer', "%resource.item.where(linkId='q1').answer.exists()"),
      not(leaf('the answer to \u00ABQ2\u00BB has an answer', "%resource.item.where(linkId='q2').answer.exists()")),
    ));
  });
});



describe('generateQuestionnaireDoc — nested tree walk', () => {
  it('flattens groups and children with increasing depth', () => {
    const tree = [{
      id: 'g1', type: 'group', title: 'Group 1', mandatory: false, repeats: false,
      enableWhen: [], enableBehavior: 'all', enableWhenExpression: '', constraint: [],
      children: [makeItem({ id: 'q1' }), makeItem({ id: 'q2' })],
    }];
    const doc = generateQuestionnaireDoc(baseDeps(tree));
    expect(doc.items.map(i => [i.id, i.depth])).toEqual([['g1', 0], ['q1', 1], ['q2', 1]]);
  });
});

describe('buildItemTree — reconstructing nesting from the flat depth list', () => {
  const at = (id, depth) => ({ id, depth });

  it('returns an empty tree for an empty list', () => {
    expect(buildItemTree([])).toEqual([]);
  });

  it('nests a single parent with two depth-1 children', () => {
    const result = buildItemTree([at('g1', 0), at('q1', 1), at('q2', 1)]);
    expect(result).toHaveLength(1);
    expect(result[0].item.id).toBe('g1');
    expect(result[0].children.map(c => c.item.id)).toEqual(['q1', 'q2']);
  });

  it('returns to a shallower depth for a later top-level sibling', () => {
    const result = buildItemTree([at('g1', 0), at('q1', 1), at('g2', 0), at('q2', 1)]);
    expect(result.map(n => n.item.id)).toEqual(['g1', 'g2']);
    expect(result[0].children.map(c => c.item.id)).toEqual(['q1']);
    expect(result[1].children.map(c => c.item.id)).toEqual(['q2']);
  });

  it('pops multiple levels back up correctly (deep nesting followed by a shallow sibling)', () => {
    const result = buildItemTree([at('g1', 0), at('g1a', 1), at('q1', 2), at('g2', 0)]);
    expect(result.map(n => n.item.id)).toEqual(['g1', 'g2']);
    expect(result[0].children[0].item.id).toBe('g1a');
    expect(result[0].children[0].children[0].item.id).toBe('q1');
    expect(result[1].children).toEqual([]);
  });

  it('leaves bare items (no children) with an empty children array', () => {
    const result = buildItemTree([at('q1', 0)]);
    expect(result[0].children).toEqual([]);
  });
});

describe('generateQuestionnaireDoc — answer options + translations', () => {
  it('parses options and attaches per-option translations', () => {
    const item = makeItem({ id: 'q1', options: 'y=Yes,n=No' });
    const translations = { es: { items: {}, opts: { 'q1__y': 'S\u00ED' } } };
    const doc = generateQuestionnaireDoc(baseDeps([item], { translations }));
    const opts = doc.items[0].options;
    expect(opts).toEqual([
      { code: 'y', display: 'Yes', translations: [{ lang: 'es', label: 'Spanish', text: 'S\u00ED' }], answerMedia: null, ordinal: null, prefix: null, exclusive: false, weight: null, initialSelected: false },
      { code: 'n', display: 'No', translations: [], answerMedia: null, ordinal: null, prefix: null, exclusive: false, weight: null, initialSelected: false },
    ]);
  });

  it('attaches item-text and questionnaire-title translations', () => {
    const item = makeItem({ id: 'q1', title: 'Allergies?' });
    const translations = { fr: { title: 'Questionnaire d\u00e9mo', items: { q1: 'Allergies\u00a0?' }, opts: {} } };
    const doc = generateQuestionnaireDoc(baseDeps([item], { translations }));
    expect(doc.titleTranslations).toEqual([{ lang: 'fr', label: 'French', text: 'Questionnaire d\u00e9mo' }]);
    expect(doc.items[0].translations).toEqual([{ lang: 'fr', label: 'French', text: 'Allergies\u00a0?' }]);
  });

  it('omits the translations block entirely for a single-language questionnaire', () => {
    const doc = generateQuestionnaireDoc(baseDeps([makeItem()]));
    expect(doc.items[0].translations).toEqual([]);
    expect(doc.titleTranslations).toEqual([]);
  });
});

describe('generateQuestionnaireDoc — validation & audit passthrough', () => {
  it('surfaces validateTree issues (e.g. enableWhen referencing an unknown linkId)', () => {
    const item = makeItem({ enableWhen: [{ question: 'ghost', operator: '=', answerBoolean: true }] });
    const doc = generateQuestionnaireDoc(baseDeps([item]));
    expect(doc.validation).toContainEqual(expect.objectContaining({ nodeId: 'q1' }));
  });

  it('surfaces auditTree issues (e.g. enableWhenExpression referencing an unknown linkId)', () => {
    const item = makeItem({ enableWhenExpression: "item.where(linkId='ghost').answer.exists()" });
    const doc = generateQuestionnaireDoc(baseDeps([item]));
    expect(doc.audit).toContainEqual(expect.objectContaining({ nodeId: 'q1' }));
  });
});

describe('generateQuestionnaireDoc — constraint message translations', () => {
  it('lists the translations of the message of each rule', () => {
    const tree = [makeItem({ id: 'age', constraint: [{ key: 'c1', severity: 'error', human: 'Too old', expression: 'true' }, { key: 'c2', severity: 'error', human: 'Other', expression: 'true' }] })];
    const doc = generateQuestionnaireDoc(baseDeps(tree, { translations: { fr: { title: '', items: {}, opts: {}, msgs: { age__c1: 'Trop âgé' } }, de: { title: '', items: {}, opts: {} } } }));
    const [c1, c2] = doc.items[0].constraints;
    expect(c1.translations).toEqual([expect.objectContaining({ lang: 'fr', text: 'Trop âgé' })]);
    expect(c2.translations).toEqual([]);
  });
  it('ignores a key that is not an own property of the store', () => {
    const tree = [makeItem({ id: 'age', constraint: [{ key: 'constructor', severity: 'error', human: 'x', expression: 'true' }] })];
    const doc = generateQuestionnaireDoc(baseDeps(tree, { translations: { fr: { title: '', items: {}, opts: {}, msgs: {} } } }));
    expect(doc.items[0].constraints[0].translations).toEqual([]);
  });
});
