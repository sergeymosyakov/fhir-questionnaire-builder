// ── FHIR resource search autocomplete dropdown ────────────────────────────────
// Shared live-search UI: debounced searchFhir() call, dropdown of results,
// cancels a superseded in-flight request. Used by SdcPopulateModal (fixed
// Patient type) and ReferenceNode (dynamic resource type) — was duplicated
// in both before this extraction.
import { searchFhir } from '../fhir/fhir-search.js';
import { nextUid } from '../id.js';

const DEBOUNCE_MS = 350;
const BLUR_CLOSE_DELAY_MS = 150;

/**
 * @param {HTMLInputElement} input - the text field driving the search
 * @param {object} options
 * @param {() => string} options.getResourceType - current FHIR resource type (e.g. 'Patient')
 * @param {() => boolean} [options.isEnabled] - gate search on/off (e.g. no FHIR base configured)
 * @param {() => {fhirBase?: string, corsProxy?: string}} [options.getContext]
 * @param {(result: {id: string, display: string}, input: HTMLInputElement) => void} options.onSelect
 * @param {string} [options.extraClassName] - extra class(es) on the dropdown element
 * @param {(input: HTMLInputElement, dropdown: HTMLElement) => void} [options.positionDrop] - custom positioning
 * @param {boolean} [options.searchOnFocus] - also search on focus if the input already has a value
 * @returns {{ close(): void, destroy(): void }}
 */
