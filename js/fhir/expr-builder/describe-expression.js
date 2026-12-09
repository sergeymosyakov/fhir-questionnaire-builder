// An expression in plain words, for places that show a rule to people (the preview's condition hint); null when it cannot be put in words.
import { parseExpression } from './parse.js';
import { describeBlock } from './describe.js';

const blocks = new Map(); // text → parsed block: the same rule is drawn on every render

/** linkId → question text, for the questions of a tree of nodes */
export function titlesOf(tree, titles = {}) {
  for (const n of tree || []) { titles[n.id] = n.title; titlesOf(n.children, titles); }
  return titles;
}

/** @param {Object<string,string>} [titles] see titlesOf */
export function describeExpression(text, fp, titles = {}) {
  if (!text || !fp) return null;
  if (!blocks.has(text)) blocks.set(text, parseExpression(text, fp));
  return describeBlock(blocks.get(text), titles);
}
