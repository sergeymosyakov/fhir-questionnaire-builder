// The "What's new" page: newest first, generated from its source, reachable from the app and the site.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { renderDocMarkdown, renderNewsPage } from '../js/fhir/docs-pages.js';
import { siteFooter } from '../js/fhir/static-page.js';

const read = (name) => readFileSync(new URL(`../${name}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const source = read('docs-site/whats-new.md');

describe("what's new", () => {
  it('lists dated entries, newest first', () => {
    const dates = [...source.matchAll(/^## (.+)$/gm)].map((m) => Date.parse(`${m[1]} UTC`));
    expect(dates.length).toBeGreaterThan(1);
    expect(dates.every(Number.isFinite)).toBe(true);
    expect(dates).toEqual([...new Set(dates)].sort((a, b) => b - a));
  });

  it('has a page that matches its source', () => {
    expect(read('whats-new.html')).toBe(renderNewsPage(renderDocMarkdown(source, new Map())));
  });

  it('is linked from the app, the site footer and the sitemap', () => {
    expect(read('js/ui/explore-links.js')).toContain("href: 'whats-new.html'");
    expect(siteFooter()).toContain('href="whats-new.html"');
    expect(read('sitemap.xml')).toContain('<loc>https://fhirbuilder.com/whats-new.html</loc>');
  });
});
