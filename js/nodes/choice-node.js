// ── ChoiceNode / RadioNode / OpenChoiceNode ───────────────────────────────────
// Closed/open answer-list questions.
// Optional FHIR-imported: _optionOrdinals, _optionPrefixes, _optionExclusives,
//   _optionWeights, _answerMedias, _choiceOrientation,
//   _answerValueSet, _openLabel, _initialSelected, _choiceColumns
import { ItemNode } from './item-node.js';
import { NODE_REGISTRY } from './registry.js';
import { BaseNode, createWrap } from './base-node.js';
import { terminologyService } from '../fhir/terminology-service.js';
import { nextUid } from '../id.js';
import { joinCodes, splitCodes } from '../fhir/checklist-codec.js';
import { isCoded, openChoiceText, pickedValue, matchesOption } from '../fhir/open-choice-value.js';
import {
  _nodeOpts, _evalAnswerOpts, translateOpts, _resolveColValue, _findRawOpt,
  _getColDisplayLabel, _buildColHeader, _buildColRow, _appendOptionExtras,
  _buildAtableControl, siblingSelectedCodes, filterSiblingSelected, baseRowId,
} from './choice-helpers.js';

let radioGroups = 0;

/** Position a portal dropdown below (or above) its anchor; copy font-size from fontSrc. */
function _positionDropEl(dropEl, anchor, fontSrc) {
  const rect = anchor.getBoundingClientRect();
  const vh = window.innerHeight;
  const spaceBelow = vh - rect.bottom - 4;
  const spaceAbove = rect.top - 4;
  const maxAllowed = parseInt(getComputedStyle(dropEl).maxHeight) || 200;
  dropEl.style.left     = rect.left + 'px';
  dropEl.style.minWidth = rect.width + 'px';
  dropEl.style.fontSize = getComputedStyle(fontSrc || anchor).fontSize;
  const cap = Math.min(maxAllowed, Math.max(spaceBelow >= Math.min(maxAllowed, spaceAbove) ? spaceBelow : spaceAbove, 60));
  dropEl.style.maxHeight = cap + 'px';
  if (spaceBelow >= Math.min(maxAllowed, spaceAbove)) {
    dropEl.style.top = (rect.bottom + 2) + 'px';
  } else {
    dropEl.style.top = Math.max(4, rect.top - Math.min(cap, dropEl.offsetHeight || cap) - 2) + 'px';
  }
  return rect;
}

export class ChoiceNode extends ItemNode {
  constructor(data = {}) {
    super(data);
    this.itemType = 'select';
  }

