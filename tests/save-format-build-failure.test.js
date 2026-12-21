// @vitest-environment jsdom
// A format whose build() throws must not leave the save flow hanging.
import { describe, it, expect, vi } from 'vitest';

const showError = vi.fn();
vi.mock('../js/ui/toast.js', () => ({ showError, showWarn: vi.fn(), showInfo: vi.fn(), showPrompt: vi.fn() }));
vi.mock('../js/ui/modals/validate-modal.js', () => ({ show: (_t, _m, o) => o.onExport(), close: vi.fn() }));
vi.mock('../js/fhir/export.js', () => ({ buildFHIRObject: () => ({ resourceType: 'Questionnaire', item: [] }) }));

const { formatRegistry } = await import('../js/fhir/format-registry.js');
const { saveFormatModal } = await import('../js/ui/modals/save-format-modal.js');

describe('export with a build() that throws', () => {
  it('shows the error and finishes the flow', () => {
    const fmt = { id: 'boom', label: 'Boom', isBuilderVersion: false, metaVersion: null, ext: 'x', mimeType: 'text/plain', build() { throw new Error('nope'); } };
    formatRegistry.register(fmt);
    const finish = vi.spyOn(saveFormatModal, '_finish');
    saveFormatModal._deps = { fileName: 'f', tree: [], values: {} };
    saveFormatModal._exportWithFormat(fmt);
    expect(showError).toHaveBeenCalledWith(expect.stringContaining('nope'));
    expect(finish).toHaveBeenCalled();
  });
});
