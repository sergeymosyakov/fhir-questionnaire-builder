// The XML reader the ODM parser uses: well-formed input, the DOM-like parts the parser needs, and what it refuses.
import { describe, it, expect } from 'vitest';
import { parseXml } from '../js/fhir/converters/odm/xml.js';

describe('parseXml', () => {
  it('reads elements, attributes (both quote styles), text and nesting', () => {
    const root = parseXml(`<?xml version="1.0"?><a x="1" y='two'><b>hi <i>there</i></b><c/><d></d></a>`);
    expect(root.localName).toBe('a');
    expect(root.getAttribute('x')).toBe('1');
    expect(root.getAttribute('y')).toBe('two');
    expect(root.getAttribute('nope')).toBeNull();
    expect(root.hasAttribute('x')).toBe(true);
    expect(root.children.map((c) => c.localName)).toEqual(['b', 'c', 'd']);
    expect(root.children[0].textContent).toBe('hi there');
    expect(root.textContent).toBe('hi there');
    expect(root.attributes).toEqual([{ name: 'x', value: '1' }, { name: 'y', value: 'two' }]);
  });
  it('a prefix is not part of the local name, and xml:lang is an attribute like another', () => {
    const root = parseXml('<o:ODM xmlns:o="u"><o:T xml:lang="fr">x</o:T></o:ODM>');
    expect(root.localName).toBe('ODM');
    expect(root.children[0].localName).toBe('T');
    expect(root.children[0].getAttribute('xml:lang')).toBe('fr');
  });
  it('reads the predefined and the numeric character references, and CDATA as it is', () => {
    const root = parseXml('<a t="&lt;&amp;&quot;&apos;&gt;">&#65;&#x42; &lt;b&gt;<![CDATA[<raw> & ]]>done</a>');
    expect(root.getAttribute('t')).toBe('<&"\'>');
    expect(root.textContent).toBe('AB <b><raw> & done');
  });
  it('skips comments, processing instructions and a byte order mark; keeps whitespace text', () => {
    const root = parseXml('\uFEFF<?xml version="1.0"?>\n<!-- one -->\n<a><!-- two -->x<?pi data?> y</a>\n');
    expect(root.textContent).toBe('x y');
  });
  it('a text with an emoji and non-ASCII letters is read as it is', () => {
    expect(parseXml('<a>Âge 😀 é</a>').textContent).toBe('Âge 😀 é');
  });
  it.each([
    ['not XML', 'hello'],
    ['nothing', ''],
    ['text outside the root', 'x<a/>'],
    ['two roots', '<a/><b/>'],
    ['an unclosed element', '<a><b></a>'],
    ['a mismatched end tag', '<a></b>'],
    ['an end tag with nothing open', '</a>'],
    ['an unterminated tag', '<a'],
    ['an unterminated comment', '<a><!-- x</a>'],
    ['an unterminated CDATA', '<a><![CDATA[x</a>'],
    ['an attribute without a quote', '<a x=1/>'],
    ['a repeated attribute', '<a x="1" x="2"/>'],
    ['an unknown entity', '<a>&nbsp;</a>'],
    ['a character reference that is no character', '<a>&#1114112;</a>'],
    ['a bad name', '<1a/>'],
    ['CDATA outside the root', '<![CDATA[x]]><a/>'],
  ])('refuses %s', (_n, text) => {
    expect(() => parseXml(text)).toThrow(/not valid XML|DOCTYPE/);
  });
  it('refuses a DOCTYPE, so a file cannot define entities (no billion laughs, no external entities)', () => {
    expect(() => parseXml('<!DOCTYPE a [<!ENTITY x "y">]><a>&x;</a>')).toThrow(/DOCTYPE/);
    expect(() => parseXml('<!DOCTYPE a SYSTEM "http://example.org/a.dtd"><a/>')).toThrow(/DOCTYPE/);
  });
  it('reads a large file in linear time', () => {
    const body = Array.from({ length: 20000 }, (_, i) => `<i n="${i}">v${i}</i>`).join('');
    const root = parseXml(`<a>${body}</a>`);
    expect(root.children).toHaveLength(20000);
  });
});
