// Regression tests for findings of the review of js/fhir (validators, expression builder, extensions, check).
import { describe, it, expect, vi, afterEach } from 'vitest';

globalThis.document = globalThis.document || { addEventListener: () => {} };

const { literal, compare, logic } = await import('../js/fhir/expr-builder/model.js');
const { describeBlock } = await import('../js/fhir/expr-builder/describe.js');
const { parseExpression } = await import('../js/fhir/expr-builder/parse.js');
const { optionExtensions } = await import('../js/fhir/item-extensions/options/index.js');
const { REDCapCompatValidator } = await import('../js/fhir/validators/redcap-compat.js');
const { ExternalValidator } = await import('../js/fhir/validators/external.js');
const { describeWhen } = await import('../js/fhir/check/enabled.js');
const { FHIR } = await import('../js/fhir/urls/fhir.js');
const { hasAnswer, valueAccessor } = await import('../js/fhir/expr-builder/value-paths.js');
const fhirpath = (await import('fhirpath')).default;

describe('expression builder', () => {
  it('describes xor as XOR, not AND', () => {
    const a = compare('=', literal('integer', 1), literal('integer', 1));
    const b = compare('=', literal('integer', 2), literal('integer', 2));
    expect(describeBlock(logic('xor', [a, b]))).toContain(' XOR ');
  });

  it('a built-in method name is not mistaken for a block function', () => {
    for (const fn of ['toString', 'valueOf', 'hasOwnProperty']) {
      const r = parseExpression(`%resource.repeat(item).where(linkId='a').${fn}()`, fhirpath);
      expect(JSON.stringify(r)).not.toContain('native code');
      expect(r?.kind).not.toBe('elements');
    }
  });
});

const written = (node, key) => { const out = {}; optionExtensions.apply(node, key, out); return out.extension || []; };

describe('option extensions', () => {
  it('an option whose code is "constructor" does not pick up an inherited property', () => {
    expect(written({ _optionOrdinals: { a: 1 } }, 'constructor')).toEqual([]);
    expect(written({ _optionOrdinals: { a: 1 } }, 'a')).toHaveLength(1);
  });
});

describe('option extensions on import', () => {
  it('keeps the value of an option coded "__proto__"', () => {
    const node = {};
    optionExtensions.read({ answerOption: [
      { valueCoding: { code: '__proto__' }, extension: [{ url: FHIR.ordinalValue, valueDecimal: 3 }] },
      { valueCoding: { code: 'a' }, extension: [{ url: FHIR.ordinalValue, valueDecimal: 4 }] },
    ] }, node);
    expect(written(node, '__proto__')).toHaveLength(1);
    expect(written(node, 'constructor')).toEqual([]);
  });
});

describe('value paths', () => {
  it('an item type named like a built-in has no answer', () => {
    expect(hasAnswer('constructor')).toBe(false);
    expect(valueAccessor('toString')).toBeNull();
    expect(valueAccessor('string')).toBeTruthy();
  });
});

describe('REDCap compatibility validator', () => {
  it('survives a null extension entry', async () => {
    const q = { resourceType: 'Questionnaire', item: [{ linkId: 'a', type: 'string', extension: [null] }] };
    await expect(new REDCapCompatValidator()._run(q, [], {})).resolves.toBeDefined();
  });

  it('survives an extension without a url', async () => {
    const q = { resourceType: 'Questionnaire', item: [{ linkId: 'a', type: 'string', extension: [{ valueString: 'x' }] }] };
    await expect(new REDCapCompatValidator()._run(q, [], {})).resolves.toBeDefined();
  });
});

describe('ExternalValidator retries', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('never means zero attempts', () => {
    expect(new ExternalValidator({ name: 'x', url: 'https://x', retries: 0 })._retries).toBe(1);
    expect(new ExternalValidator({ name: 'x', url: 'https://x', retries: NaN })._retries).toBe(3);
  });

  it('a 429 is retried instead of failing at once', async () => {
    vi.useFakeTimers();
    const ok = { ok: true, status: 200, json: async () => ({ resourceType: 'OperationOutcome', issue: [] }), headers: { get: () => 'application/fhir+json' }, text: async () => '' };
    const busy = { ok: false, status: 429, statusText: 'Too Many', text: async () => '', headers: { get: () => null } };
    const post = vi.fn().mockResolvedValueOnce(busy).mockResolvedValueOnce(ok);
    vi.stubGlobal('fetch', vi.fn(async (url, opts) => (String(url).includes('config.json') ? { ok: true, json: async () => ({}) } : post(url, opts))));
    const v = new ExternalValidator({ name: 'x', url: 'https://x/validate', retries: 2 });
    const run = v._run({ resourceType: 'Questionnaire', status: 'draft', item: [] }, [], {});
    await vi.advanceTimersByTimeAsync(5000);
    await expect(run).resolves.toBeDefined();
    expect(post).toHaveBeenCalledTimes(2);
    vi.useRealTimers();
  });
});

describe('describeWhen (Form Check report)', () => {
  const name = (id) => id;
  it('shows date, quantity and reference values', () => {
    const node = { enableWhen: [
      { question: 'dob', operator: '>', answerDate: '2000-01-01' },
      { question: 'w', operator: '=', answerQuantity: { value: 5, unit: 'kg' } },
      { question: 'r', operator: '=', answerReference: { reference: 'Patient/1' } },
    ] };
    expect(describeWhen(node, name)).toBe('dob > 2000-01-01 and w = 5 kg and r = Patient/1');
  });
});
