// A question with enableWhen rules and an expression is shown only when both hold.
// data-testid: fhir-file-input, preview-condition-hint.
import { test, expect } from '@playwright/test';
import { freshStart } from './helpers/builder.js';
import { loadFixtureFile } from './helpers/load-fixture.js';
import { commitInput } from './helpers/preview.js';

const age = "%resource.item.where(linkId='age').answer.value >= 12";
const form = {
  resourceType: 'Questionnaire', status: 'draft', title: 'Both conditions',
  item: [
    { linkId: 'sex', type: 'string', text: 'Sex' },
    { linkId: 'age', type: 'integer', text: 'Age' },
    {
      linkId: 'preg', type: 'string', text: 'Pregnancy', enableWhen: [{ question: 'sex', operator: '=', answerString: 'F' }],
      extension: [{ url: 'http://hl7.org/fhir/uv/sdc/StructureDefinition/sdc-questionnaire-enableWhenExpression', valueExpression: { language: 'text/fhirpath', expression: age } }],
    },
  ],
};

test('the question needs both its rule and its expression', async ({ page }) => {
  await freshStart(page);
  await loadFixtureFile(page, { name: 'both.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(form)) });
  const row = page.locator('[data-preview-id="preg"]');
  const answer = async (id, value) => {
    await page.locator(`[data-preview-id="${id}"] input, [data-preview-id="${id}"] textarea`).fill(value);
    await commitInput(page);
  };
  await answer('sex', 'F');
  await expect(row).toHaveClass(/lform-waiting/); // the rule holds, the expression does not
  await expect(row.getByTestId('preview-condition-hint')).toHaveAttribute('data-tip-body', /both hold[\s\S]*FHIRPath/);
  await answer('age', '30');
  await expect(row).not.toHaveClass(/lform-waiting/);
  await answer('sex', 'M');
  await expect(row).toHaveClass(/lform-waiting/);
});
