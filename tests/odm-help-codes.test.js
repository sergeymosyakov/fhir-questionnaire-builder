import { describe, it, expect } from 'vitest';
import { parseOdm, toFHIR } from '../js/fhir/converters/odm/index.js';
import { toOdm } from '../js/fhir/converters/odm/from-fhir.js';
import { FHIR } from '../js/fhir/urls/fhir.js';

const odmFile = (itemBody) => `<?xml version="1.0"?><ODM xmlns="http://www.cdisc.org/ns/odm/v1.3" ODMVersion="1.3.2" FileType="Snapshot" FileOID="x"><Study OID="S"><GlobalVariables><StudyName>S</StudyName></GlobalVariables><MetaDataVersion OID="M" Name="M"><FormDef OID="F" Name="F" Repeating="No"><ItemGroupRef ItemGroupOID="G" Mandatory="No"/></FormDef><ItemGroupDef OID="G" Name="G" Repeating="No"><ItemRef ItemOID="I" Mandatory="No"/></ItemGroupDef><ItemDef OID="I" Name="I" DataType="text">${itemBody}</ItemDef></MetaDataVersion></Study></ODM>`;
const load = (body) => toFHIR(parseOdm(odmFile(body)));
const question = (q) => q.item[0].item[0];
const save = (q) => { const issues = []; return { xml: toOdm(q, { issues }), issues: issues.map((i) => i.message).join('\n') }; };
const helpExt = { url: FHIR.itemControl, valueCodeableConcept: { coding: [{ code: 'help' }] } };
const help = (extra = {}) => ({ linkId: 'a-help', type: 'display', text: 'Read this', extension: [helpExt], ...extra });
const builder = (extra) => ({ resourceType: 'Questionnaire', item: [{ linkId: 'a', type: 'string', text: 'A', ...extra }] });

const DESCRIPTION = '<Description><TranslatedText xml:lang="en">Read this</TranslatedText><TranslatedText xml:lang="fr">Lisez</TranslatedText></Description>';
const ALIASES = '<Alias Context="SDTM" Name="DM.AGE"/><Alias Context="http://loinc.org" Name="30525-0"/>';

describe('ODM description and help text', () => {
  it('becomes a help button of the question, with its translations', () => {
    const [h] = question(load(DESCRIPTION)).item;
    expect(h.linkId).toBe('I-help');
    expect(h.text).toBe('Read this');
    expect(h._text.extension[0].extension[1].valueString).toBe('Lisez');
  });
  it('goes back into the description', () => {
    const { xml, issues } = save(load(DESCRIPTION));
    expect(xml).toMatch(/<ItemDef [^>]*>\s*<Description>\s*<TranslatedText xml:lang="en">Read this<\/TranslatedText>\s*<TranslatedText xml:lang="fr">Lisez</);
    expect(issues).toBe('');
  });
  it('follows an edit and a removal', () => {
    const q = load(DESCRIPTION);
    question(q).item[0].text = 'Changed';
    expect(save(q).xml).toContain('>Changed</TranslatedText>');
    delete question(q).item;
    expect(save(q).xml).not.toContain('<Description>\n        <TranslatedText xml:lang="en">Read this');
  });
  it('is written for a help text made in the builder', () => {
    const { xml, issues } = save(builder({ item: [help()] }));
    expect(xml).toMatch(/<Description>\s*<TranslatedText>Read this</);
    expect(issues).toBe('');
  });
  it.each([
    ['a second help text', [help(), help({ linkId: 'h2' })], /nested under it/],
    ['a conditional help text', [help({ enableWhen: [{ question: 'a', operator: 'exists', answerBoolean: true }] })], /nested under it/],
    ['formatted help', [help({ _text: { extension: [{ url: FHIR.renderingXhtml, valueString: '<b>x</b>' }] } })], /formatting of the help text/],
    ['extra help settings', [help({ prefix: '1' })], /other settings of the help text/],
  ])('says %s is lost', (_, item, re) => expect(save(builder({ item })).issues).toMatch(re));
});

describe('ODM help text, edge cases', () => {
  it('does not let a description pick the language of the form', () => {
    const q = load('<Description><TranslatedText xml:lang="de">Hilfe</TranslatedText></Description><Question><TranslatedText xml:lang="en">Age</TranslatedText></Question>');
    expect(save(q).xml).toContain('<TranslatedText xml:lang="en">Age<');
  });
  it('writes a help text that is only a translation', () => {
    const fr = { url: FHIR.translation, extension: [{ url: 'lang', valueCode: 'fr' }, { url: 'content', valueString: 'Lisez' }] };
    expect(save(builder({ item: [help({ text: '', _text: { extension: [fr] } })] })).xml).toContain('>Lisez<');
  });
  it('names the help text of a group as a help text', () => {
    const q = { resourceType: 'Questionnaire', item: [{ linkId: 'g', type: 'group', text: 'G', item: [help(), { linkId: 'a', type: 'string', text: 'A' }] }] };
    expect(save(q).issues).toMatch(/help text of no question/);
  });
  it('does not report an empty display name of a code', () => {
    expect(save(builder({ code: [{ system: 'http://loinc.org', code: '1', display: '' }] })).issues).toBe('');
  });
});

describe('ODM aliases and question codes', () => {
  it('reads an alias of a code system as a code, and no other alias', () => {
    expect(question(load(ALIASES)).code).toEqual([{ system: 'http://loinc.org', code: '30525-0' }]);
    expect(question(load('<Alias Context="urn:oid:1.2" Name="two  spaces"/>')).code).toBeUndefined();
  });
  it('writes the aliases back once, in order', () => {
    const { xml, issues } = save(load(ALIASES));
    expect([...xml.matchAll(/<Alias Context="([^"]*)" Name="([^"]*)"/g)].filter((m) => !m[1].startsWith('fhir.')).map((m) => m[2])).toEqual(['DM.AGE', '30525-0']);
    expect(issues).toBe('');
  });
  it('drops the alias of a removed code and keeps the other aliases', () => {
    const q = load(ALIASES);
    delete question(q).code;
    const { xml } = save(q);
    expect(xml).not.toContain('30525-0');
    expect(xml).toContain('DM.AGE');
  });
  it('writes a code added in the builder', () => {
    expect(save(builder({ code: [{ system: 'http://loinc.org', code: '1-1' }] })).xml).toContain('<Alias Context="http://loinc.org" Name="1-1"/>');
  });
  it('keeps the aliases of a questionnaire imported before codes were read', () => {
    const q = load(ALIASES);
    const e = question(q).extension.find((x) => x.url.endsWith('/odm/item'));
    const meta = JSON.parse(e.valueString);
    delete meta.codesFromAliases;
    e.valueString = JSON.stringify(meta);
    delete question(q).code;
    expect(save(q).xml).toContain('30525-0');
  });
});
