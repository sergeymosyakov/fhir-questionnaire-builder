// Writes sampledata/odm-demographics.fhir.json from sampledata/odm-demographics.xml. Run: node scripts/gen-odm-sample.mjs
import { readFileSync, writeFileSync } from 'node:fs';
import { parseOdm, validateOdm, toFHIR } from '../js/fhir/converters/odm/index.js';

const odm = parseOdm(readFileSync('sampledata/odm-demographics.xml', 'utf8'));
const issues = validateOdm(odm);
const q = toFHIR(odm, { title: 'Demographics and adverse events (ODM)', issues });
writeFileSync('sampledata/odm-demographics.fhir.json', JSON.stringify(q, null, 2) + '\n');
console.log(issues.length ? issues : 'no conversion notes');
