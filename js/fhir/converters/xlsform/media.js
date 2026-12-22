// ── Media columns of an XLSForm row (`image`, `audio`, `video`, `media::image` …) ↔ questionnaire-itemMedia ──

const KINDS = ['image', 'audio', 'video'];
const COLUMNS = KINDS.flatMap((k) => [k, `media::${k}`]);
const TYPES = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', svg: 'image/svg+xml', webp: 'image/webp', bmp: 'image/bmp', mp3: 'audio/mpeg', wav: 'audio/wav', ogg: 'audio/ogg', m4a: 'audio/mp4', aac: 'audio/aac', mp4: 'video/mp4', webm: 'video/webm', mov: 'video/quicktime', mpeg: 'video/mpeg' };

/** The media of a row: the first of image, audio, video that has a file name → { col (key in the row), kind, file }; null when there is none. */
export function mediaOf(row) {
  for (const col of COLUMNS) {
    const file = row[col] === undefined ? '' : String(row[col]).trim();
    if (file) return { col, kind: col.replace('media::', ''), file };
  }
  return null;
}

/** MIME type for a file name, else the kind's wildcard (`image/*`). */
export function contentTypeOf(kind, file) {
  const ext = /\.([A-Za-z0-9]+)$/.exec(file)?.[1]?.toLowerCase();
  return (ext && Object.hasOwn(TYPES, ext) ? TYPES[ext] : null) ?? `${kind}/*`;
}

/** The column an attachment goes back to when the import did not name one: its kind from the content type. */
export const columnFor = (contentType) => { const k = String(contentType || '').split('/')[0]; return KINDS.includes(k) ? k : 'image'; };
