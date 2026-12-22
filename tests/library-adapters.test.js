// @vitest-environment jsdom
import { describe, it, expect, afterEach, vi } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { sanitizeHtml, canSanitize } from '../js/core/html-sanitizer.js';
import { renderMarkdown, renderMarkdownInline } from '../js/core/markdown.js';
import { getFhirpath, fhirModel } from '../js/core/fhirpath.js';

afterEach(() => { vi.unstubAllGlobals(); });

describe('html sanitizer adapter', () => {
  it('returns null while the library is not loaded', () => {
    vi.stubGlobal('DOMPurify', undefined);
    expect(canSanitize()).toBe(false);
    expect(sanitizeHtml('<b>x</b>')).toBeNull();
  });
  it('delegates to the library when loaded', () => {
    vi.stubGlobal('DOMPurify', { sanitize: (h) => `clean:${h}` });
    expect(canSanitize()).toBe(true);
    expect(sanitizeHtml('<b>x</b>')).toBe('clean:<b>x</b>');
  });
});

describe('markdown adapter', () => {
  const marked = { parse: (m) => `<p>${m}</p>`, parseInline: (m) => `<i>${m}</i>` };
  const purify = { sanitize: (h) => h.toUpperCase() };
  it('returns null when the parser is missing', () => {
    vi.stubGlobal('marked', undefined); vi.stubGlobal('DOMPurify', purify);
    expect(renderMarkdownInline('a')).toBeNull();
  });
  it('returns null, without parsing, when only the sanitiser is missing', () => {
    const parseInline = vi.fn();
    vi.stubGlobal('marked', { parseInline }); vi.stubGlobal('DOMPurify', undefined);
    expect(renderMarkdownInline('a')).toBeNull();
    expect(parseInline).not.toHaveBeenCalled();
  });
  it('parses and sanitises', () => {
    vi.stubGlobal('marked', marked); vi.stubGlobal('DOMPurify', purify);
    expect(renderMarkdownInline('a')).toBe('<I>A</I>');
    expect(renderMarkdown('a')).toBe('<P>A</P>');
  });
  it('block Markdown is null while the parser or the sanitiser is missing', () => {
    vi.stubGlobal('marked', undefined); vi.stubGlobal('DOMPurify', purify);
    expect(renderMarkdown('a')).toBeNull();
    vi.stubGlobal('marked', marked); vi.stubGlobal('DOMPurify', undefined);
    expect(renderMarkdown('a')).toBeNull();
  });
});

describe('fhirpath adapter', () => {
  it('reads the globals at call time', () => {
    vi.stubGlobal('fhirpath', undefined); vi.stubGlobal('fhirpath_r4_model', undefined);
    expect(getFhirpath()).toBeUndefined();
    expect(fhirModel()).toBeUndefined();
    const fp = { evaluate() {} }; const model = {};
    vi.stubGlobal('fhirpath', fp); vi.stubGlobal('fhirpath_r4_model', model);
    expect(getFhirpath()).toBe(fp);
    expect(fhirModel()).toBe(model);
  });
});

