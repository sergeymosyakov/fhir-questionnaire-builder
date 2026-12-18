// ── Unit tests: validator base / local / registry / bootstrap ────────────────
import { describe, it, expect, afterEach, vi } from 'vitest';
import { Validator }         from '../js/fhir/validators/base.js';
import { LocalValidator }    from '../js/fhir/validators/local.js';
import { AuditValidator }    from '../js/fhir/validators/audit.js';
import { ValidatorRegistry } from '../js/fhir/validators/registry.js';
import { initValidators }    from '../js/fhir/validators/init.js';
import { serverConfig, DefaultConfigProvider } from '../js/fhir/server-config.js';
import { AppEvents, EventState } from '../js/events.js';

describe('Validator base class', () => {
  it('returns [] without calling _run() when disabled', async () => {
    const ran = vi.fn(async () => [{ severity: 'error', nodeId: 'x', message: 'm' }]);
    class V extends Validator { get id() { return 'v'; } get name() { return 'V'; } _run(...a) { return ran(...a); } }
    const v = new V();
    v.enabled = false;
    expect(await v.run({}, [], {})).toEqual([]);
    expect(ran).not.toHaveBeenCalled();
  });

  it('delegates to _run() when enabled', async () => {
    class V extends Validator { get id() { return 'v'; } get name() { return 'V'; } async _run() { return [{ severity: 'warning', nodeId: 'n', message: 'm' }]; } }
    const v = new V();
    expect(await v.run({}, [], {})).toHaveLength(1);
  });

  it('throws if name is not implemented', () => {
    const v = new Validator();
    expect(() => v.name).toThrow();
  });

  it('defaults: enabled=true, type="local", advisory=false, _run()=[]', async () => {
    const v = new Validator();
    expect(v.enabled).toBe(true);
    expect(v.type).toBe('local');
    expect(v.advisory).toBe(false);
    expect(await v._run({}, [], {})).toEqual([]);
  });
});

describe('LocalValidator', () => {
  it('exposes the expected id/name/type', () => {
    const v = new LocalValidator({ name: 'Built-in' });
    expect(v.id).toBe('local');
    expect(v.name).toBe('Built-in');
    expect(v.type).toBe('local');
  });

  it('surfaces validateTree issues (que-0 name warning)', async () => {
    const v = new LocalValidator();
    const issues = await v.run({ name: 'badname' }, [], {});
    expect(Array.isArray(issues)).toBe(true);
    expect(issues).toContainEqual(expect.objectContaining({ severity: 'warning', message: expect.stringMatching(/que-0/) }));
  });

  it('returns no que-0 warning for a conforming name', async () => {
    const v = new LocalValidator();
    const issues = await v.run({ name: 'GoodName' }, [], {});
    expect(issues).not.toContainEqual(expect.objectContaining({ message: expect.stringMatching(/que-0/) }));
  });

  it('surfaces a modifierExtension warning from the questJson root', async () => {
    const v = new LocalValidator();
    const questJson = {
      name: 'GoodName',
      modifierExtension: [{ url: 'https://example.org/mod', valueBoolean: true }],
    };
    const issues = await v.run(questJson, [], {});
    expect(issues).toContainEqual(expect.objectContaining({ severity: 'warning', message: expect.stringMatching(/modifierExtension/) }));
  });

  it('emits no modifierExtension warning when the questJson root has none', async () => {
    const v = new LocalValidator();
    const issues = await v.run({ name: 'GoodName' }, [], {});
    expect(issues).not.toContainEqual(expect.objectContaining({ message: expect.stringMatching(/modifierExtension/) }));
  });
});

describe('AuditValidator', () => {
  it('exposes the expected id/name/type and is advisory (excluded from export/import)', () => {
    const v = new AuditValidator();
    expect(v.id).toBe('audit');
    expect(v.name).toBe('Quality audit');
    expect(v.type).toBe('local');
    expect(v.advisory).toBe(true);
  });

  it('surfaces auditTree issues for the given tree', async () => {
    const v = new AuditValidator();
    const tree = [{ id: 'q1', type: 'item', enableWhen: [{ question: 'ghost', operator: '=', answerBoolean: true }] }];
    const issues = await v.run({}, tree, {});
    expect(issues).toContainEqual(expect.objectContaining({ nodeId: 'q1' }));
  });

  it('reads variables from EventState (questDoc.variables) to resolve %refs', async () => {
    const v = new AuditValidator();
    const tree = [{ id: 'q1', type: 'item', _calculatedExpr: "item.where(linkId='age').answer.exists()" }];

    // Without 'age' declared as a variable, the linkId-shaped reference is unknown.
    const before = await v.run({}, tree, {});
    expect(before).toContainEqual(expect.objectContaining({ nodeId: 'q1' }));

    // 'age' declared as a %variable — buildDepGraph excludes known variable names.
    EventState._set(AppEvents.APP_CONTEXT_READY, { questDoc: { variables: [{ name: 'age', expression: '30' }] } });
    const after = await v.run({}, tree, {});
    expect(after).toEqual([]);
  });
});

