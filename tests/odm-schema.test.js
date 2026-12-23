// What the ODM 1.3.2 schema asks of the export; the CDISC schema files themselves are not part of the repository.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { parseOdm, toFHIR, fromFHIR } from '../js/fhir/converters/odm/index.js';
import { APP_URL } from '../js/fhir/urls/app.js';

const sample = readFileSync('sampledata/odm-demographics.xml', 'utf8');
const exported = () => fromFHIR(toFHIR(parseOdm(sample)), { embedOriginal: true });

describe('ODM element order', () => {
  it.each([['the sample', () => sample], ['an export', exported]])('%s has conditions before methods', (_, xml) => {
    const text = xml();
    expect(text.indexOf('<ConditionDef ')).toBeGreaterThan(0);
    expect(text.indexOf('<MethodDef ')).toBeGreaterThan(text.lastIndexOf('</ConditionDef>'));
  });

  it('puts the vendor element last, in the namespace its schema declares', () => {
    expect(exported()).toMatch(/<\/fqb:OriginalQuestionnaire>\n\s*<\/MetaDataVersion>/);
    expect(readFileSync('schema/fhirqb-odm.xsd', 'utf8')).toContain(`targetNamespace="${APP_URL.odmNs}"`);
  });
});
