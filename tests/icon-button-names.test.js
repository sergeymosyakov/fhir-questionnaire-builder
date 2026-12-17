// A button whose only content is a glyph (×, ✕, ↑ …) must carry an aria-label: data-tip-title is hover-only.
import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

const files = (dir) => readdirSync(dir).flatMap(n => {
  const p = join(dir, n);
  return statSync(p).isDirectory() ? files(p) : p.endsWith('.js') ? [p] : [];
});
const GLYPH = /(\w+)\.textContent\s*=\s*['"](\\u[0-9A-Fa-f]{4}|[✕×✎⚙+−▶▼▲⋮↑↓↗↘‹›⠿⧉⎘])['"]/;

describe('icon-only buttons', () => {
  it('every glyph-only <button> has an aria-label', () => {
    const missing = [];
    for (const f of files('js')) {
      const lines = readFileSync(f, 'utf8').split('\n');
      lines.forEach((line, i) => {
        const m = line.match(GLYPH);
        if (!m) return;
        const near = lines.slice(Math.max(0, i - 8), i + 9).join('\n');
        const isButton = new RegExp(`${m[1]}\\s*=\\s*document\\.createElement\\('button'\\)`).test(near);
        if (isButton && !new RegExp(`${m[1]}\\.setAttribute\\('aria-label'`).test(near)) missing.push(`${f}:${i + 1}`);
      });
    }
    expect(missing).toEqual([]);
  });
});