  buildControl(ctx) {
    const node = this;
    const { getValue, setValue, onChange, _reCalc } = ctx;
    const wrap = createWrap();

    let selected = getValue(node.id) || '';
    let opts     = translateOpts(node, _evalAnswerOpts(node, ctx._fpCtx, ctx.qrAt?.(ctx.instancePath)), ctx);
    // Repeating select: hide codes already chosen in sibling rows (keep own).
    if (node.repeats) {
      opts = filterSiblingSelected(opts, selected, siblingSelectedCodes(baseRowId(node.id), node.id, getValue));
    }
    // display cache for codes selected via live lookup — stored on node to survive re-renders
    if (!node._lookupDisplayCache) node._lookupDisplayCache = {};

    const trigger = document.createElement('div');
    trigger.className = 'sc-trigger';
    trigger.tabIndex  = 0;
    // ARIA combobox semantics (a11y).
    trigger.setAttribute('role', 'combobox');
    trigger.setAttribute('aria-haspopup', 'listbox');
    trigger.setAttribute('aria-expanded', 'false');
    {
      const nm = String(node.title || '').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
      if (nm) trigger.setAttribute('aria-label', nm);
    }

    const textSpan = document.createElement('span');
    textSpan.className = 'sc-trigger-text';
    trigger.appendChild(textSpan);

    const setLabel = () => {
      const found = opts.find(o => o.code === selected);
      if (found) {
        let label = _getColDisplayLabel(node, found.code, found.display || found.code);
        if (node._optionPrefixes && node._optionPrefixes[found.code] !== undefined)
          label = node._optionPrefixes[found.code] + '\u00A0' + label;
        if (node._optionOrdinals && node._optionOrdinals[found.code] !== undefined)
          label += '\u00A0(' + node._optionOrdinals[found.code] + ')';
        textSpan.textContent = label;
        trigger.classList.remove('sc-trigger--empty');
      } else if (selected && node._lookupDisplayCache[selected]) {
        textSpan.textContent = node._lookupDisplayCache[selected];
        trigger.classList.remove('sc-trigger--empty');
      } else {
        textSpan.textContent = '\u2014 select \u2014';
        trigger.classList.add('sc-trigger--empty');
      }
    };
    setLabel();

    let dropEl = null;
    let _open  = false;
    let _activeIdx = -1;
    const _uid = nextUid('csel');

    const close = () => {
      if (dropEl) { dropEl.remove(); dropEl = null; }
      _open = false;
      _activeIdx = -1;
      trigger.setAttribute('aria-expanded', 'false');
      trigger.removeAttribute('aria-activedescendant');
      document.removeEventListener('mousedown', _onOutside, true);
      document.removeEventListener('keydown', _onKey, true);
    };

    const _onOutside = e => {
      if (!wrap.contains(e.target) && !dropEl?.contains(e.target)) close();
    };

    const _pick = code => {
      selected = code;
      setValue(node.id, code);
      setLabel();
      _reCalc(); onChange(); BaseNode.notifyChanged(ctx.bus);
      close();
      trigger.focus();
    };

    // Keyboard navigation (standard dropdown): highlight an option and pick it.
    const _optEls = () => dropEl ? [...dropEl.querySelectorAll('[role="option"]')] : [];
    const _setActive = (idx) => {
      const optEls = _optEls();
      if (!optEls.length) return;
      _activeIdx = Math.max(0, Math.min(idx, optEls.length - 1));
      optEls.forEach((o, i) => {
        if (!o.id) o.id = _uid + '-opt-' + i;
        o.classList.toggle('oc-opt--active', i === _activeIdx);
      });
      trigger.setAttribute('aria-activedescendant', optEls[_activeIdx].id);
      optEls[_activeIdx].scrollIntoView({ block: 'nearest' });
    };
    const _onKey = e => {
      if (!_open) return;
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); trigger.focus(); return; }
      const optEls = _optEls();
      if (!optEls.length) return;
      if (e.key === 'ArrowDown')    { e.preventDefault(); e.stopPropagation(); _setActive(_activeIdx + 1); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); e.stopPropagation(); _setActive(_activeIdx - 1); }
      else if (e.key === 'Home')    { e.preventDefault(); e.stopPropagation(); _setActive(0); }
      else if (e.key === 'End')     { e.preventDefault(); e.stopPropagation(); _setActive(optEls.length - 1); }
      else if (e.key === 'Enter') {
        e.preventDefault(); e.stopPropagation();
        const el = optEls[_activeIdx] || opts[0];
        if (el && el.dataset.code !== undefined) _pick(el.dataset.code);
      }
    };

    const _buildOpts = (container, filter = '') => {
      const q   = filter.toLowerCase();
      const cols = node._choiceColumns;
      if (cols && cols.length) container.appendChild(_buildColHeader(cols));
      for (const { code, display } of opts) {
        const label = display || code;
        if (q && !label.toLowerCase().includes(q) && !code.toLowerCase().includes(q)) continue;
        if (cols && cols.length) {
          const rawOpt = _findRawOpt(node, code);
          const row = _buildColRow(cols, rawOpt, code, display);
          row.setAttribute('role', 'option');
          row.setAttribute('aria-selected', String(code === selected));
          row.dataset.code = code;
          if (code === selected) row.classList.add('oc-opt--sel');
          row.addEventListener('mousedown', e => { e.preventDefault(); _pick(code); });
          container.appendChild(row);
        } else {
          const opt   = document.createElement('div');
          opt.className = 'oc-opt';
          opt.setAttribute('role', 'option');
          opt.setAttribute('aria-selected', String(code === selected));
          opt.dataset.code = code;
          if (node._optionPrefixes && node._optionPrefixes[code] !== undefined) {
            const pfx = document.createElement('span');
            pfx.className = 'option-prefix';
            pfx.textContent = node._optionPrefixes[code] + '\u00A0';
            opt.appendChild(pfx);
          }
          if (node._optionOrdinals && node._optionOrdinals[code] !== undefined) {
            opt.appendChild(document.createTextNode(label));
            const ord = document.createElement('span');
            ord.className = 'option-ordinal';
            ord.textContent = '\u00A0(' + node._optionOrdinals[code] + ')';
            opt.appendChild(ord);
          } else {
            opt.appendChild(document.createTextNode(label));
          }
          _appendOptionExtras(opt, node, code);
          if (code === selected) opt.classList.add('oc-opt--sel');
          opt.addEventListener('mousedown', e => { e.preventDefault(); _pick(code); });
          container.appendChild(opt);
        }
      }
    };

    const _fillDropDefault = () => {
      _buildOpts(dropEl);
    };

    const _fillDropAutocomplete = () => {
      const searchInput = document.createElement('input');
      searchInput.type = 'text';
      searchInput.className = 'oc-search';
      searchInput.placeholder = 'Search\u2026';
      searchInput.dataset.testid = 'autocomplete-search';
      const listBox = document.createElement('div');
      _buildOpts(listBox);
      searchInput.addEventListener('input', () => {
        listBox.innerHTML = '';
        _buildOpts(listBox, searchInput.value);
      });
      dropEl.appendChild(searchInput);
      dropEl.appendChild(listBox);
      requestAnimationFrame(() => searchInput.focus());
    };

    const _fillDropLookup = () => {
      const searchInput = document.createElement('input');
      searchInput.type = 'text';
      searchInput.className = 'oc-search';
      searchInput.placeholder = 'Search codes\u2026';
      searchInput.dataset.testid = 'lookup-search';
      const statusEl = document.createElement('div');
      statusEl.className = 'oc-lookup-status';
      statusEl.dataset.testid = 'lookup-status';
      statusEl.style.display = 'none';
      const listBox = document.createElement('div');
      let _lookupTimer = null;
      let _lookupSeq = 0; // a slower earlier search must not overwrite a newer one
      const _doLookup = filter => {
        clearTimeout(_lookupTimer);
        const seq = ++_lookupSeq;
        statusEl.textContent = 'Searching\u2026';
        statusEl.style.display = '';
        listBox.innerHTML = '';
        _lookupTimer = setTimeout(async () => {
          if (!node._answerValueSet) { statusEl.textContent = 'No ValueSet configured'; statusEl.style.display = ''; return; }
          try {
            const service = ctx.terminology || terminologyService;
            const serverUrl = service.getServer(node, ctx.questMeta ?? null);
            const results = await service.expandWithFilter(node._answerValueSet, serverUrl, filter);
            if (seq !== _lookupSeq) return;
            statusEl.textContent = results.length ? '' : 'No results';
            statusEl.style.display = results.length ? 'none' : '';
            listBox.innerHTML = '';
            for (const { code, display } of results) {
              const opt = document.createElement('div');
              opt.className = 'oc-opt';
              opt.textContent = display || code;
              if (code === selected) opt.classList.add('oc-opt--sel');
                opt.addEventListener('mousedown', e => {
                  e.preventDefault();
                  node._lookupDisplayCache[code] = display || code;
                  _pick(code);
                });
              listBox.appendChild(opt);
            }
            _reposition();
          } catch (err) {
            if (seq !== _lookupSeq) return;
            statusEl.textContent = '\u2717 ' + (err.message || 'Search failed');
            statusEl.style.display = '';
            listBox.innerHTML = '';
          }
        }, filter.trim() ? 300 : 0);
      };
      searchInput.addEventListener('input', () => _doLookup(searchInput.value));
      dropEl.appendChild(searchInput);
      dropEl.appendChild(statusEl);
      dropEl.appendChild(listBox);
      requestAnimationFrame(() => { searchInput.focus(); _doLookup(''); });
    };

    const _reposition = () => {
      if (!dropEl) return;
      const rect = _positionDropEl(dropEl, trigger);
      if (node._choiceColumns && node._choiceColumns.length) {
        dropEl.style.minWidth = rect.width + 'px';
        dropEl.style.width = 'auto';
      } else {
        dropEl.style.width = rect.width + 'px';
      }
    };

    const openDrop = () => {
      if (dropEl) { close(); return; }
      dropEl = document.createElement('div');
      dropEl.className = 'oc-drop';
      dropEl.setAttribute('role', 'listbox');

      switch (node._itemControl) {
        case 'autocomplete': _fillDropAutocomplete(); break;
        case 'lookup':       _fillDropLookup();       break;
        default:             _fillDropDefault();      break;
      }

      document.body.appendChild(dropEl);
      _open = true;
      trigger.setAttribute('aria-expanded', 'true');
      trigger.setAttribute('aria-controls', dropEl.id || (dropEl.id = _uid + '-list'));
      _reposition();
      document.addEventListener('mousedown', _onOutside, true);
      // Standard dropdown gets keyboard navigation; search variants keep their
      // own text-input-focused behaviour.
      if (node._itemControl !== 'autocomplete' && node._itemControl !== 'lookup') {
        document.addEventListener('keydown', _onKey, true);
        const optEls = _optEls();
        const sel = optEls.findIndex(o => o.dataset.code === selected);
        _setActive(sel >= 0 ? sel : 0);
      }
    };

    trigger.addEventListener('click', openDrop);
    trigger.addEventListener('keydown', e => {
      if (_open) return; // while open, _onKey handles navigation
      if (e.key === 'Enter' || e.key === ' ' || e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        openDrop();
      }
    });

    wrap.appendChild(trigger);
    return wrap;
  }
}

