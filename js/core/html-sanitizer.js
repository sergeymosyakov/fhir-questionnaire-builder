// ── HTML sanitising behind one seam — the only module that knows which library does it ──
const lib = () => (typeof window !== 'undefined' ? window.DOMPurify : undefined);

export const canSanitize = () => !!lib();

// a loaded file must not draw a form, restyle the page or cover it
const OPTIONS = { FORBID_TAGS: ['style', 'form', 'button', 'select', 'option', 'textarea', 'dialog'], FORBID_ATTR: ['id', 'overflow'], ALLOW_DATA_ATTR: false };
// the app's own classes would lend their layout (a modal backdrop covers the page)
const KEPT_CLASS = /^(language-|menu-item-icon$)/;
// inline styles that format text and stay where the text is
const KEPT_STYLE = /^(color|background-color|font(-.+)?|text-(align(-.+)?|decoration(-.+)?|transform|indent|wrap(-.+)?)|line-height|float|overflow(-.+)?|letter-spacing|word-spacing|white-space(-.+)?|vertical-align|alignment-baseline|baseline-(shift|source)|list-style(-.+)?|border(?!-image)(-.+)?|padding(-.+)?|margin(-.+)?|(max-|min-)?(width|height)|display)$/;
const movesOut = (value) => /-\s*[\d.]|var\(/.test(value); // a negative length pulls content over its neighbours

// the box of a Markdown task list stays, disabled; nothing may be placed over the page
function contain(html) {
  if (!/<input|style\s*=|class\s*=/i.test(html)) return html;
  const holder = document.createElement('template');
  holder.innerHTML = html;
  for (const input of holder.content.querySelectorAll('input')) {
    if (input.getAttribute('type') === 'checkbox') input.setAttribute('disabled', '');
    else input.remove();
  }
  for (const el of holder.content.querySelectorAll('[class]')) {
    const kept = [...el.classList].filter((name) => KEPT_CLASS.test(name));
    if (kept.length) el.setAttribute('class', kept.join(' '));
    else el.removeAttribute('class');
  }
  for (const el of holder.content.querySelectorAll('[style]')) {
    for (const property of [...el.style]) {
      if (!KEPT_STYLE.test(property) || movesOut(el.style.getPropertyValue(property))) el.style.removeProperty(property);
    }
  }
  return holder.innerHTML;
}

/** Sanitised HTML, or null when the sanitiser is not loaded (callers then fall back to plain text). */
export const sanitizeHtml = (html) => {
  const clean = lib()?.sanitize(html, OPTIONS);
  return clean === undefined || clean === null ? null : contain(String(clean));
};
