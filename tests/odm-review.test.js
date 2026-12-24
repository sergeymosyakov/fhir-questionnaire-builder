// ODM round trip: vendor namespaces, list order, order of loose questions, long texts and external dictionaries.
import { describe, it, expect } from 'vitest';
import { parseOdm } from '../js/fhir/converters/odm/parse.js';
import { toFHIR } from '../js/fhir/converters/odm/to-fhir.js';
import { toOdm } from '../js/fhir/converters/odm/from-fhir.js';

const file = ({ root = '', items, lists = '' }) => `<?xml version="1.0"?>
<ODM xmlns="http://www.cdisc.org/ns/odm/v1.3" ${root} ODMVersion="1.3.2" FileType="Snapshot" FileOID="F" CreationDateTime="2026-01-01T00:00:00">
<Study OID="S"><GlobalVariables><StudyName>S</StudyName><StudyDescription>S</StudyDescription><ProtocolName>S</ProtocolName></GlobalVariables>
<MetaDataVersion OID="M" Name="M"><FormDef OID="F1" Name="F" Repeating="No"><ItemGroupRef ItemGroupOID="G" Mandatory="No"/></FormDef>
<ItemGroupDef OID="G" Name="G" Repeating="No">${[...items.matchAll(/ItemDef OID="(\w+)"/g)].map((m) => `<ItemRef ItemOID="${m[1]}" Mandatory="No"/>`).join('')}</ItemGroupDef>${items}${lists}
</MetaDataVersion></Study></ODM>`;
const trip = (xml) => { const q = toFHIR(parseOdm(xml)); const issues = []; return { q, issues, out: toOdm(q, { issues }) }; };
const item = (q, id) => q.item[0].item.find((i) => i.linkId === id);

describe('ODM round trip', () => {
  it('declares the namespaces of vendor attributes it writes back', () => {
    const { out } = trip(file({ root: 'xmlns:redcap="https://projectredcap.org" xmlns:other="urn:x"', items: '<ItemDef OID="a" Name="a" DataType="text" redcap:FieldType="text"/>' }));
    expect(out).toContain('xmlns:redcap="https://projectredcap.org"');
    expect(out).toContain('redcap:FieldType="text"');
    expect(out).not.toContain('xmlns:other');
  });

  it('orders code list entries by OrderNumber', () => {
    const { q } = trip(file({
      items: '<ItemDef OID="a" Name="a" DataType="integer"><CodeListRef CodeListOID="C"/></ItemDef>',
      lists: '<CodeList OID="C" Name="C" DataType="integer">' + [['3', 3], ['1', 1], ['2', 2]].map(([v, n]) => `<CodeListItem CodedValue="${v}" OrderNumber="${n}"><Decode><TranslatedText>${v}</TranslatedText></Decode></CodeListItem>`).join('') + '</CodeList>',
    }));
    expect(item(q, 'a').answerOption.map((o) => o.valueCoding.code)).toEqual(['1', '2', '3']);
  });

  it('keeps the length of a long text, and a maximum changed in the builder', () => {
    const { q, out } = trip(file({ items: '<ItemDef OID="a" Name="a" DataType="text" Length="999"/>' }));
    expect(item(q, 'a')).toMatchObject({ type: 'text', maxLength: 999 });
    expect(out).toContain('Length="999"');
    item(q, 'a').maxLength = 500;
    expect(toOdm(q)).toContain('Length="500"');
  });

  it('writes an external dictionary back', () => {
    const { out } = trip(file({
      items: '<ItemDef OID="a" Name="a" DataType="text"><CodeListRef CodeListOID="C"/></ItemDef>',
      lists: '<CodeList OID="C" Name="AE" DataType="text"><ExternalCodeList Dictionary="MedDRA" Version="27.0"/></CodeList>',
    }));
    expect(out).toContain('<ExternalCodeList Dictionary="MedDRA" Version="27.0"/>');
    expect(out).toContain('<CodeListRef CodeListOID="C"/>');
  });

  it('keeps questions outside groups where they stand', () => {
    const q = { resourceType: 'Questionnaire', status: 'draft', item: [
      { linkId: 'g1', type: 'group', text: 'One', item: [{ linkId: 'a', type: 'string' }] },
      { linkId: 'loose', type: 'string' },
      { linkId: 'g2', type: 'group', text: 'Two', item: [{ linkId: 'b', type: 'string' }] },
    ] };
    const back = toFHIR(parseOdm(toOdm(q)));
    expect(back.item.map((g) => g.item[0].linkId.replace(/^I\./, ''))).toEqual(['a', 'loose', 'b']);
  });
});
