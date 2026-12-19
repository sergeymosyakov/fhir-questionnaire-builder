// Runs a re-render and, when it replaced the control that had focus, focuses its successor (same data-testid, same place among its twins).
export function keepFocus(redraw) {
  const active = document.activeElement;
  const root = active?.closest?.('.modal-box');
  const tid = active?.dataset?.testid;
  const twins = () => (root && tid ? [...root.querySelectorAll(`[data-testid="${tid}"]`)] : []);
  const at = twins().indexOf(active);
  redraw();
  if (at < 0 || document.activeElement !== document.body) return;
  const now = twins();
  now[Math.min(at, now.length - 1)]?.focus();
}
