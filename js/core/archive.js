// ── ZIP access behind one seam — the only module that knows which library reads and writes archives ──
import { unzipSync, zipSync, strFromU8, strToU8 } from '../../lib/fflate.esm.js';

const FIXED_TIME = Date.UTC(2000, 0, 1); // same input, same bytes
const MAX_UNPACKED_BYTES = 64 * 1024 * 1024; // guards against zip bombs

/** Archive bytes → Map(path → bytes). Throws when the data is not a ZIP or unpacks past the size cap. */
export function readZip(bytes) {
  let total = 0;
  const files = unzipSync(bytes, { filter: f => { total += f.originalSize; if (total > MAX_UNPACKED_BYTES) throw new Error('Archive is too large'); return true; } });
  return new Map(Object.entries(files));
}

/** { path: string | bytes } → archive bytes. */
export function writeZip(files) {
  return zipSync(Object.fromEntries(Object.entries(files).map(([path, data]) => [path, typeof data === 'string' ? strToU8(data) : data])), { mtime: FIXED_TIME });
}

export const bytesToText = (bytes) => strFromU8(bytes);
export const textToBytes = (text) => strToU8(text);
