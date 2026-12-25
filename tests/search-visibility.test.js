// What search engines are told: report pages stay readable so their noindex works; the field reference names its subject.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';

const read = (name) => readFileSync(new URL(`../${name}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n');

describe('published test reports', () => {
  const rules = [...read('robots.txt').matchAll(/^[ \t]*Disallow:[ \t]*(\S+)/gim)].map((m) => m[1]);

  it('report pages may be crawled; only files that cannot carry noindex are blocked', () => {
    expect(rules).toEqual(['/coverage/*.json', '/playwright-report/data/']);
  });

  it('every report page gets noindex and the site build fails when one is missed', () => {
    const lines = read('.github/workflows/test.yml').split('\n').map((l) => l.trim()).filter((l) => !l.startsWith('#'));
    const has = (start, part) => lines.some((l) => l.startsWith(start) && l.includes(part));
    expect(has('find _site/coverage _site/playwright-report', 'content="noindex, nofollow"')).toBe(true);
    expect(has('missing=$(grep -rL', 'name="robots" content="noindex')).toBe(true);
    expect(has('if [ -n "$missing" ]', 'exit 1')).toBe(true);
  });
});

describe('field reference snippet', () => {
  const html = read('help.html');
  const meta = (re) => html.match(re)?.[1];

  it('names the subject in a title and description short enough to show whole', () => {
    const title = meta(/<title>(.*?)<\/title>/).replace('&amp;', '&');
    const description = meta(/<meta name="description" content="(.*?)">/);
    expect(title).toMatch(/FHIR Questionnaire.*SDC/);
    expect(title.length).toBeLessThanOrEqual(60);
    expect(description.length).toBeGreaterThanOrEqual(120);
    expect(description.length).toBeLessThanOrEqual(160);
    expect(meta(/<meta property="og:title"\s+content="(.*?)">/).replace('&amp;', '&')).toBe(title);
    expect(meta(/<meta name="twitter:title"\s+content="(.*?)">/).replace('&amp;', '&')).toBe(title);
    expect(meta(/<meta property="og:description"\s+content="(.*?)">/)).toBe(description);
    expect(meta(/<meta name="twitter:description"\s+content="(.*?)">/)).toBe(description);
  });
});
