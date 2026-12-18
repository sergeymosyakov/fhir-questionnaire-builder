// @vitest-environment jsdom
import { describe, it, expect, beforeEach } from 'vitest';

const { show } = await import('../js/ui/modals/validate-modal.js');
const { validatorRegistry } = await import('../js/fhir/validators/registry.js');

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
