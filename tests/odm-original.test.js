// An ODM file that carries the original questionnaire gives it back while the file is not edited; an edited file is converted.
import { describe, it, expect } from 'vitest';
import { parseOdm, toFHIR, fromFHIR } from '../js/fhir/converters/odm/index.js';
import { restoreOriginal } from '../js/fhir/converters/stored-original.js';
import { FHIR } from '../js/fhir/urls/fhir.js';

const hidden = { url: FHIR.hidden, valueBoolean: true };
const original = () => ({
  resourceType: 'Questionnaire', status: 'active', url: 'http://example.org/q', version: '7', title: 'Intake',
  item: [
    { linkId: 'g', type: 'group', text: 'About', item: [
      { linkId: 'name', type: 'string', text: 'Name', prefix: '1.', extension: [{ url: FHIR.minLength, valueInteger: 2 }] },
      { linkId: 'note', type: 'display', text: 'Read carefully' },
      { linkId: 'smoker', type: 'boolean', text: 'Do you smoke?', initial: [{ valueBoolean: false }] },
      { linkId: 'per-day', type: 'integer', text: 'Per day', enableWhen: [{ question: 'smoker', operator: '=', answerBoolean: true }] },
      { linkId: 'inner', type: 'group', text: 'Inner', item: [{ linkId: 'secret', type: 'string', text: 'Secret', extension: [hidden] }] },
    ] },
    { linkId: 'loose', type: 'string', text: 'Loose', definition: 'http://example.org/d' },
  ],
});
const readOdm = (odm, { title, issues }) => restoreOriginal(odm.original, issues) ?? toFHIR(odm, { title, issues }); // as the load handler does
const save = () => fromFHIR(original(), { embedOriginal: true });
const load = (xml) => { const issues = []; const q = readOdm(parseOdm(xml), { title: 'file-name', issues }); return { q, issues, notes: issues.map((i) => i.message).join('\n') }; };

describe('ODM with the original questionnaire', () => {
  it('is restored exactly when the file was not edited', () => {
    const { q, issues } = load(save());
    expect(q).toEqual(original());
    expect(issues.map((i) => i.severity)).toEqual(['info']);
  });

  it('is not stored unless asked for', () => {
    expect(fromFHIR(original())).not.toContain('OriginalQuestionnaire');
  });

  it('is not told apart by indentation, line ends or the order of attributes', () => {
    const xml = save()
      .replace(/\n\s+</g, '\r\n<')
      .replace(/<ItemRef (ItemOID="[^"]*") (OrderNumber="[^"]*")/g, '<ItemRef $2 $1');
    expect(load(xml).q).toEqual(original());
  });

  it('counts an empty element written open as untouched', () => {
    const xml = save();
    expect(xml).toContain('<BasicDefinitions/>');
    expect(load(xml.replace('<BasicDefinitions/>', '<BasicDefinitions>\n    </BasicDefinitions>')).q).toEqual(original());
  });

  it('gives back characters XML cannot hold', () => {
    const q = original();
    q.item[1].text = 'a\uFFFEb\uFFFF';
    expect(load(fromFHIR(q, { embedOriginal: true })).q).toEqual(q);
  });

  it.each([
    ['text in an element that only looks like the stored one', '>Name<', '>Name<OriginalQuestionnaire> x</OriginalQuestionnaire><'],
    ['a question text', '>Name<', '>Full name<'],
    ['a space inside a text', '>Name<', '>Name <'],
    ['the mandatory flag', 'Mandatory="No"', 'Mandatory="Yes"'],
    ['the form name', /<FormDef OID="F\.1" Name="Intake"/, '<FormDef OID="F.1" Name="Other"'],
    ['a removed question', /\s*<ItemRef ItemOID="I\.smoker"[^>]*\/>/, ''],
    ['an added element', '</Study>', '</Study><AdminData/>'],
    ['the study name', /<StudyName>Intake</, '<StudyName>Changed<'],
  ])('converts the file, with a warning, after an edit of %s', (_, from, to) => {
    const xml = save();
    expect(xml).toMatch(from);
    const { q, issues, notes } = load(xml.replace(from, to));
    expect(q.extension.some((e) => e.url.includes('/odm/'))).toBe(true); // converted, not the stored one
    expect(issues.some((i) => i.severity === 'warning' && /was edited/.test(i.message))).toBe(true);
    expect(notes).not.toMatch(/is used\./);
  });

  it.each([
    ['not JSON', '{&quot;resourceType', '{&quot;broken'],
    ['items that are not items', '&quot;item&quot;:[', '&quot;item&quot;:[&quot;x&quot;,'],
  ])('converts the file when the stored original is %s', (_, from, to) => {
    const { q, notes } = load(save().replace(from, to));
    expect(q.title).toBe('file-name');
    expect(notes).toMatch(/damaged/);
  });
});
