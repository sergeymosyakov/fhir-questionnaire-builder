// What a copied node needs beside its own JSON: the translations kept by linkId and the contained resources it points to.

import { keyOwner, collectTextKeys } from '../fhir/linkid-remap.js';

// [id, help id, id of the parent] of a node and everything under it
const nodeKeys = (node, parent = null, out = []) => {
  out.push([node.id, node.helpKey, parent]);
  for (const c of node.children ?? []) nodeKeys(c, node.id, out);
  return out;
};

// every '#id' the value mentions, contained resources included when they point further
const localRefs = (value, out = new Set()) => {
  if (typeof value === 'string') { if (value.startsWith('#')) out.add(value.slice(1)); } else if (value && typeof value === 'object') Object.values(value).forEach(v => localRefs(v, out));
  return out;
};

const rewriteRefs = (value, ids) => {
  if (!value || typeof value !== 'object') return;
  for (const [k, v] of Object.entries(value)) {
    if (typeof v === 'string' && v.startsWith('#') && ids.has(v.slice(1))) value[k] = '#' + ids.get(v.slice(1));
    else rewriteRefs(v, ids);
  }
};

export function carriedBy(node, fhirItem, questDoc) {
  const keys = nodeKeys(node);
  const ids = new Set(keys.flatMap(([id, help]) => [id, help]));
  const known = new Set([...collectTextKeys(questDoc.tree ?? []), ...ids]);
  const translations = [];
  for (const [lang, tables] of Object.entries(questDoc.translations ?? {})) {
    for (const [table, entries] of Object.entries(tables)) {
      if (!entries || typeof entries !== 'object') continue;
      for (const [key, text] of Object.entries(entries)) {
        const id = keyOwner(key, known);
        if (ids.has(id)) translations.push({ lang, table, id, rest: key.slice(id.length), text });
      }
    }
  }
  const refs = localRefs(fhirItem);
  const contained = [];
  for (const id of refs) { // a Set visits what is added while it is walked
    const resource = (questDoc.contained ?? []).find(r => r.id === id);
    if (!resource) continue;
    contained.push(structuredClone(resource));
    localRefs(resource, refs);
  }
  return { keys, translations, contained };
}

/** Adds the carried resources the form lacks; one whose id is taken by another resource gets a new id, and fhirItem follows it. */
export function restoreContained(fhirItem, carried, questDoc) {
  if (!carried.length) return false;
  const before = questDoc.contained?.length ?? 0;
  const list = (questDoc.contained ??= []);
  const renamed = new Map();
  const copies = structuredClone(carried);
  for (const resource of copies) {
    const same = r => JSON.stringify({ ...r, id: null }) === JSON.stringify({ ...resource, id: null });
    let id = resource.id;
    for (let n = 2; list.some(r => r.id === id && !same(r)); n++) id = `${resource.id}-${n}`;
    if (id !== resource.id) renamed.set(resource.id, id);
  }
  rewriteRefs(fhirItem, renamed);
  for (const resource of copies) {
    rewriteRefs(resource, renamed);
    resource.id = renamed.get(resource.id) ?? resource.id;
    if (!list.some(r => r.id === resource.id)) list.push(resource);
  }
  return list.length > before;
}

/** Puts the carried translations under the ids of the copy; idMap = linkId → linkId in the copy (remapSubtree). */
export function restoreTranslations(node, carried, questDoc, idMap) {
  const helpOf = new Map(nodeKeys(node)); // id → help id, in the copy
  const ids = new Map();
  for (const [id, help, parent] of carried.keys) {
    const to = idMap.get(id);
    // a display child with the Help control is no node in the copy: it became the help text of its parent
    ids.set(id, helpOf.has(to) ? to : helpOf.get(idMap.get(parent)));
    ids.set(help, helpOf.has(idMap.get(help)) ? idMap.get(help) : helpOf.get(to));
  }
  const all = (questDoc.translations ??= {});
  for (const { lang, table, id, rest, text } of carried.translations) {
    if (!ids.get(id)) continue;
    all[lang] ??= { title: '', items: {}, opts: {}, ui: {}, xhtml: {}, markdown: {}, msgs: {} };
    (all[lang][table] ??= {})[ids.get(id) + rest] = text;
  }
}