// Each library is reached from exactly one module of ours, so replacing it touches one file.
const walk = (dir) => readdirSync(dir, { withFileTypes: true }).flatMap((d) => (d.isDirectory() ? walk(join(dir, d.name)) : [join(dir, d.name)]));
// Blanks comments but keeps strings and regex literals, so a `//` or `/*` inside a string never hides code.
function stripComments(src) {
  let out = ''; let i = 0; let prev = ''; // prev = last significant char, to tell a regex `/` from a division
  const REGEX_AFTER = /[(,=:[!&|?{};+\-*%<>~^]/;
  while (i < src.length) {
    const c = src[i]; const n = src[i + 1];
    if (c === '/' && n === '/') { while (i < src.length && src[i] !== '\n') i++; continue; }
    if (c === '/' && n === '*') { const e = src.indexOf('*/', i + 2); i = e < 0 ? src.length : e + 2; out += ' '; continue; }
    if (c === '"' || c === "'" || c === '`' || (c === '/' && (prev === '' || REGEX_AFTER.test(prev) || /\b(?:return|typeof|case)$/.test(out.trimEnd())))) {
      let j = i + 1; let inClass = false;
      while (j < src.length && (c === '/' ? (src[j] !== '/' || inClass) : src[j] !== c)) {
        if (src[j] === '\\') j++;
        else if (c === '/') { if (src[j] === '[') inClass = true; else if (src[j] === ']') inClass = false; }
        else if (c !== '`' && src[j] === '\n') break;
        j++;
      }
      out += src.slice(i, j + 1); i = j + 1; prev = c; continue;
    }
    out += c; i++;
    if (!/\s/.test(c)) prev = c;
  }
  return out;
}
const sources = ['js', 'docs-site'].flatMap(walk).filter((f) => f.endsWith('.js')).map((f) => [f.split('\\').join('/'), stripComments(readFileSync(f, 'utf8'))]);
const GLOBAL = (name) => new RegExp(`\\b(?:window|globalThis|self)\\s*(?:\\.|\\?\\.|\\[\\s*['"])\\s*${name}\\b`);
const BARE = (name) => new RegExp(`(?<![\\w.$'"/-])${name}\\s*(?:\\.|\\?\\.|\\()`); // `name.x`, `name?.x`, `name(`
const SPEC = (name) => new RegExp(`(?:from|import\\()\\s*['"]${name}['"]`);
const LIB = (file) => new RegExp(`lib/${file}`);
const ALIAS = [/\b(?:const|let|var)\s+\w+\s*=\s*(?:window|globalThis|self)\s*[;,)]/, /\}\s*=\s*(?:window|globalThis|self)\b/]; // `const w = window`, `const { x } = window`
const GUARDS = [
  ['DOMPurify', [GLOBAL('DOMPurify'), /\bDOMPurify\b/, LIB('dompurify'), SPEC('dompurify'), ...ALIAS], ['js/core/html-sanitizer.js'], []],
  ['marked', [GLOBAL('marked'), BARE('marked'), SPEC('marked'), LIB('marked'), ...ALIAS], ['js/core/markdown.js', 'js/core/markdown-static.js'], []], // the second is the Node-side page generator's runtime
  ['fhirpath.js', [GLOBAL('fhirpath(?:_r4_model)?'), BARE('fhirpath'), /\bfhirpath_r4_model\b/, SPEC('fhirpath'), LIB('fhirpath'), ...ALIAS], ['js/core/fhirpath.js'], []],
  ['supabase-js', [GLOBAL('supabase'), LIB('supabase'), SPEC('@supabase/supabase-js'), ...ALIAS], ['js/auth/supabase-client.js'], []],
  ['cql-execution / cql-exec-fhir', [LIB('cql-'), SPEC('cql-execution'), SPEC('cql-exec-fhir')], ['js/fhir/cql-engine.js'], []],
  ['fhir-structuremap-js', [LIB('fhir-structuremap-js'), SPEC('fhir-structuremap-js')], ['js/fhir/structuremap-engine.js'], []],
];
describe('library adapters', () => {
  for (const [name, patterns, adapters, exempt] of GUARDS) {
    const reaches = (text) => patterns.some((p) => p.test(text));
    it(`${name} is reached only through ${adapters.join(' / ')}`, () => {
      expect(sources.filter(([f, text]) => !adapters.includes(f) && !exempt.includes(f) && reaches(text)).map(([f]) => f)).toEqual([]);
      expect(sources.filter(([f, text]) => adapters.includes(f) && reaches(text)).length).toBe(adapters.length);
    });
  }
  it('comment stripping keeps code that follows a // or /* inside a string', () => {
    expect(stripComments("const s = 'a //b'; DOMPurify.sanitize(x)")).toContain('DOMPurify.sanitize');
    expect(stripComments("const g = '/*'; window.DOMPurify; const h = '*/';")).toContain('window.DOMPurify');
    expect(stripComments('const r = /a\\/\\/b/; marked.parse(x)')).toContain('marked.parse');
    expect(stripComments('x = 1 // window.DOMPurify\ny = 2')).not.toContain('DOMPurify');
    expect(stripComments('/* window.DOMPurify */ y')).not.toContain('DOMPurify');
    expect(stripComments('x = "a"//window.DOMPurify')).not.toContain('DOMPurify');
  });
  it('catches the forms a lazy pattern would miss', () => {
    const hits = (name, code) => GUARDS.find(([n]) => n === name)[1].some((p) => p.test(code));
    expect(hits('fhirpath.js', 'globalThis.fhirpath.evaluate(a)')).toBe(true);
    expect(hits('fhirpath.js', "window['fhirpath']")).toBe(true);
    expect(hits('fhirpath.js', 'fhirpath.evaluate(a, b)')).toBe(true);
    expect(hits('fhirpath.js', 'import fp from "fhirpath"')).toBe(true);
    expect(hits('marked', 'import { marked } from "marked"')).toBe(true);
    expect(hits('marked', 'marked.use(x)')).toBe(true);
    expect(hits('DOMPurify', 'DOMPurify?.sanitize(x)')).toBe(true);
    expect(hits('DOMPurify', 'window?.DOMPurify')).toBe(true);
    expect(hits('fhir-structuremap-js', "from 'fhir-structuremap-js'")).toBe(true);
    expect(hits('fhirpath.js', 'const w = window; w.x')).toBe(true);
    expect(hits('fhirpath.js', 'const { fhirpath } = window')).toBe(true);
    expect(hits('fhirpath.js', 'evaluate(r, e, null, fhirpath_r4_model)')).toBe(true);
    expect(hits('DOMPurify', 'const p = DOMPurify;')).toBe(true);
    expect(hits('DOMPurify', "import p from '../lib/dompurify.min.js'")).toBe(true);
    expect(hits('supabase-js', "import { createClient } from '@supabase/supabase-js'")).toBe(true);
    expect(hits('marked', 'let marked = "";')).toBe(false);
    expect(hits('fhirpath.js', 'const fhirpath = getFhirpath();')).toBe(false);
  });
});
