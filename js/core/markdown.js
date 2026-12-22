// ── Markdown rendering behind one seam — the only module that knows which library parses it ──
import { sanitizeHtml, canSanitize } from './html-sanitizer.js';

/** Sanitised HTML for block Markdown, or null when the parser or the sanitiser is not loaded. */
export function renderMarkdown(md) {
  const marked = typeof window !== 'undefined' ? window.marked : undefined;
  return marked && canSanitize() ? sanitizeHtml(marked.parse(md)) : null;
}

/** Sanitised HTML for inline Markdown, or null when the parser or the sanitiser is not loaded. */
export function renderMarkdownInline(md) {
  const marked = typeof window !== 'undefined' ? window.marked : undefined;
  return marked && canSanitize() ? sanitizeHtml(marked.parseInline(md)) : null;
}
