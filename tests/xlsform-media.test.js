// @vitest-environment jsdom
// XLSForm media columns (image, audio, video, media::image …) are questionnaire-itemMedia, and come back from it.
import { describe, it, expect } from 'vitest';
import { writeWorkbook } from '../js/fhir/converters/xlsform/xlsx.js';
import { parseXlsform, toFHIR } from '../js/fhir/converters/xlsform/index.js';
import { toSheets } from '../js/fhir/converters/xlsform/from-fhir.js';
import { mediaOf, contentTypeOf, columnFor } from '../js/fhir/converters/xlsform/media.js';
import { FHIR } from '../js/fhir/urls/fhir.js';

const wb = (head, rows) => parseXlsform(writeWorkbook([{ name: 'survey', rows: [head, ...rows] }, { name: 'choices', rows: [['list_name', 'name', 'label']] }, { name: 'settings', rows: [['form_title'], ['T']] }]));
const find = (items, id) => { for (const i of items) { if (i.linkId === id) return i; const f = i.item && find(i.item, id); if (f) return f; } };
const media = (item) => item.extension?.find((e) => e.url === FHIR.itemMedia)?.valueAttachment;
const objs = (rows) => ({ header: rows[0], rows: rows.slice(1).map((r) => Object.fromEntries(rows[0].map((h, i) => [h, r[i]]))) });
const back = (q) => objs(toSheets(q, {}).survey);
const HEAD = ['type', 'name', 'label', 'image', 'audio', 'media::video'];

describe('media helpers', () => {
  it.each([['image', 'a.PNG', 'image/png'], ['image', 'a.jpeg', 'image/jpeg'], ['audio', 'a.mp3', 'audio/mpeg'], ['video', 'a.mov', 'video/quicktime'], ['image', 'a.xyz', 'image/*'], ['video', 'noext', 'video/*'], ['audio', 'constructor', 'audio/*']])('%s %s', (kind, file, type) => {
    expect(contentTypeOf(kind, file)).toBe(type);
  });
  it('picks the first of image, audio, video that has a file', () => {
    expect(mediaOf({ image: '', audio: 'a.mp3', video: 'v.mp4' })).toEqual({ col: 'audio', kind: 'audio', file: 'a.mp3' });
    expect(mediaOf({ 'media::video': ' v.mp4 ' })).toEqual({ col: 'media::video', kind: 'video', file: 'v.mp4' });
    expect(mediaOf({ image: '' })).toBeNull();
  });
  it('names the column of an attachment by its kind', () => {
    expect([columnFor('audio/mpeg'), columnFor('video/mp4'), columnFor('image/png'), columnFor('application/pdf'), columnFor(undefined)]).toEqual(['audio', 'video', 'image', 'image', 'image']);
  });
});

describe('import: a media column is the media of the question', () => {
  const q = toFHIR(wb(HEAD, [['text', 'a', 'A', 'logo.png'], ['note', 'n', 'N', '', 'hello.mp3'], ['begin group', 'g', 'G', '', '', 'clip.mp4'], ['text', 'in', 'In'], ['end group'], ['text', 'two', 'Two', 'a.png', 'b.mp3']]), {});
  it('a question, a note and a group carry it as itemMedia', () => {
    expect(media(find(q.item, 'a'))).toEqual({ contentType: 'image/png', url: 'logo.png', title: 'logo.png' });
    expect(media(find(q.item, 'n'))).toEqual({ contentType: 'audio/mpeg', url: 'hello.mp3', title: 'hello.mp3' });
    expect(media(find(q.item, 'g'))).toEqual({ contentType: 'video/mp4', url: 'clip.mp4', title: 'clip.mp4' });
    expect(media(find(q.item, 'in'))).toBeUndefined();
  });
  it('an item has one media: the first, and the other column is kept', () => {
    expect(media(find(q.item, 'two')).url).toBe('a.png');
    expect(back(q).rows.find((r) => r.name === 'two').audio).toBe('b.mp3');
  });
});

describe('export compatibility report', () => {
  it('does not say the media is dropped', async () => {
    const { XLSFormCompatValidator } = await import('../js/fhir/validators/xlsform-compat.js');
    const q = toFHIR(wb(HEAD, [['text', 'a', 'A', 'logo.png']]), {});
    const v = new XLSFormCompatValidator();
    v.enabled = true;
    const issues = await v._run(q, [], {});
    expect(issues.filter((i) => /itemMedia/.test(i.message))).toEqual([]);
  });
});

describe('export: the media goes back to its column', () => {
  const make = () => toFHIR(wb(HEAD, [['text', 'a', 'A', 'logo.png'], ['text', 'v', 'V', '', '', 'clip.mp4'], ['text', 'b', 'B']]), {});
  it('an unedited form has the same columns and files', () => {
    const { rows, header } = back(make());
    expect(rows.find((r) => r.name === 'a').image).toBe('logo.png');
    expect(rows.find((r) => r.name === 'v')['media::video']).toBe('clip.mp4');
    expect(header).toContain('media::video');
  });
  it('a file changed in the builder is written', () => {
    const q = make();
    media(find(q.item, 'a')).url = 'new.png';
    expect(back(q).rows.find((r) => r.name === 'a').image).toBe('new.png');
  });
  it('media removed in the builder is no longer written', () => {
    const q = make();
    find(q.item, 'a').extension = find(q.item, 'a').extension.filter((e) => e.url !== FHIR.itemMedia);
    expect(back(q).rows.find((r) => r.name === 'a').image ?? '').toBe('');
  });
  it('media added in the builder goes to the column of its kind', () => {
    const q = make();
    (find(q.item, 'b').extension ??= []).push({ url: FHIR.itemMedia, valueAttachment: { contentType: 'audio/mpeg', url: 'https://x.example/s.mp3' } });
    const row = back(q).rows.find((r) => r.name === 'b');
    expect(row.audio).toBe('https://x.example/s.mp3');
  });
  it('media stored in the questionnaire itself is reported, not written', () => {
    const q = make();
    media(find(q.item, 'a')).url = 'data:image/png;base64,AAAA';
    const issues = [];
    const rows = objs(toSheets(q, { issues }).survey).rows;
    expect(rows.find((r) => r.name === 'a').image ?? '').toBe('');
    expect(issues.some((i) => i.nodeId === 'a' && /not exported/.test(i.message))).toBe(true);
  });
});