describe('ValidatorRegistry', () => {
  it('registers and lists validators', () => {
    const reg = new ValidatorRegistry();
    const v = new LocalValidator();
    reg.register(v);
    expect(reg.getAll()).toEqual([v]);
  });

  it('runs all validators in parallel and tags results', async () => {
    const reg = new ValidatorRegistry();
    class A extends Validator { get id() { return 'a'; } get name() { return 'A'; } async _run() { return [{ severity: 'error', nodeId: 'x', message: 'm' }]; } }
    const a = new A();
    reg.register(a);
    const results = await reg.runAll({}, [], {});
    expect(results).toHaveLength(1);
    expect(results[0].validator).toBe(a);
    expect(results[0].issues).toHaveLength(1);
    expect(results[0].error).toBeNull();
  });

  it('captures per-validator errors without rejecting', async () => {
    const reg = new ValidatorRegistry();
    class Boom extends Validator { get id() { return 'boom'; } get name() { return 'Boom'; } async _run() { throw new Error('kaboom'); } }
    reg.register(new Boom());
    const results = await reg.runAll({}, [], {});
    expect(results[0].issues).toEqual([]);
    expect(results[0].error).toBeInstanceOf(Error);
    expect(results[0].error.message).toBe('kaboom');
  });
});

describe('initValidators', () => {
  afterEach(() => { serverConfig._clear(); vi.unstubAllGlobals(); });

  it('registers local + external validators from config.json', async () => {
    serverConfig.register(new DefaultConfigProvider({
      validators: [
        { type: 'local', name: 'Built-in' },
        { type: 'external', name: 'HAPI FHIR', url: 'https://hapi.fhir.org/baseR4' },
      ],
    }));
    const { validatorRegistry } = await import('../js/fhir/validators/registry.js');
    const before = validatorRegistry.getAll().length;
    await initValidators({ localEnabled: true, externalEnabled: true, getFhirTarget: () => 'R4' });
    const added = validatorRegistry.getAll().slice(before);
    expect(added.map(v => v.id)).toContain('local');
    expect(added.map(v => v.id)).toContain('external');
    const ext = added.find(v => v.id === 'external');
    expect(ext.enabled).toBe(true);
    expect(ext.name).toBe('HAPI FHIR R4');
  });

  it('falls back to a local validator when no validators configured', async () => {
    // No providers registered — serverConfig.getParsed('validators') returns null
    const { validatorRegistry } = await import('../js/fhir/validators/registry.js');
    const before = validatorRegistry.getAll().length;
    await initValidators({ localEnabled: true });
    const added = validatorRegistry.getAll().slice(before);
    // audit registers first (no config.json dependency), local follows after serverConfig.ready()
    expect(added.map(v => v.id)).toEqual(['audit', 'local']);
    expect(added.find(v => v.id === 'local').enabled).toBe(true);
  });

  it('skips external definitions that have no url', async () => {
    serverConfig.register(new DefaultConfigProvider({
      validators: [{ type: 'external', name: 'No URL' }],
    }));
    const { validatorRegistry } = await import('../js/fhir/validators/registry.js');
    const before = validatorRegistry.getAll().length;
    await initValidators({});
    // Nothing config-driven added (external skipped, no local def) — audit is
    // not config.json-driven and is always registered regardless.
    const added = validatorRegistry.getAll().slice(before);
    expect(added.map(v => v.id)).toEqual(['audit']);
  });

  it('a config entry that throws after local was registered does not register local twice', async () => {
    serverConfig.register(new DefaultConfigProvider({
      validators: [{ type: 'local', name: 'Built-in' }, { type: 'external', name: 'Bad', url: 123 }],
    }));
    const { validatorRegistry } = await import('../js/fhir/validators/registry.js');
    const before = validatorRegistry.getAll().length;
    await initValidators({ localEnabled: true });
    expect(validatorRegistry.getAll().slice(before).filter(v => v.id === 'local')).toHaveLength(1);
  });

  it('registers the audit validator with its own enabled state, independent of local/external', async () => {
    const { validatorRegistry } = await import('../js/fhir/validators/registry.js');
    const before = validatorRegistry.getAll().length;
    await initValidators({ localEnabled: false, externalEnabled: false, auditEnabled: true });
    const added = validatorRegistry.getAll().slice(before);
    const audit = added.find(v => v.id === 'audit');
    expect(audit.enabled).toBe(true);
    expect(audit.name).toBe('Quality audit');
    expect(audit.type).toBe('local');
  });
});
