// @vitest-environment jsdom
import { describe, it, expect, vi } from 'vitest';

vi.mock('../js/ui/toast.js', () => ({ showError: vi.fn(), showWarn: vi.fn(), showInfo: vi.fn() }));

const { APPEARANCE_SECTIONS } = await import('../js/ui/modals/appearance-sections/registry.js');
await import('../js/ui/modals/appearance-sections/index.js');
const { constraintModal } = await import('../js/ui/modals/constraint-modal.js');
const { TEXT_VALIDATION_EXT } = await import('../js/fhir/converters/redcap/validation-types.js');
const { APP_URL } = await import('../js/fhir/urls/app.js');

describe('Appearance style section', () => {
  const build = () => {
    const sec = APPEARANCE_SECTIONS.find(s => s.constructor.name === 'StyleSection');
    const host = document.createElement('div');
    host.append(sec.build({ draftStyle: 'color: red' }));
    document.body.append(host);
    return host;
  };

  it('every control has an accessible name', () => {
    const host = build();
    for (const input of host.querySelectorAll('input, textarea, button')) {
      const named = input.getAttribute('aria-label') || (input.id && host.querySelector(`label[for="${input.id}"]`)) || input.textContent.trim();
      expect(named, input.outerHTML).toBeTruthy();
    }
    host.remove();
  });

  it('the Bold, Italic and Color labels point at their inputs', () => {
    const host = build();
    for (const [text, id] of [['Bold', '_am_bold'], ['Italic', '_am_italic'], ['Color', '_am_color']]) {
      const label = [...host.querySelectorAll('label')].find(l => l.textContent === text);
      expect(label.htmlFor).toBe(id);
      expect(host.querySelector('#' + id)).not.toBeNull();
    }
    host.remove();
  });
});

describe('constraint modal focus', () => {
  const open = () => {
    const node = { constraint: [], title: 'T', id: 'q' };
    constraintModal.open(node, {}, vi.fn());
    document.body.append(constraintModal.backdrop);
    return node;
  };

  it('adding a constraint moves focus to its key field', () => {
    open();
    constraintModal.body.querySelector('[data-testid=constraint-add-btn]').click();
    expect(document.activeElement).toBe(constraintModal.body.querySelector('[data-testid=constraint-card-0] .constraint-inp'));
  });

  it('removing the last constraint moves focus to the add button instead of the page', () => {
    open();
    constraintModal.body.querySelector('[data-testid=constraint-add-btn]').click();
    constraintModal.body.querySelector('[data-testid=constraint-rm-btn-0]').click();
    expect(document.activeElement).toBe(constraintModal.body.querySelector('[data-testid=constraint-add-btn]'));
  });
});

describe('text-validation extension URL', () => {
  it('lives under the REDCap namespace', () => {
    expect(TEXT_VALIDATION_EXT).toBe(APP_URL.redcapNs + 'text-validation');
  });
});
