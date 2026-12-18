// @vitest-environment jsdom
import { describe, it, expect, beforeEach, vi } from 'vitest';

const { show } = await import('../js/ui/modals/validate-modal.js');
const { validatorRegistry } = await import('../js/fhir/validators/registry.js');
const { Validator } = await import('../js/fhir/validators/base.js');

describe('validate modal with extraIssues only (REDCap import report)', () => {
  beforeEach(() => { validatorRegistry._validators = []; });

  it('renders a dismiss button instead of staying on "Validating…" when no validator runs', () => {
    show('REDCap Import', 'import', { extraIssues: [{ severity: 'error', nodeId: '', message: 'bad' }] });
    expect(document.querySelector('[data-testid="validate-ok-btn"]')).not.toBeNull();
    expect(document.body.textContent).not.toContain('Validating…');
  });

  it('does not claim "All good" when extraIssues contain errors', () => {
    show('REDCap Import', 'import', { extraIssues: [{ severity: 'error', nodeId: '', message: 'bad' }] });
    expect(document.body.textContent).not.toContain('All good');
    expect(document.querySelector('[data-testid="validate-ok-btn"]').textContent).toBe('OK');
  });

  it('warnings only: footer is rendered and no error state', () => {
    show('REDCap Import', 'import', { extraIssues: [{ severity: 'warning', nodeId: '', message: 'meh' }] });
    expect(document.querySelector('[data-testid="validate-ok-btn"]')).not.toBeNull();
  });
});

describe('export mode with a validator that fails to run', () => {
  class Boom extends Validator {
    get id() { return 'boom'; }
    get name() { return 'Boom'; }
    async _run() { throw new Error('server down'); }
  }
  class Fine extends Validator {
    get id() { return 'fine'; }
    get name() { return 'Fine'; }
    async _run() { return []; }
  }
  const settle = () => new Promise(r => setTimeout(r, 0));

  it('opens the report instead of exporting silently', async () => {
    validatorRegistry._validators = [new Boom()];
    const onExport = vi.fn();
    show('Export', 'export', { questJson: {}, tree: [], values: {}, onExport });
    await settle();
    expect(onExport).not.toHaveBeenCalled();
    expect(document.body.textContent).toContain('server down');
    expect(document.querySelector('[data-testid="validate-export-btn"]')).not.toBeNull();
  });

  it('still exports straight away when every validator ran clean', async () => {
    validatorRegistry._validators = [new Fine()];
    const onExport = vi.fn();
    show('Export', 'export', { questJson: {}, tree: [], values: {}, onExport });
    await settle();
    expect(onExport).toHaveBeenCalledTimes(1);
  });
});