export class RadioNode extends ItemNode {
  constructor(data = {}) {
    super(data);
    this.itemType = 'radio';
  }

  buildControl(ctx) {
    const node = this;
    const { getValue, setValue, onChange, _reCalc } = ctx;
    const wrap = createWrap();

    const opts = translateOpts(node, _evalAnswerOpts(node, ctx._fpCtx, ctx.qrAt?.(ctx.instancePath)), ctx);
    if (!opts.length) {
      const msg = document.createElement('span');
      msg.className = 'radio-no-opts';
      msg.textContent = '(no options)';
      wrap.appendChild(msg);
      return wrap;
    }

    if (node._columnCount > 1) {
      wrap.classList.add('ctrl-wrap--columns');
      wrap.style.setProperty('--col-count', node._columnCount);
    } else if (node._choiceOrientation === 'vertical') wrap.classList.add('ctrl-wrap--vertical');
    else if (node._choiceOrientation === 'horizontal') wrap.classList.add('ctrl-wrap--horizontal');

    const rbName = `radio_${node.id}_${++radioGroups}`; // per control: repeat entries and widgets share the linkId

    // itemControl=atable: one row for the question, answers as table columns.
    if (node._itemControl === 'atable') {
      wrap.appendChild(_buildAtableControl(opts, code => {
        const rb = document.createElement('input');
        rb.type = 'radio'; rb.name = rbName; rb.value = code;
        rb.checked = getValue(node.id) === code;
        rb.onchange = () => { if (rb.checked) { setValue(node.id, code); _reCalc(); onChange(); BaseNode.notifyChanged(ctx.bus); } };
        return rb;
      }));
      return wrap;
    }

    for (const { code, display } of opts) {
      const lbl = document.createElement('label');
      lbl.className = 'radio-label';
      const rb = document.createElement('input');
      rb.type = 'radio'; rb.name = rbName; rb.value = code;
      rb.checked = getValue(node.id) === code;
      rb.onchange = () => { if (rb.checked) { setValue(node.id, code); _reCalc(); onChange(); BaseNode.notifyChanged(ctx.bus); } };
      lbl.appendChild(rb);
      if (node._optionPrefixes && node._optionPrefixes[code] !== undefined) {
        const pfx = document.createElement('span');
        pfx.className = 'option-prefix';
        pfx.textContent = node._optionPrefixes[code] + '\u00A0';
        lbl.appendChild(pfx);
      }
      lbl.appendChild(document.createTextNode(display));
      if (node._optionOrdinals && node._optionOrdinals[code] !== undefined) {
        const ord = document.createElement('span');
        ord.className = 'option-ordinal';
        ord.textContent = '\u00A0(' + node._optionOrdinals[code] + ')';
        lbl.appendChild(ord);
      }
      _appendOptionExtras(lbl, node, code);
      wrap.appendChild(lbl);
    }
    return wrap;
  }
}