export function createRefSearchAutocomplete(input, options) {
  const {
    getResourceType,
    isEnabled = () => true,
    getContext = () => ({}),
    onSelect,
    extraClassName = '',
    searchOnFocus = false,
  } = options;

  const dropdown = document.createElement('div');
  dropdown.className = extraClassName ? `ref-search-drop ref-search-drop--floating ${extraClassName}` : 'ref-search-drop ref-search-drop--floating';
  dropdown.dataset.testid = 'ref-search-drop';
  dropdown.style.display = 'none';
  // joins the page when a search first shows it, so controls that are rebuilt without ever searching leave nothing behind
  dropdown.id = nextUid('ref-drop');
  dropdown.setAttribute('role', 'listbox');
  input.setAttribute('role', 'combobox');
  input.setAttribute('aria-autocomplete', 'list');
  input.setAttribute('aria-controls', dropdown.id);
  input.setAttribute('aria-expanded', 'false');
  const defaultPositionDrop = () => {
    const r = input.getBoundingClientRect();
    dropdown.style.top   = (r.bottom + 3) + 'px';
    dropdown.style.left  = r.left + 'px';
    dropdown.style.width = r.width + 'px';
  };
  const positionDrop = options.positionDrop
    ? () => options.positionDrop(input, dropdown)
    : defaultPositionDrop;

  let debounceTimer = null;
  let searchAbort = null;

  // Closing also drops the pending and in-flight search, or its result would reopen a dropdown nobody is looking at
  let active = -1; // the result the arrow keys are on
  const resultEls = () => [...dropdown.querySelectorAll('.ref-search-item')];
  const setActive = (i) => {
    const list = resultEls();
    if (!list.length) { active = -1; return; }
    active = (i + list.length) % list.length;
    list.forEach((el, n) => {
      el.classList.toggle('ref-search-item--active', n === active);
      el.setAttribute('aria-selected', String(n === active));
      if (n === active) { input.setAttribute('aria-activedescendant', el.id); el.scrollIntoView?.({ block: 'nearest' }); }
    });
  };
  const close = () => {
    clearTimeout(debounceTimer); searchAbort?.abort(); dropdown.style.display = 'none';
    active = -1; input.setAttribute('aria-expanded', 'false'); input.removeAttribute('aria-activedescendant');
  };
  const open  = () => {
    if (!input.isConnected) return; // the field was rebuilt while a search was pending: nobody is looking at its list
    if (!dropdown.isConnected) document.body.appendChild(dropdown);
    positionDrop(); dropdown.style.display = 'block'; input.setAttribute('aria-expanded', 'true');
  };

  const showResults = (results, query) => {
    dropdown.innerHTML = '';
    active = -1;
    if (!results.length) {
      const empty = document.createElement('div');
      empty.className = 'ref-search-empty';
      empty.dataset.testid = 'ref-search-empty';
      empty.textContent = query.trim() ? 'No results' : 'Type to search\u2026';
      dropdown.appendChild(empty);
    } else {
      results.forEach(r => {
        const item = document.createElement('button');
        item.type = 'button';
        item.className = 'ref-search-item';
        item.dataset.testid = 'ref-search-item';
        item.id = nextUid('ref-opt');
        item.setAttribute('role', 'option');
        item.setAttribute('aria-selected', 'false');
        item.tabIndex = -1; // reached with the arrow keys from the input, not with Tab
        item._result = r;
        const nameSpan = document.createElement('span');
        nameSpan.className = 'ref-search-name';
        nameSpan.textContent = r.display;
        const idSpan = document.createElement('span');
        idSpan.className = 'ref-search-id';
        idSpan.textContent = r.id;
        item.append(nameSpan, idSpan);
        item.addEventListener('mousedown', e => {
          e.preventDefault();
          onSelect(r, input);
          close();
        });
        dropdown.appendChild(item);
      });
    }
    open();
  };

  const doSearch = async (query) => {
    const resourceType = getResourceType();
    if (!resourceType || !isEnabled()) { close(); return; }
    searchAbort?.abort(); // supersede any still-in-flight search
    const controller = new AbortController();
    searchAbort = controller;
    const loading = document.createElement('div');
    loading.className = 'ref-search-empty';
    loading.dataset.testid = 'ref-search-loading';
    loading.textContent = 'Searching\u2026';
    dropdown.innerHTML = '';
    dropdown.appendChild(loading);
    open();
    try {
      const { fhirBase, corsProxy } = getContext();
      const results = await searchFhir(resourceType, query, 10, { fhirBase, corsProxy, signal: controller.signal });
      if (controller.signal.aborted) return; // a newer search superseded this one
      showResults(results, query);
    } catch (e) {
      if (controller.signal.aborted || e.name === 'AbortError') return;
      const err = document.createElement('div');
      err.className = 'ref-search-empty ref-search-error';
      err.dataset.testid = 'ref-search-error';
      err.textContent = e.message || 'Search failed';
      dropdown.innerHTML = '';
      dropdown.appendChild(err);
    }
  };

  input.addEventListener('keydown', (e) => {
    const shown = dropdown.style.display !== 'none';
    const hasResults = shown && resultEls().length > 0;
    if (e.key === 'ArrowDown' && hasResults) { e.preventDefault(); setActive(active + 1); }
    else if (e.key === 'ArrowUp' && hasResults) { e.preventDefault(); setActive(active < 0 ? resultEls().length - 1 : active - 1); }
    else if (e.key === 'Enter' && hasResults && active >= 0) { e.preventDefault(); onSelect(resultEls()[active]._result, input); close(); }
    else if (e.key === 'Escape' && shown) { e.stopPropagation(); close(); } // closes the list, not the dialog behind it
  });

  input.addEventListener('input', () => {
    clearTimeout(debounceTimer);
    const q = input.value.trim();
    if (!q) { close(); return; }
    debounceTimer = setTimeout(() => doSearch(q), DEBOUNCE_MS);
  });

  if (searchOnFocus) {
    input.addEventListener('focus', () => {
      if (input.value.trim()) doSearch(input.value.trim());
    });
  }

  input.addEventListener('blur', () => setTimeout(() => { if (document.activeElement !== input || !document.hasFocus()) close(); }, BLUR_CLOSE_DELAY_MS)); // a quick refocus keeps its search

  return {
    close,
    destroy() {
      clearTimeout(debounceTimer);
      searchAbort?.abort();
      dropdown.remove();
    },
  };
}
