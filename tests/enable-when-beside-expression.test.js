// @vitest-environment jsdom
// A question with enableWhen rules and an expression: visibility, hints, export, messages.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { loadFhirpath } from './helpers/fhirpath-node.js';

vi.mock('../js/ui/modals/explain-modal.js', () => ({ show: vi.fn(), showAudit: vi.fn() }));
const explain = await import('../js/ui/modals/explain-modal.js');
const { evaluateNode } = await import('../js/eval.js');
const { createItemNode } = await import('../js/nodes/index.js');
const { GTableRenderer } = await import('../js/nodes/gtable-renderer.js');
const { showWhenModal } = await import('../js/ui/modals/showwhen-modal.js');
const { checkForm } = await import('../js/fhir/check/reachability.js');
const { validateTree } = await import('../js/fhir/validate.js');
const { generateQuestionnaireDoc } = await import('../js/fhir/doc-generator.js');
const { renderDocAsText } = await import('../js/fhir/doc-render-text.js');
const { toSheets } = await import('../js/fhir/converters/xlsform/from-fhir.js');
const { rowsToObjects } = await import('../js/fhir/converters/xlsform/xlsx.js');
const fp = await loadFhirpath();

const EWE = 'http://hl7.org/fhir/uv/sdc/StructureDefinition/sdc-questionnaire-enableWhenExpression';
const rule = { question: 'sex', operator: '=', answerString: 'F' };
const node = (extra) => Object.assign(createItemNode('text', { id: 'q', title: 'Q' }), extra);
const rules = (extra) => node({ enableWhen: [rule], ...extra });

describe('visibility', () => {
  const visible = (n, sex = 'F') => {
    const qr = { resourceType: 'QuestionnaireResponse', item: [{ linkId: 'sex', answer: [{ valueString: sex }] }] };
    const ctx = { fp, qr, envVars: {}, answerStore: { getAll: (id) => (id === 'sex' ? [sex] : []), get: () => sex } };
    return evaluateNode(n, ctx, []).visible;
  };
  beforeEach(() => vi.spyOn(console, 'warn').mockImplementation(() => {}));

  it('needs both', () => {
    expect(visible(rules({ enableWhenExpression: 'true' }))).toBe(true);
    expect(visible(rules({ enableWhenExpression: 'false' }))).toBe(false);
    expect(visible(rules({ enableWhenExpression: 'true' }), 'M')).toBe(false);
  });
  it('an empty result does not hold', () => {
    expect(visible(rules({ enableWhenExpression: '{}' }))).toBe(false);
  });
  it('beside rules, an expression that cannot run is set aside', () => {
    expect(visible(rules({ enableWhenExpression: '   ' }))).toBe(true);
    expect(visible(rules({ enableWhenExpression: '%nothing = 1' }))).toBe(true);
    const cql = { enableWhenExpression: 'IsAdult', enableWhenExpressionMeta: { of: 'IsAdult', language: 'text/cql-identifier' } };
    expect(visible(rules(cql))).toBe(true);
    expect(visible(rules(cql), 'M')).toBe(false);
  });
  it('the recorded language stops counting once the expression was edited', () => {
    expect(visible(rules({ enableWhenExpression: 'false', enableWhenExpressionMeta: { of: 'IsAdult', language: 'text/cql-identifier' } }))).toBe(false);
  });
  it('without rules an expression that cannot run still hides, a blank one is no condition', () => {
    expect(visible(node({ enableWhenExpression: '%nothing = 1' }))).toBe(false);
    expect(visible(node({ enableWhenExpression: 'IsAdult', enableWhenExpressionMeta: { of: 'IsAdult', language: 'text/cql-identifier' } }))).toBe(false);
    expect(visible(node({ enableWhenExpression: '  ' }))).toBe(true);
  });
  it('with "any" the expression is still needed beside the rules', () => {
    const any = { enableBehavior: 'any', enableWhen: [rule, { ...rule, answerString: 'X' }] };
    expect(visible(node({ ...any, enableWhenExpression: 'true' }))).toBe(true);
    expect(visible(node({ ...any, enableWhenExpression: 'false' }))).toBe(false);
  });
});

