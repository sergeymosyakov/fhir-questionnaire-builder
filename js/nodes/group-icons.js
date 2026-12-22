// ── Group icon registry: one record per group and repeat entry, keyed by id + entry path ──

export const iconKey = (id, path) => `${id}\u0000${JSON.stringify(path)}`;

/** Forgets the icons of every entry of repeating group `groupId` (under `parentPath`) before they are rendered again, so a removed entry leaves none behind. */
export function pruneEntryIcons(rc, groupId, parentPath) {
  if (!rc.groupIconMap) return;
  const inside = (path) => path.length > parentPath.length && path[parentPath.length].id === groupId && parentPath.every((s, i) => path[i].id === s.id && path[i].idx === s.idx);
  for (const [key, entry] of [...rc.groupIconMap]) if (inside(entry.path ?? [])) rc.groupIconMap.delete(key);
}