export class OpenChoiceNode extends ItemNode {
  constructor(data = {}) {
    super(data);
    this.itemType = 'open-choice';
  }

  buildControl(ctx) {
    const node = this;
    const { getValue, setValue, onChange, _reCalc } = ctx;
    const wrap = createWrap();

    const parsed = translateOpts(node, _evalAnswerOpts(node, ctx._fpCtx, ctx.qrAt?.(ctx.instancePath)), ctx);

    const box = document.createElement('div');
    box.className = 'oc-wrap';

    const el = document.createElement('input');
    el.type        = 'text';
    el.className   = 'oc-input';
    el.placeholder = node._openLabel || 'Choose or type\u2026';
    let current    = getValue(node.id);
    // A picked answer shows the label of the active language (the stored display may predate a language switch)
    el.value       = (isCoded(current) && parsed.find(o => o.code === current.code)?.display) || openChoiceText(current);
    el.autocomplete = 'off';

    // optionsOnly: no free-text allowed — input is read-only, acts as display
    const optionsOnly = node._answerConstraint === 'optionsOnly';
    if (optionsOnly) {
      el.readOnly = true;
      el.placeholder = node._openLabel || 'Choose\u2026';
      el.classList.add('choice-open-readonly');
    }

    const btn = document.createElement('button');
    btn.type      = 'button';
    btn.className = 'oc-btn';
    btn.innerHTML = '&#x25BE;';
    btn.dataset.tipTitle = 'Show options';

    // Picked from the list = coded answer (marker); typed text stays a string (soft hint if it equals an option)
    const badge = document.createElement('span');
    badge.className = 'oc-coded-badge';
    badge.dataset.testid = 'oc-coded-badge';
    badge.textContent = '\u2713';
    badge.dataset.tipTitle = 'Selected from the list';
    badge.dataset.tipBody  = 'Recorded as a coded answer.';
    const hint = document.createElement('div');
    hint.className = 'oc-match-hint';
    hint.dataset.testid = 'oc-match-hint';
    hint.textContent = 'Matches a listed option \u2014 pick it from the list to record it as a coded answer.';
    const refreshMarkers = () => {
      badge.hidden = !isCoded(current);
      hint.hidden  = !(typeof current === 'string' && matchesOption(current, parsed));
    };

    box.appendChild(el);
    box.appendChild(btn);
    box.appendChild(badge);

    let dropEl = null;
    let _open  = false;

    const close = () => {
      if (dropEl) { dropEl.remove(); dropEl = null; }
      _open = false;
      document.removeEventListener('mousedown', _onOutside, true);
    };

    const _onOutside = e => {
      if (!box.contains(e.target) && !dropEl?.contains(e.target)) close();
    };

    const _pick = opt => {
      current = pickedValue(opt, _findRawOpt(node, opt.code));
      el.value = openChoiceText(current);
      setValue(node.id, current);
      refreshMarkers();
      _reCalc(); onChange(); BaseNode.notifyChanged(ctx.bus);
      close();
      el.focus();
    };

    const openDrop = (filter = '') => {
      if (dropEl) dropEl.remove();
      const q = filter.toLowerCase();
      const matches = q
        ? parsed.filter(({ display, code }) => (display || code).toLowerCase().includes(q))
        : parsed;
      if (!matches.length) { _open = false; return; }

      dropEl = document.createElement('div');
      dropEl.className = 'oc-drop';
      for (const { display, code } of matches) {
        const label = display || code;
        const opt = document.createElement('div');
        opt.className = 'oc-opt';
        opt.textContent = label;
        if (isCoded(current) && current.code === code) opt.classList.add('oc-opt--sel');
        opt.addEventListener('mousedown', e => { e.preventDefault(); _pick({ display, code, system: matches.find(m => m.code === code)?.system }); });
        dropEl.appendChild(opt);
      }
      document.body.appendChild(dropEl);
      _open = true;
      _positionDropEl(dropEl, box, el);
      document.addEventListener('mousedown', _onOutside, true);
    };

    el.addEventListener('input', () => {
      if (optionsOnly) return;
      current = el.value;
      setValue(node.id, current);
      refreshMarkers();
      _reCalc(); onChange(); openDrop(el.value);
    });
    el.addEventListener('change', () => { BaseNode.notifyChanged(ctx.bus); });
    // a picked option opens the full list (to change the pick); typed text filters it
    el.addEventListener('focus', () => { if (parsed.length && !el.dataset.restoring) openDrop(isCoded(current) ? '' : el.value); });
    // the field keeps focus after a pick, so a later click must reopen the list itself
    el.addEventListener('click', () => { if (parsed.length && !_open) openDrop(isCoded(current) ? '' : el.value); });
    el.addEventListener('keydown', e => { if (e.key === 'Escape') close(); });
    btn.addEventListener('click', e => { e.stopPropagation(); if (_open) { close(); } else { el.focus(); openDrop(isCoded(current) ? '' : el.value); } });

    // a calculated result rewrites the value from outside: resync the control state
    node._syncOpenChoice = () => {
      current = getValue(node.id);
      el.value = openChoiceText(current);
      refreshMarkers();
    };
    refreshMarkers();
    wrap.appendChild(box);
    wrap.appendChild(hint);
    return wrap;
  }
}

