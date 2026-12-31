// ── The order of a list that was edited, beside the order it had ──
/** The longest part of `now` that is in the order of `then`: the ones that stayed where they were. */
export function stayed(then, now) {
  const at = new Map(then.map((name, i) => [name, i]));
  const known = now.filter((name) => at.has(name));
  const ends = []; // the best run of each length ends here
  const from = new Map();
  for (const name of known) {
    let [lo, hi] = [0, ends.length];
    while (lo < hi) { const mid = (lo + hi) >> 1; if (at.get(ends[mid]) < at.get(name)) lo = mid + 1; else hi = mid; }
    from.set(name, ends[lo - 1]);
    ends[lo] = name;
  }
  const out = new Set();
  for (let name = ends.at(-1); name !== undefined; name = from.get(name)) out.add(name);
  return out;
}
