// ── DateNode / DateTimeNode / TimeNode ────────────────────────────────────────
// Temporal input controls.
// Optional FHIR-imported: _entryFormat
import { ItemNode } from './item-node.js';
import { NODE_REGISTRY } from './registry.js';
import { BaseNode, createWrap } from './base-node.js';
import { createDatePicker } from '../ui/date-picker.js';
import { addLimitNote } from './limit-note.js';

export class DateNode extends ItemNode {
  constructor(data = {}) {
    super(data);
    this.itemType = 'date';
  }

  buildControl(ctx) {
    const node = this;
    const { getValue, setValue, onChange, _reCalc } = ctx;
    const wrap = createWrap();
    let paintError = () => {};
    const dp = createDatePicker({
      value:    getValue(node.id) || '',
      onChange: v => { setValue(node.id, v || undefined); paintError(); _reCalc(); onChange(); BaseNode.notifyChanged(ctx.bus); },
      className: 'ctrl-input--date',
      testid:   'date-input',
    });
    node._syncCalcValue = () => { dp.setValue(getValue(node.id) || ''); paintError(); };
    wrap.appendChild(dp.el);
    paintError = addLimitNote(node, wrap, () => [getValue(node.id)]);
    return wrap;
  }
}

export class DateTimeNode extends ItemNode {
  constructor(data = {}) {
    super(data);
    this.itemType = 'dateTime';
  }

  buildControl(ctx) {
    const node = this;
    const { getValue, setValue, onChange, _reCalc } = ctx;
    const wrap = createWrap();
    let paintError = () => {};
    const dp = createDatePicker({
      value:    getValue(node.id) || '',
      onChange: v => { setValue(node.id, v || undefined); paintError(); _reCalc(); onChange(); BaseNode.notifyChanged(ctx.bus); },
      withTime:  true,
      className: 'ctrl-input--date',
      testid:   'datetime-input',
    });
    node._syncCalcValue = () => { dp.setValue(getValue(node.id) || ''); paintError(); };
    wrap.appendChild(dp.el);
    paintError = addLimitNote(node, wrap, () => [getValue(node.id)]);
    return wrap;
  }
}

export class TimeNode extends ItemNode {
  constructor(data = {}) {
    super(data);
    this.itemType = 'time';
  }

  buildControl(ctx) {
    const node = this;
    const { getValue, setValue, onChange, _reCalc } = ctx;
    const wrap = createWrap();

    const el = document.createElement('input');
    el.type = 'time';
    el.className = 'ctrl-input ctrl-input--time';
    el.dataset.testid = 'time-input';
    const stored = getValue(node.id);
    el.value = stored ? String(stored).slice(0, 5) : '';
    let paintError = () => {};
    node._syncCalcValue = () => { el.value = String(getValue(node.id) || '').slice(0, 5); paintError(); };

    el.addEventListener('change', () => {
      const v = el.value;
      setValue(node.id, v ? v + ':00' : undefined);
      paintError(); _reCalc(); onChange(); BaseNode.notifyChanged(ctx.bus);
    });

    wrap.appendChild(el);
    paintError = addLimitNote(node, wrap, () => [getValue(node.id)]);
    return wrap;
  }
}

NODE_REGISTRY.set('date',     DateNode);
NODE_REGISTRY.set('dateTime', DateTimeNode);
NODE_REGISTRY.set('time',     TimeNode);