export class ChecklistNode extends ItemNode {
  constructor(data = {}) {
    super(data);
    this.itemType = 'checklist';
    // Multi-select check-box is inherently multiple selection → always repeats:true.
    this.repeats = true;
  }

  supportsRepeat() { return false; }
  impliesRepeats() { return true; }

  buildControl(ctx) {
    const node = this;
    const { getValue, setValue, onChange, _reCalc } = ctx;
    const wrap = createWrap();

    const opts = translateOpts(node, _evalAnswerOpts(node, ctx._fpCtx, ctx.qrAt?.(ctx.instancePath)), ctx);
    if (!opts.length) {
      const msg = document.createElement('span');
      msg.className = 'radio-no-opts';
      msg.textContent = '(no options)';
      wrap.appendChild(msg);
      return wrap;
    }

    if (node._columnCount > 1) {
      wrap.classList.add('ctrl-wrap--columns');
      wrap.style.setProperty('--col-count', node._columnCount);
    } else if (node._choiceOrientation === 'horizontal') wrap.classList.add('ctrl-wrap--horizontal');
    else wrap.classList.add('ctrl-wrap--vertical');

    // Value is a comma-separated string of selected codes
    const parseSelected = () => {
      const raw = getValue(node.id);
      if (!raw || raw === '') return new Set();
      return new Set(splitCodes(raw));
    };
    const serializeSelected = set => joinCodes([...set]);

    const exclusives = node._optionExclusives || {};
    const allCheckboxes = [];

    const makeCheckbox = code => {
      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.value = code;
      cb.checked = parseSelected().has(code);
      allCheckboxes.push(cb);
      cb.onchange = () => {
        const sel = parseSelected();
        if (cb.checked) {
          if (exclusives[code]) {
            // exclusive option: deselect everything else
            sel.clear();
            sel.add(code);
            for (const other of allCheckboxes) {
              other.checked = other.value === code;
            }
          } else {
            // non-exclusive: deselect all exclusives
            sel.add(code);
            for (const exCode of Object.keys(exclusives)) {
              sel.delete(exCode);
            }
            for (const other of allCheckboxes) {
              if (exclusives[other.value]) other.checked = false;
            }
          }
        } else {
          sel.delete(code);
        }
        const v = serializeSelected(sel);
        setValue(node.id, v || undefined);
        _reCalc(); onChange(); BaseNode.notifyChanged(ctx.bus);
      };
      return cb;
    };

    // itemControl=atable: one row for the question, answers as table columns.
    if (node._itemControl === 'atable') {
      wrap.appendChild(_buildAtableControl(opts, makeCheckbox));
      return wrap;
    }

    for (const { code, display } of opts) {
      const lbl = document.createElement('label');
      lbl.className = 'radio-label';
      const cb = makeCheckbox(code);
      lbl.appendChild(cb);
      if (node._optionPrefixes && node._optionPrefixes[code] !== undefined) {
        const pfx = document.createElement('span');
        pfx.className = 'option-prefix';
        pfx.textContent = node._optionPrefixes[code] + '\u00A0';
        lbl.appendChild(pfx);
      }
      lbl.appendChild(document.createTextNode(display));
      if (node._optionOrdinals && node._optionOrdinals[code] !== undefined) {
        const ord = document.createElement('span');
        ord.className = 'option-ordinal';
        ord.textContent = '\u00A0(' + node._optionOrdinals[code] + ')';
        lbl.appendChild(ord);
      }
      _appendOptionExtras(lbl, node, code);
      wrap.appendChild(lbl);
    }
    return wrap;
  }
}

NODE_REGISTRY.set('select',      ChoiceNode);
NODE_REGISTRY.set('radio',       RadioNode);
NODE_REGISTRY.set('checklist',   ChecklistNode);
NODE_REGISTRY.set('open-choice', OpenChoiceNode);
