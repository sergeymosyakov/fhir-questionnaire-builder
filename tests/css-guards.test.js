// Guards for CSS mistakes that only show up on screen.
import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

const CSS_DIR = path.resolve('css');
const files = readdirSync(CSS_DIR).filter(f => f.endsWith('.css'));
const read = (f) => readFileSync(path.join(CSS_DIR, f), 'utf8');
const walk = (dir, out = []) => {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (e.name === 'node_modules' || e.name.startsWith('.')) continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) { if (['js', 'css'].includes(e.name) || dir === path.resolve('.')) walk(p, out); } else out.push(p);
  }
  return out;
};

describe('css custom properties', () => {
  it('every var(--x) without a fallback names a property that is defined somewhere', () => {
    const sources = [...files.map(f => read(f)), ...walk(path.resolve('js')).filter(p => p.endsWith('.js')).map(p => readFileSync(p, 'utf8')),
      readFileSync('index.html', 'utf8')];
    const bad = [];
    for (const f of files) {
      for (const m of read(f).matchAll(/var\(\s*(--[a-z0-9-]+)\s*\)/gi)) {
        // a definition is `--x:` in CSS or the name quoted in JS (setProperty); a bare var() use alone does not count
        const defRe = new RegExp(`(^|[^a-z0-9-])${m[1]}\\s*:`, 'i');
        const jsRe = new RegExp(`['"]${m[1]}['"]`);
        const isDefined = sources.some(src => defRe.test(src) || jsRe.test(src));
        if (!isDefined) bad.push(`${f}: ${m[1]}`);
      }
    }
    expect([...new Set(bad)]).toEqual([]);
  });
});

describe('css rules of the repo', () => {
  it('uses no max-width media queries (mobile-first)', () => {
    const offenders = files.filter(f => /@media[^{]*max-width/i.test(read(f)));
    expect(offenders).toEqual([]);
  });

  it('the widget loads modals.css before toast.css, as the app does, so the error dialog stays above other modals', () => {
    const imports = [...read('widget.css').matchAll(/@import\s+"\.\/([^"]+)"/g)].map(m => m[1]);
    expect(imports.indexOf('modals.css')).toBeGreaterThan(-1);
    expect(imports.indexOf('toast.css')).toBeGreaterThan(imports.indexOf('modals.css'));
  });

  it('reduced motion is honoured in the app and the widget leaves its host page alone', () => {
    expect(read('styles.css')).toMatch(/prefers-reduced-motion:\s*reduce/);
    for (const f of ['widget.css', 'design-tokens.css']) expect(read(f)).not.toMatch(/prefers-reduced-motion/);
  });
});
