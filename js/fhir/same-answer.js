// Whether two stored answers are the same one: typed, loaded and computed answers differ in form.
import { isCoded } from './open-choice-value.js';

const ZONED = /T.*(Z|[+-]\d{2}:\d{2})$/;
const number = (v) => (String(v ?? '').trim() === '' ? NaN : Number(v)); // a cleared field is not 0

const isObject = (v) => v !== null && typeof v === 'object';
// What only one side states is no difference when `loose`
const agree = (a, b, loose) => (a ?? '') === (b ?? '') || (loose && (!a || !b));

const sameIdentifier = (a, b, loose) => !!a?.value && a.value === b?.value && agree(a.system, b.system, loose);

function sameReference(a, b, loose) {
  if (a.reference && b.reference) return a.reference === b.reference;
  return sameIdentifier(a.identifier, b.identifier, loose);
}

function sameFile(a, b) {
  const [x, y] = [a.attachment, b.attachment];
  if (x && y && !(agree(x.url, y.url) && agree(x.data, y.data))) return false;
  return !!a.name && a.name === b.name && agree(a.type, b.type, true) && agree(a.size, b.size, true);
}

function sameMeaning(a, b, loose) {
  if (typeof a === 'number' || typeof b === 'number') return !isObject(a) && !isObject(b) && number(a) === number(b);
  if (ZONED.test(a) && ZONED.test(b)) return Date.parse(a) === Date.parse(b); // Z and +00:00
  if (!isObject(a) || !isObject(b)) return false; // free text is never the option it spells
  if (isCoded(a) || isCoded(b)) return isCoded(a) && isCoded(b) && a.code === b.code && agree(a.system, b.system, loose);
  if (a.value !== undefined && b.value !== undefined) {
    return number(a.value) === number(b.value) && agree(a.comparator, b.comparator) && agree(a.code || a.unit, b.code || b.unit) && agree(a.system, b.system, loose);
  }
  if (a.name !== undefined || b.name !== undefined) return sameFile(a, b);
  return sameReference(a, b, loose);
}

/** For each answer of `after`, the index in `before` of the same answer, or -1; each index is given once. */
export function matchAnswers(before, after) {
  const found = after.map(() => -1);
  const pass = (same, onlyOne) => after.forEach((v, i) => {
    if (found[i] >= 0) return;
    const at = before.flatMap((old, j) => (!found.includes(j) && same(old, v) ? [j] : []));
    const rivals = onlyOne && at.length ? after.filter((x, k) => found[k] < 0 && same(before[at[0]], x)).length : 1;
    if (at.length && (!onlyOne || (at.length === 1 && rivals === 1))) found[i] = at[0];
  });
  pass((a, b) => JSON.stringify(a) === JSON.stringify(b));
  pass((a, b) => sameMeaning(a, b, false));
  pass((a, b) => sameMeaning(a, b, true), true); // a system one side leaves out: only when it cannot be mistaken
  return found;
}