describe('preview hints', () => {
  const rc = { previewMode: 'builder', showExplain: true, instancePath: [], getAll: () => ['F'], lastCtx: { fp }, qrAt: () => ({}), ctx: { envVars: {} } };
  const hintOf = (n, opts = rc) => {
    const row = document.createElement('div');
    n._buildVisHint(row, opts);
    return row.querySelector('[data-testid="preview-condition-hint"]');
  };
  const both = (extra) => rules({ _enableWhenText: 'sex = F or X', enableWhenExpression: 'true', ...extra });

  it('shows both, each side in brackets', () => {
    const hint = hintOf(both());
    expect(hint.textContent).toContain('(sex = F or X) and (Yes)');
    expect(hint.dataset.tipBody).toBe('Shown only when both hold; an expression that fails to run is ignored.\nenableWhen: sex = F or X\nFHIRPath: true\n\nClick to explain.');
  });
  it('rules only and expression only keep their own tooltip', () => {
    expect(hintOf(both({ enableWhenExpression: '' })).dataset.tipBody).not.toContain('both hold');
    expect(hintOf(both({ enableWhen: [] })).dataset.tipBody).toBe('FHIRPath: true\n\nClick to explain.');
  });
  it('the dimmed row says both', () => {
    const box = document.createElement('div');
    both()._renderDimmed({ showDimmed: true }, box, rc);
    expect(box.querySelector('[data-testid="preview-condition-hint"]').dataset.tipBody).toMatch(/^Not met\. Shown only when both hold;/);
  });
  it('a click explains the side that is not met', () => {
    hintOf(both()).click();
    expect(explain.show).toHaveBeenCalledTimes(1);
    hintOf(both(), { ...rc, getAll: () => ['M'] }).click();
    expect(explain.showAudit).toHaveBeenCalledTimes(1);
  });
  it('a column tooltip names both, also before the rules have a text', () => {
    const tip = (n) => {
      const th = document.createElement('th');
      GTableRenderer.prototype._buildColIndicators.call({}, th, n, rc);
      return th.querySelector('.gtable-col-ind')?.dataset.tipBody;
    };
    expect(tip(both())).toBe('(sex = F or X) and (true)');
    expect(tip(both({ _enableWhenText: null }))).toBe('(its enableWhen rules) and (true)');
    expect(tip(both({ enableWhen: [] }))).toBe('sex = F or X');
    expect(tip(node({ enableWhenExpression: 'true' }))).toBe('true');
    expect(tip(rules({ _enableWhenText: 'sex = F' }))).toBe('sex = F');
  });
});

describe('document and validator', () => {
  const text = (n) => renderDocAsText(generateQuestionnaireDoc({ tree: [n], questMeta: {}, values: {}, fp }));
  it('labels the FHIRPath as that of the expression only when rules stand beside it', () => {
    expect(text(rules({ enableWhenExpression: 'true' }))).toContain('FHIRPath of the expression: true');
    expect(text(node({ enableWhenExpression: 'true' }))).toContain('FHIRPath: true');
  });
  const cqlMeta = { of: 'IsAdult', language: 'text/cql-identifier' };
  it('still lists an expression the builder does not run, and flags no blank one', () => {
    expect(text(rules({ enableWhenExpression: 'IsAdult', enableWhenExpressionMeta: cqlMeta }))).toContain('Expression in text/cql-identifier, not run by the builder: IsAdult');
    expect(text(rules({}))).not.toContain('not run by the builder');
    expect(generateQuestionnaireDoc({ tree: [node({ enableWhenExpression: '  ' })], questMeta: {}, values: {}, fp }).items[0].flags).toBe('');
  });
  it('a copy carries the language of the expression, but not of an edited one', () => {
    const copied = (expression, sourceMeta, targetMeta) => {
      showWhenModal._pending = { node: rules({ enableWhenExpressionMeta: sourceMeta }), draft: { enableWhen: [rule], enableWhenExpression: expression } };
      const target = node({ enableWhenExpressionMeta: targetMeta });
      target.applyPatch(showWhenModal._buildPayload());
      return target.enableWhenExpressionMeta;
    };
    const named = (of, extra) => ({ of, name: 'n', description: 'd', reference: 'r', ...extra });
    expect(copied('IsAdult', cqlMeta)).toEqual({ ...cqlMeta, name: undefined });
    expect(copied('true', cqlMeta)).toBeUndefined();
    // the target keeps what describes its own expression
    expect(copied('true', undefined, named('true'))).toEqual(named('true'));
    expect(copied('true', { of: 'true', name: 'other' }, named('false'))).toEqual(named('false'));
    expect(copied('IsAdult', cqlMeta, named('IsAdult'))).toEqual(named('IsAdult', { language: cqlMeta.language }));
    expect(copied('IsAdult', cqlMeta, named('x'))).toEqual({ ...cqlMeta, name: 'n' });
    expect(copied('IsAdult', undefined, named('IsAdult', { language: cqlMeta.language }))).toEqual(named('IsAdult'));
    // a language recorded for other text is not the copied expression's
    expect(copied('true', undefined, named('x', { language: cqlMeta.language }))).toEqual(named('x', { language: cqlMeta.language }));
  });
  it('the form check judges the rules when the expression beside them is not run', async () => {
    const never = { question: 'b', operator: '=', answerBoolean: true };
    const unshown = async (expression) => {
      const b = createItemNode('checkbox', { id: 'b', title: 'B' });
      const q = node({ enableWhen: [never, { question: 'b', operator: '=', answerBoolean: false }], enableWhenExpression: expression });
      const base = { resourceType: 'Questionnaire', item: [{ linkId: 'b', type: 'boolean' }, { linkId: 'q', type: 'text' }] };
      return (await checkForm({ tree: [b, q], base, fp })).unshown.map((u) => u.id);
    };
    expect(await unshown('  ')).toEqual(['q']);
    expect(await unshown('true')).toEqual([]);
  });
  it('says what the builder does', () => {
    const message = (n) => validateTree([createItemNode('text', { id: 'sex', title: 'Sex' }), n]).find((i) => i.message.startsWith('Item has both'))?.message;
    expect(message(rules({ enableWhenExpression: 'true' }))).toContain('shows it only when both hold');
    expect(message(rules({ enableWhenExpression: 'X', enableWhenExpressionMeta: { of: 'X', language: 'text/cql-identifier' } }))).toContain('uses the enableWhen[] rules alone');
  });
});

