// ── QuantityNode ──────────────────────────────────────────────────────────────
// Numeric value + unit input. itemType: 'quantity'
// Optional FHIR-imported: quantityUnit (default unit code), _unitOptions (explicit selectable units)
import { ItemNode } from './item-node.js';
import { NODE_REGISTRY } from './registry.js';
import { BaseNode, createWrap } from './base-node.js';
import { createCustomSelect } from '../ui/custom-select.js';
import { UCUM_URL } from '../fhir/urls/ucum.js';

const QUANTITY_UNITS = [
  { label: '── Mass ──', disabled: true },
  { label: 'kg', value: 'kg' }, { label: 'g', value: 'g' },
  { label: 'lb', value: '[lb_av]' }, { label: 'oz', value: '[oz_av]' },
  { label: 'mg', value: 'mg' }, { label: 'µg', value: 'ug' },
  { label: '── Length ──', disabled: true },
  { label: 'cm', value: 'cm' }, { label: 'm', value: 'm' },
  { label: 'mm', value: 'mm' }, { label: 'in', value: '[in_i]' }, { label: 'ft', value: '[ft_i]' },
  { label: '── Volume ──', disabled: true },
  { label: 'mL', value: 'mL' }, { label: 'L', value: 'L' }, { label: 'dL', value: 'dL' },
  { label: '── Temperature ──', disabled: true },
  { label: '°C', value: 'Cel' }, { label: '°F', value: '[degF]' },
  { label: '── Pressure ──', disabled: true },
  { label: 'mmHg', value: 'mm[Hg]' }, { label: 'kPa', value: 'kPa' },
  { label: '── Indices ──', disabled: true },
  { label: 'kg/m²', value: 'kg/m2' }, { label: '%', value: '%' },
  { label: '── Rates ──', disabled: true },
  { label: '/min', value: '/min' }, { label: 'beats/min', value: '{beats}/min' },
  { label: 'breaths/min', value: '{breaths}/min' },
  { label: '── Time ──', disabled: true },
  { label: 'min', value: 'min' }, { label: 'h', value: 'h' }, { label: 'd', value: 'd' },
  { label: 'wk', value: 'wk' }, { label: 'mo', value: 'mo' }, { label: 'a (year)', value: 'a' },
  { label: '── Lab ──', disabled: true },
  { label: 'mg/dL', value: 'mg/dL' }, { label: 'mmol/L', value: 'mmol/L' },
  { label: 'g/dL', value: 'g/dL' }, { label: 'mEq/L', value: 'meq/L' },
  { label: 'IU/L', value: 'U/L' }, { label: 'IU', value: '[iU]' },
];

export class QuantityNode extends ItemNode {
  constructor(data = {}) {
    super(data);
    this.itemType = 'quantity';
  }

