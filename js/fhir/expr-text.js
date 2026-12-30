// Reads FHIRPath as text: which characters are code and which stand in a string, a quoted name or a comment.

const QUOTED = `'[^'\\\\]*(?:\\\\.[^'\\\\]*)*(?:'|$)|"[^"\\\\]*(?:\\\\.[^"\\\\]*)*(?:"|$)|\`[^\`\\\\]*(?:\\\\.[^\`\\\\]*)*(?:\`|$)`;
const COMMENT = '\\/\\/[^\\r\\n]*|\\/\\*[\\s\\S]*?(?:\\*\\/|$)';
const LITERAL_OR_COMMENT = new RegExp(`(${QUOTED})|${COMMENT}`, 'gs');
const INSIDE = '\u0001'; // stands for a character of a string: neither a word nor a bracket

/** The same text, equally long, with comments blanked and strings and quoted names masked. */
export const maskExpr = (expr) => expr.replace(LITERAL_OR_COMMENT, (m, quoted) => (quoted === undefined ? ' ' : INSIDE).repeat(m.length));

export const hasComment = (expr) => /\/[/*]/.test(expr) && [...expr.matchAll(LITERAL_OR_COMMENT)].some((m) => m[1] === undefined);

/** `expr` ready to be followed by more text: a line break ends its comment. */
export const closed = (expr) => (hasComment(expr) ? `${expr}\n` : expr);
