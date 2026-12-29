// ── NumberNode ────────────────────────────────────────────────────────────────
// Numeric input. itemType: 'number' | 'integer' | 'decimal'
// Optional FHIR-imported: _minValue, _maxValue, _sliderStep, _entryFormat
import { ItemNode } from './item-node.js';
import { NODE_REGISTRY } from './registry.js';
import { BaseNode, createWrap } from './base-node.js';
import { limitError } from '../fhir/form-checks.js';

export class NumberNode extends ItemNode {
  constructor(data = {}) {
    super(data);
    this.itemType = data.itemType ?? 'number'; // preserves 'integer' / 'decimal'
  }

  buildControl(ctx) {
    const node = this;
    const { getValue, setValue, onChange, _reCalc } = ctx;
    const wrap = createWrap();

    // ── Slider mode ──────────────────────────────────────────────────────────────
    if (node._sliderStep !== undefined || node._itemControl === 'slider') {
      const sl = document.createElement('input');
      sl.type  = 'range';
      sl.className = 'ctrl-input--slider';
      sl.dataset.testid = 'slider-input';
      sl.min  = node._minValue !== undefined ? String(node._minValue) : '0';
      sl.max  = node._maxValue !== undefined ? String(node._maxValue) : '100';
      sl.step = String(node._sliderStep || 1);
      const initVal = getValue(node.id);
      sl.value = initVal !== undefined && initVal !== '' ? String(initVal) : sl.min;

      const valLabel = document.createElement('span');
      valLabel.className = 'ctrl-slider-value';
      valLabel.dataset.testid = 'slider-value';
      valLabel.textContent = sl.value;

      sl.oninput  = () => { const v = parseFloat(sl.value); setValue(node.id, v); valLabel.textContent = sl.value; _reCalc(); onChange(); };
      sl.onchange = () => { BaseNode.notifyChanged(ctx.bus); };

      wrap.appendChild(sl);
      wrap.appendChild(valLabel);
      return wrap;
    }

    // ── Number input mode ────────────────────────────────────────────────────
    const el = document.createElement('input');
    el.type = 'number';
    el.className = 'ctrl-input--number';
    el.value = getValue(node.id) !== undefined ? getValue(node.id) : '';

    if (node._minValue !== undefined) el.min = String(node._minValue);
    if (node._maxValue !== undefined) el.max = String(node._maxValue);
    if (node._maxDecimalPlaces !== undefined) el.step = String(Math.pow(10, -node._maxDecimalPlaces));
    if (node._entryFormat) el.placeholder = node._entryFormat;

    const errMsg = document.createElement('span');
    errMsg.className = 'ctrl-err ctrl-err--ml';
    errMsg.dataset.testid = 'numeric-err';
    errMsg.style.display = 'none';

    const validate = v => {
      const text = limitError(node, v);
      errMsg.textContent = text;
      errMsg.style.display = text ? 'inline' : 'none';
    };

    el.oninput  = () => { const v = el.value === '' ? undefined : (node.itemType === 'integer' ? parseInt(el.value, 10) : parseFloat(el.value)); setValue(node.id, v); validate(v); _reCalc(); onChange(); };
    el.onchange = () => { BaseNode.notifyChanged(ctx.bus); };

    validate(getValue(node.id));

    wrap.appendChild(el);
    if (node._minValue !== undefined || node._maxValue !== undefined || node._maxDecimalPlaces !== undefined) wrap.appendChild(errMsg);
    return wrap;
  }
}

NODE_REGISTRY.set('number',  NumberNode);
NODE_REGISTRY.set('integer', NumberNode);
NODE_REGISTRY.set('decimal', NumberNode);
