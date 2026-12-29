// ── Variables that are inputs ⇄ XLSForm questions: a constant, or a name the form reads without declaring it ──
import { FHIR } from '../../urls/fhir.js';

export const EXTERNAL = 'external';

// variables FHIRPath and SDC define themselves
const BUILT_IN = new Set(['resource', 'rootResource', 'context', 'ucum', 'sct', 'loinc', 'questionnaire', 'qitem', 'factory', 'terminologies']);

const unquote = (text) => text.slice(1, -1).replace(/\\(.)/g, '$1');

/** The value and type of a literal expression, or null when the expression is a formula. */
function literal(expression) {
  const e = expression.trim();
  if (/^-?\d+(\.\d+)?$/.test(e)) return { kind: 'decimal', value: e };
  if (e === 'true' || e === 'false') return { kind: 'boolean', value: e === 'true' ? 'yes' : 'no' };
  if (/^@\d{4}-\d{2}-\d{2}$/.test(e)) return { kind: 'date', value: e.slice(1) };
  return /^'(\\.|[^'\\])*'$/.test(e) ? { kind: 'string', value: unquote(e) } : null;
}

/** The type of an undeclared name, from what the form compares it with. */
function kindFromUse(name, texts) {
  const v = `%${name}(?![A-Za-z0-9_])`;
  const used = (pattern) => texts.some((t) => new RegExp(pattern).test(t));
  if (used(`${v}\\s*(=|!=|<=?|>=?)\\s*-?\\d`) || used(`\\d\\s*(=|!=|<=?|>=?)\\s*${v}`)) return 'decimal';
  const bare = used(`${v}\\s*(=|!=)\\s*(true|false)`) || used(`(^|\\b(and|or)\\s+)\\(*${v}\\)*(\\s+(and|or)\\b|\\s*$)`) || used(`${v}\\.not\\(\\)`);
  return bare ? 'boolean' : 'string';
}

/** Every FHIRPath text of the questionnaire, and the names it declares. */
function scan(node, texts, declared) {
  if (!node || typeof node !== 'object') return;
  if (node.url === FHIR.variable && node.valueExpression?.name) declared.add(node.valueExpression.name);
  if (node.url === FHIR.launchContext) for (const part of node.extension || []) if (part.url === 'name') declared.add(part.valueCoding?.code ?? part.valueId);
  if (typeof node.expression === 'string' && (!node.language || node.language === 'text/fhirpath')) texts.push(node.expression);
  if (node.url === 'expression' && typeof node.valueString === 'string') texts.push(node.valueString);
  for (const child of Object.values(node)) scan(child, texts, declared);
}

/** The variables that become questions: { name, kind, value, source? }. */
export function inputVariables(q, taken) {
  const texts = [];
  const declared = new Set();
  scan(q, texts, declared);
  const found = new Map();
  for (const e of q.extension || []) {
    const v = e.url === FHIR.variable ? e.valueExpression : null;
    if (!v?.name || !v.expression || taken(v.name) || found.has(v.name) || (v.language && v.language !== 'text/fhirpath')) continue;
    const value = literal(v.expression);
    if (value) found.set(v.name, { name: v.name, ...value, source: v.expression });
  }
  // strings are emptied first: a % inside one is not a variable; a name followed by a dot is a resource, not a value
  const code = texts.map((t) => t.replace(/'(\\.|[^'\\])*'/g, "''"));
  for (const text of code) {
    for (const [, name] of text.matchAll(/%([A-Za-z_]\w*)(?!\w)(?!\s*\.(?!not\(\)))/g)) {
      if (BUILT_IN.has(name) || declared.has(name) || found.has(name) || taken(name) || text.includes(`defineVariable('')`)) continue;
      found.set(name, { name, kind: kindFromUse(name, code), value: '' });
    }
  }
  return [...found.values()];
}

/** The survey row type of an input. */
export const inputType = ({ kind }) => ({ boolean: 'select_one @yes_no', decimal: 'decimal', date: 'date' }[kind] ?? 'text');

/** The variable's expression from the question's default: the kept one while unchanged; null when there is none. */
export function inputExpression(fhirType, boolean, value, kept) {
  if (kept) return kept.expression ?? null;
  if (value === '') return null;
  if (boolean) return String(value === 'yes');
  if (fhirType === 'decimal' || fhirType === 'integer') return /^-?\d+(\.\d+)?$/.test(value) ? value : null;
  if (fhirType === 'date') return `@${value}`;
  return `'${value.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;
}
