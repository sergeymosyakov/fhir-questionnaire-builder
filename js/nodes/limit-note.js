// Why a value shown as text (locked or calculated, or a date under its control) fails: a broken limit, or nothing where one is required.
import { limitError, hasValueRule, isMandatory } from '../fhir/form-checks.js';

/** Appends the message for the answers `read()` gives; returns what repaints it. `required` also reports a missing value. */
export function addLimitNote(node, parent, read, { required = false } = {}) {
  const missing = required && isMandatory(node);
  const limited = (hasValueRule(node) && node.itemType !== 'quantity') || node.itemType === 'url';
  if (!limited && !missing) return () => {};
  const msg = document.createElement('span');
  msg.className = 'ctrl-err ctrl-err--ml';
  msg.dataset.testid = /^(date|dateTime|time)$/.test(node.itemType) ? 'temporal-err' : 'limit-err';
  msg.setAttribute('role', 'alert'); // as under a control
  msg.setAttribute('aria-live', 'assertive');
  const paint = () => {
    const values = read();
    const empty = values.some((v) => v === undefined || v === null || v === '');
    const text = (missing && empty ? 'Required, but no value' : values.map((v) => limitError(node, v)).find(Boolean)) ?? '';
    msg.textContent = text;
    msg.style.display = text ? 'inline' : 'none';
  };
  paint();
  parent.appendChild(msg);
  return paint;
}