describe('XLSForm export', () => {
  const unwritable = { question: 'n', operator: '=', answerQuantity: { value: 1, unit: 'mg' } };
  const writable = { question: 'n', operator: '<', answerInteger: 9 };
  const made = "%resource.item.where(linkId='n').answer.value > 5";
  const run = (enableWhen, expression, language = 'text/fhirpath') => {
    const q = { resourceType: 'Questionnaire', status: 'draft', item: [
      { linkId: 'n', type: 'integer', text: 'N' },
      { linkId: 'b', type: 'string', text: 'B', ...(enableWhen ? { enableWhen: [enableWhen] } : {}), extension: [{ url: EWE, valueExpression: { language, expression } }] },
    ] };
    const issues = [];
    const row = rowsToObjects(toSheets(q, { issues, fhirpath: fp }).survey).rows.find((r) => r.name === 'b');
    return { relevant: row.relevant || '', said: issues.filter((i) => i.nodeId === 'b').map((i) => i.message).join(' | ') };
  };
  it('writes what it can and says which side is missing', () => {
    expect(run(writable, made)).toEqual({ relevant: '(${n} > 5) and (${n} < 9)', said: '' });
    const onlyExpression = run(unwritable, made);
    expect(onlyExpression.relevant).toBe('${n} > 5');
    expect(onlyExpression.said).toContain('Only the enableWhenExpression of this question is exported');
    const onlyRules = run(writable, '%patient.age > 5');
    expect(onlyRules.relevant).toBe('${n} < 9');
    expect(onlyRules.said).toContain('only its enableWhen rules are exported');
    const neither = run(unwritable, '%patient.age > 5');
    expect(neither.relevant).toBe('');
    expect(neither.said).toContain('exported without a condition');
    expect(neither.said).not.toContain('only its enableWhen rules');
  });
  it('a blank expression is no condition; another language is left out beside rules', () => {
    expect(run(writable, '  ')).toEqual({ relevant: '${n} < 9', said: '' });
    const cql = run(writable, made, 'text/cql-identifier');
    expect(cql.relevant).toBe('${n} < 9');
    expect(cql.said).toContain('is not FHIRPath');
    const nothing = run(unwritable, made, 'text/cql-identifier');
    expect(nothing.relevant).toBe('');
    expect(nothing.said).toContain('is not FHIRPath: it is exported without a condition');
    expect(run(null, made).said).toBe('');
    expect(run(null, made, 'text/cql-identifier').said).not.toContain('is not FHIRPath'); // only beside rules
  });
});
