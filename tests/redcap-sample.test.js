// The shipped REDCap sample's calculations evaluate against a response (integer fields answer valueInteger).
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { loadFhirpath } from './helpers/fhirpath-node.js';
import { fhirModel } from '../js/fhir/fhir-model.js';
import { FHIR } from '../js/fhir/urls/fhir.js';

const fp = loadFhirpath();
const q = JSON.parse(readFileSync(new URL('../sampledata/redcap-clinical-demo.fhir.json', import.meta.url), 'utf8'));
const find = (items, id) => { for (const i of items) { const hit = i.linkId === id ? i : find(i.item || [], id); if (hit) return hit; } return undefined; };

describe('redcap-clinical-demo sample', () => {
  it('BMI is computed from a decimal weight and an integer height', () => {
    const bmi = find(q.item, 'bmi');
    const expr = bmi.extension.find((e) => e.url === FHIR.calculatedExpression).valueExpression.expression;
    const qr = { resourceType: 'QuestionnaireResponse', item: [
      { linkId: 'weight_kg', answer: [{ valueDecimal: 70 }] },
      { linkId: 'height_cm', answer: [{ valueInteger: 175 }] },
    ] };
    expect(fp.evaluate(qr, expr, { resource: qr }, fhirModel())[0]).toBeCloseTo(22.9, 1);
  });
});
