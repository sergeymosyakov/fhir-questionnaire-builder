// ── HTML sanitising behind one seam — the only module that knows which library does it ──
const lib = () => (typeof window !== 'undefined' ? window.DOMPurify : undefined);

export const canSanitize = () => !!lib();

/** Sanitised HTML, or null when the sanitiser is not loaded (callers then fall back to plain text). */
export const sanitizeHtml = (html) => lib()?.sanitize(html) ?? null;