  buildControl(ctx) {
    const node = this;
    const { getValue, setValue, onChange, _reCalc } = ctx;
    const wrap = createWrap();

    const stored   = getValue(node.id);
    const current  = stored?.incomplete ? stored.pending : stored; // a part-filled entry comes back as typed
    const initVal  = current ? (current.value  !== undefined ? current.value : '') : '';
    // When _unitOptions or _unitValueSet is set, default unit comes only from saved answer,
    // not from node.quantityUnit — otherwise the fixed default always overrides the selection.
    const hasCustomUnits = (node._unitOptions && node._unitOptions.length) || node._unitValueSet;
    const initUnit = current
      ? (current.code || current.unit || (!hasCustomUnits && !stored.incomplete ? node.quantityUnit : '') || '') // the select holds codes; a stored display ('kilogram') is not one
      : (!hasCustomUnits ? node.quantityUnit || '' : '');

    const numInput = document.createElement('input');
    numInput.type        = 'number';
    numInput.step        = 'any';
    numInput.placeholder = node._entryFormat || '0';
    numInput.value       = initVal;
    numInput.className   = 'qty-num-input';
    numInput.dataset.testid = 'qty-num-input';

    // Build unit dropdown items: prefer _unitOptions (explicit), then _unitVsCache (from unitValueSet), else QUANTITY_UNITS
    let unitItems;
    if (node._unitOptions && node._unitOptions.length) {
      unitItems = [
        { value: '', label: '\u2014 unit \u2014' },
        ...node._unitOptions.map(u => ({ value: u.code || u.display, label: u.display || u.code })),
      ];
    } else if (node._unitValueSet) {
      const cached = node._unitVsCache || [];
      unitItems = [
        { value: '', label: '\u2014 unit \u2014' },
        ...cached.map(u => ({ value: u.code, label: u.display || u.code })),
      ];
    } else {
      unitItems = [
        { value: '', label: '\u2014 unit \u2014' },
        ...QUANTITY_UNITS.filter(u => !u.disabled).map(u => ({ value: u.value, label: u.label })),
      ];
    }

    const unitSel = createCustomSelect({
      items:    unitItems,
      value:    initUnit || '',
      className: 'qty-unit-sel',
      testid:   'qty-unit-sel',
      onChange: () => { update(); BaseNode.notifyChanged(ctx.bus); }, // like any picked option: what depends on it follows at once
    });

    // The chosen unit's coding for the exported answer: explicit/value-set units carry their own
    // system; the built-in list is UCUM.
    const unitCoding = u => {
      const listed = node._unitOptions?.length ? node._unitOptions : node._unitValueSet ? (node._unitVsCache || []) : null;
      const system = listed ? listed.find(x => x.code === u)?.system : UCUM_URL.system;
      return system ? { system, code: u } : {};
    };

    const errMsg = document.createElement('span');
    errMsg.className = 'ctrl-err';

    const read = () => {
      const v = numInput.value.trim();
      const u = unitSel.getValue();
      const vNum   = v !== '' ? parseFloat(v) : undefined;
      const hasVal  = vNum !== undefined && !isNaN(vNum);
      const hasUnit = !!u;
      return { v, u, vNum, hasVal, hasUnit, defaultOnly: !hasVal && hasUnit && u === node.quantityUnit }; // the preset unit alone is an empty field
    };
    const showMessage = () => {
      const { hasVal, hasUnit, defaultOnly } = read();
      if (hasVal && !hasUnit) { errMsg.textContent = 'unit is required'; errMsg.style.display = 'inline'; }
      else if (!hasVal && hasUnit && !defaultOnly) { errMsg.textContent = 'value is required'; errMsg.style.display = 'inline'; }
      else { errMsg.style.display = 'none'; }
    };

    let retyped = false; // once another number was typed, the loaded comparator is gone for good
    const update = () => {
      const { v, u, vNum, hasVal, hasUnit, defaultOnly } = read();
      showMessage();
      const partial = (hasVal || hasUnit) && !defaultOnly && !(hasVal && hasUnit);
      // incomplete is never exported; pending lets a rebuilt preview show what was typed
      const prev = current && !stored.incomplete ? current : null;
      const sameUnit = prev && u === (prev.code ?? prev.unit);
      // an unchanged unit keeps its stored display, system, code and comparator; only the value moves
      // a comparator ("< 5") described the loaded number, not one typed over it
      const { comparator: _dropped, ...unitOnly } = prev || {};
      retyped ||= hasVal && !!prev && Number(prev.value) !== vNum;
      const kept = retyped ? unitOnly : prev;
      setValue(node.id, (hasVal && hasUnit) ? (sameUnit ? { ...kept, value: vNum } : { value: vNum, unit: u, ...unitCoding(u) }) : partial ? { incomplete: true, pending: { value: v, unit: u } } : undefined);
      _reCalc(); onChange();
    };

    if (stored?.incomplete) showMessage(); // a rebuilt preview shows the message again
    numInput.oninput  = update;
    numInput.onchange = () => { BaseNode.notifyChanged(ctx.bus); };

    wrap.appendChild(numInput);
    wrap.appendChild(unitSel.el);
    wrap.appendChild(errMsg);
    return wrap;
  }
}

NODE_REGISTRY.set('quantity',    QuantityNode);
