// ── Variables that are inputs: a constant, or a name the form reads without declaring it. A format without variables asks for them ──
import { FHIR } from '../../urls/fhir.js';
import { parseBool, codeOf } from './text.js';
import { unquote } from './ast.js';

// variables FHIRPath and SDC define themselves
const BUILT_IN = new Set(['resource', 'rootResource', 'context', 'ucum', 'sct', 'loinc', 'questionnaire', 'qitem', 'factory', 'terminologies']);

/** The value and type of a literal expression, or null when the expression is a formula. */
function literal(expression) {
  const e = expression.trim();
  if (/^-?\d+(\.\d+)?$/.test(e)) return { kind: 'decimal', value: e };
  if (e === 'true' || e === 'false') return { kind: 'boolean', value: e === 'true' ? 'yes' : 'no' };
  if (/^@\d{4}-\d{2}-\d{2}$/.test(e)) return { kind: 'date', value: e.slice(1) };
  return /^'(\\[^]|[^'\\])*'$/.test(e) ? { kind: 'string', value: unquote(e) } : null;
}

const NUMBER_ANSWER = '%resource(?:[\\w.]|\\([^()]*\\))*\\.value(?:Integer|Decimal)\\b';
/** The type of an undeclared name, from what the form compares it with. */
function kindFromUse(name, texts, conditions) {
  const v = `%${name}(?![A-Za-z0-9_])`;
  const used = (pattern) => texts.some((t) => new RegExp(pattern).test(t));
  if (used(`${v}\\s*[+-]\\s*\\d+\\s+(day|week|month|year|'')`) || used(`${v}\\s*(=|!=|<=?|>=?)\\s*(@[\\d-]+(?![\\dT-])|today\\(\\))`) || used(`(@[\\d-]+(?![\\dT-])|today\\(\\))\\s*(=|!=|<=?|>=?)\\s*${v}`)) return 'date';
  if (used(`${v}\\s*(=|!=|<=?|>=?)\\s*-?\\d`) || used(`\\d\\s*(=|!=|<=?|>=?)\\s*${v}`)) return 'decimal';
  // `+` joins texts too: it adds only beside a number
  if (used(`${v}\\s*[-*/]`) || used(`[-*/]\\s*${v}`) || used(`${v}\\s*\\+\\s*(\\d|${NUMBER_ANSWER})`) || used(`(\\b\\d+(\\.\\d+)?|${NUMBER_ANSWER})\\s*\\+\\s*${v}`)) return 'decimal';
  // a name by itself is a yes/no only where it is read as a condition: as a value it is any text
  const bare = used(`${v}\\s*(=|!=)\\s*(true|false)`) || used(`\\b(and|or)\\s+\\(*${v}(?!\\s*([=!<>~+*/&-]|(in|contains|is|as)\\b))(?!\\)*\\s*\\.(?!not\\b))`) || used(`(?<![=<>~+*/&-]\\s*)${v}\\)*\\s+(and|or)\\b`) || used(`${v}\\)*\\.not\\(\\)`)
    || used(`\\biif\\(\\s*${v}\\s*,`) || conditions.some((t) => new RegExp(`^[\\s(]*${v}[\\s)]*$`).test(t));
  return bare ? 'boolean' : 'string';
}

/** Every FHIRPath text of the questionnaire, those read as conditions, and the names it declares. */
function scan(node, texts, declared, conditions) {
  if (!node || typeof node !== 'object') return;
  if (node.url === FHIR.variable && node.valueExpression?.name) declared.add(node.valueExpression.name);
  if (node.url === FHIR.launchContext) for (const part of node.extension || []) if (part.url === 'name') declared.add(part.valueCoding?.code ?? part.valueId);
  // a rule and an option toggle are conditions too
  if (node.url === FHIR.constraint) for (const part of node.extension || []) if (part.url === 'expression' && typeof part.valueString === 'string') conditions.push(part.valueString);
  if (node.url === FHIR.answerOptionsToggleExpression) for (const part of node.extension || []) if (part.url === 'expression' && typeof part.valueExpression?.expression === 'string') conditions.push(part.valueExpression.expression);
  if (typeof node.expression === 'string' && (!node.language || node.language === 'text/fhirpath')) texts.push(node.expression);
  if (node.url === FHIR.enableWhenExpression && typeof node.valueExpression?.expression === 'string') conditions.push(node.valueExpression.expression);
  if (node.url === 'expression' && typeof node.valueString === 'string') texts.push(node.valueString);
  for (const child of Object.values(node)) scan(child, texts, declared, conditions);
}

/** The variables that become questions: { name, kind, value, source? }. */
export function inputVariables(q, taken) {
  const texts = [];
  const declared = new Set();
  const conditions = [];
  scan(q, texts, declared, conditions);
  const code = texts.map(codeOf); // a % inside a string or a comment is not a variable
  const found = new Map();
  for (const e of q.extension || []) {
    const v = e.url === FHIR.variable ? e.valueExpression : null;
    if (!v?.name || !v.expression || taken(v.name) || found.has(v.name) || (v.language && v.language !== 'text/fhirpath')) continue;
    // `{}` is a variable declared with no value
    const value = literal(v.expression) ?? (v.expression.trim() === '{}' ? { kind: kindFromUse(v.name, code, conditions), value: '' } : null);
    if (value) found.set(v.name, { name: v.name, ...value, source: v.expression });
  }
  // a name followed by a dot is a resource, not a value
  for (const text of code) {
    for (const [, name] of text.matchAll(/%([A-Za-z_]\w*)(?!\w)(?!\s*\.(?!not\(\)))/g)) {
      if (BUILT_IN.has(name) || declared.has(name) || found.has(name) || taken(name) || text.includes(`defineVariable('')`)) continue;
      found.set(name, { name, kind: kindFromUse(name, code, conditions), value: '' });
    }
  }
  return [...found.values()];
}

/** The variable's expression from the question's default: the kept one while unchanged; null when there is none, undefined when it cannot be read. */
export function inputExpression(fhirType, boolean, value, kept) {
  if (kept) return kept.expression ?? null;
  if (value === '') return null;
  if (boolean) { const b = parseBool(value); return b === null ? undefined : String(b); }
  if (fhirType === 'decimal' || fhirType === 'integer') return /^-?\d+(\.\d+)?$/.test(value) ? value : undefined;
  if (fhirType === 'date') return /^\d{4}-\d{2}-\d{2}$/.test(value) ? `@${value}` : undefined;
  return `'${value.replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/\n/g, '\\n').replace(/\r/g, '\\r')}'`;
}
