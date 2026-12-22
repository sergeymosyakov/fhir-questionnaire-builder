// ── Markdown for the Node-side page generator — the only module that imports the marked package ──
import { Marked } from 'marked';

/** A Markdown parser with the given renderer overrides: { parse(md) → html, tokens(md) → the block tokens }. */
export function createMarkdown(options) {
  const marked = new Marked(options);
  return { parse: (md) => marked.parse(md), tokens: (md) => marked.lexer(md) };
}
