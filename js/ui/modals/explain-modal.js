// ── Expression Explain modal ───────────────────────────────────────────────────
// Renders a parsed AND/OR/NOT/LEAF expression tree with ✓/✗ icons.
// Single Close button, no Apply.
//
// Usage:
//   explainModal.show(expr, fp, resource, env);
//   explainModal.hide();
import { Modal } from './modal-base.js';
import { parseExprTree, evaluateExprTree } from '../../fhir/explain.js';

class ExplainModal extends Modal {
  getName() { return 'explainModal'; }
  constructor() {
    super({ cancelLabel: 'Close', applyLabel: null });
    this.setTitle('Expression Explain');
  }

  show(expr, fp, resource, env) {
    this.setTitle('Expression Explain');
    this.body.innerHTML = '';

    try {
      const tree = parseExprTree(expr);
      evaluateExprTree(tree, fp, resource, env);
      const whole = evaluateExprTree({ type: 'LEAF', expr, asWritten: true }, fp, resource, env);
      if (whole.result === null) Object.assign(tree, { result: null, error: whole.error }); // written in a way the engine does not know, such as not(a)
      this.body.appendChild(_renderNode(tree, 0));
    } catch (e) {
      const errDiv = document.createElement('div');
      errDiv.className   = 'explain-parse-error';
      errDiv.textContent = 'Could not parse expression: ' + e.message;
      this.body.appendChild(errDiv);
    }

    const strip = document.createElement('div');
    strip.className = 'explain-fhirpath';
    const label = document.createElement('span');
    label.className   = 'explain-fhirpath-label';
    label.textContent = 'FHIRPath:';
    const code = document.createElement('code');
    code.className   = 'explain-full-expr';
    code.textContent = expr;
    strip.append(label, code);
    this.body.appendChild(strip);

    super.open();
  }

  // Show a standard enableWhen breakdown (no FHIRPath): why an item is hidden —
  // each condition with expected vs actual value and a ✓/✗ result.
  showAudit(title, data) {
    this.setTitle(title);
    this.body.innerHTML = '';

    const head = document.createElement('div');
    head.className   = 'explain-audit-head';
    head.textContent = `Shown only when ${data.logic} of these conditions are met:`;
    this.body.appendChild(head);

    for (const r of data.rows) {
      const row = document.createElement('div');
      row.className = 'explain-row';
      row.dataset.testid = 'explain-row';
      row.style.setProperty('--explain-depth', 0);
      row.appendChild(_icon(r.ok));
      const span = document.createElement('span');
      span.className   = 'explain-expr';
      span.textContent = r.text;
      row.appendChild(span);
      this.body.appendChild(row);
    }

    super.open();
  }

  _cancel() { this.close(); }
}

function _icon(result) {
  const span = document.createElement('span');
  span.className = 'explain-icon' +
    (result === true  ? ' explain-icon--true'  :
     result === false ? ' explain-icon--false' : ' explain-icon--err');
  span.textContent = result === true ? '\u2713' : result === false ? '\u2717' : '?';
  return span;
}

function _renderNode(node, depth) {
  const frag = document.createDocumentFragment();

  const row = document.createElement('div');
  row.className = 'explain-row';
  row.dataset.testid = 'explain-row';
  row.style.setProperty('--explain-depth', depth);
  row.appendChild(_icon(node.result));

  if (node.type === 'LEAF') {
    const code = document.createElement('code');
    code.className   = 'explain-expr';
    code.textContent = node.expr;
    row.appendChild(code);
  } else {
    const lbl = document.createElement('span');
    lbl.className   = 'explain-op explain-op--' + node.type.toLowerCase();
    lbl.textContent = node.type;
    row.appendChild(lbl);
  }
  if (node.error) {
    const err = document.createElement('span');
    err.className   = 'explain-error';
    err.textContent = node.error;
    row.appendChild(err);
  }

  frag.appendChild(row);

  if (node.type === 'AND' || node.type === 'OR') {
    for (const child of node.children) frag.appendChild(_renderNode(child, depth + 1));
  } else if (node.type === 'NOT') {
    frag.appendChild(_renderNode(node.child, depth + 1));
  }

  return frag;
}

// Lazy: base-node.js imports this module in non-browser tests; defer DOM creation.
let _inst = null;
const _modal = () => (_inst ??= new ExplainModal());
export const show = (expr, fp, resource, env) => _modal().show(expr, fp, resource, env);
export const showAudit = (title, data) => _modal().showAudit(title, data);
export const hide = () => _inst?.close();
