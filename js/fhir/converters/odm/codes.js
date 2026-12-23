// ── ODM Alias ↔ FHIR item.code: an Alias whose Context is the address of a code system is a code ──

const SYSTEM = /^(https?:\/\/|urn:)\S+$/i;
const CODE = /^\S+( \S+)*$/; // a FHIR code: no leading, trailing or double spaces

export const isCodeAlias = (a) => SYSTEM.test(a.context) && CODE.test(a.name);
export const isWritableCode = (c) => isCodeAlias({ context: String(c?.system ?? ''), name: String(c?.code ?? '') });

/** The Alias list to write: the imported ones (a code alias only while the question still has that code), then the new codes. */
export function aliasesOf(codes, meta) {
  const key = (a) => `${a.context}\u0000${a.name}`;
  const now = codes.filter(isWritableCode).map((c) => ({ context: c.system, name: c.code }));
  const current = new Set(now.map(key));
  const kept = (meta?.aliases || []).filter((a) => !meta.codesFromAliases || !isCodeAlias(a) || current.has(key(a)));
  const seen = new Set(kept.map(key));
  return [...kept, ...now.filter((a) => !seen.has(key(a)) && seen.add(key(a)))];
}
