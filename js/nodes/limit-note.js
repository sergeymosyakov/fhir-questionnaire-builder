// The Min / Max message of a date, dateTime or time, under its control or its read-only value.
import { temporalLimitError } from '../fhir/form-checks.js';

/** Appends the message for the answers `read()` gives; returns what repaints it. */
export function addLimitNote(node, parent, read) {
  if (!/^(date|dateTime|time)$/.test(node.itemType) || (!node._minValueRaw && !node._maxValueRaw)) return () => {};
  const msg = document.createElement('span');
  msg.className = 'ctrl-err ctrl-err--ml';
  msg.dataset.testid = 'temporal-err';
  msg.setAttribute('role', 'alert'); // as under a control
  msg.setAttribute('aria-live', 'assertive');
  const paint = () => {
    const text = read().map((v) => temporalLimitError(node, v)).find(Boolean) ?? '';
    msg.textContent = text;
    msg.style.display = text ? 'inline' : 'none';
  };
  paint();
  parent.appendChild(msg);
  return paint;
}
