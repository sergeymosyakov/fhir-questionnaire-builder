// @vitest-environment jsdom
// A blur must drop the pending search, or its result reopens a closed dropdown.
import { describe, it, expect, vi } from 'vitest';

const searchFhir = vi.fn(async () => [{ id: '1', display: 'Ann' }]);
vi.mock('../js/fhir/fhir-search.js', () => ({ searchFhir }));
const { createRefSearchAutocomplete } = await import('../js/ui/ref-search.js');

describe('ref-search', () => {
  it('does not reopen after blur while a search was still debouncing', async () => {
    vi.useFakeTimers();
    const input = document.createElement('input');
    document.body.appendChild(input);
    createRefSearchAutocomplete(input, { getResourceType: () => 'Patient', onSelect: () => {} });
    input.value = 'an';
    input.dispatchEvent(new Event('input'));
    input.dispatchEvent(new Event('blur'));
    await vi.advanceTimersByTimeAsync(1000);
    expect(searchFhir).not.toHaveBeenCalled();
    const drop = document.querySelector('[data-testid="ref-search-drop"]'); // not on the page at all until a search shows it
    expect(!drop || drop.style.display === 'none').toBe(true);
    vi.useRealTimers();
  });
});
