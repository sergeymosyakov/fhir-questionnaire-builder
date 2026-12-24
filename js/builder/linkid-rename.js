// After a linkId is renamed, moves what pointed at the old one: conditions, expressions and translations.
import { rewriteExpression, collectNodeIds, collectTextKeys, keyOwner } from '../fhir/linkid-remap.js';

const plain = v => Array.isArray(v) || (v && Object.getPrototypeOf(v) === Object.prototype);

// walks plain data only; a node's children are walked as nodes
function rewriteValue(value, idMap) {
  if (typeof value === 'string') return value.includes('linkId') ? rewriteExpression(value, idMap) : value;
  if (!plain(value)) return value;
  for (const key of Object.keys(value)) {
    value[key] = key === 'question' && idMap.has(value[key]) ? idMap.get(value[key]) : rewriteValue(value[key], idMap);
  }
  return value;
}

function rewriteNodes(nodes, idMap) {
  for (const node of nodes) {
    for (const key of Object.keys(node)) if (key !== 'children') node[key] = rewriteValue(node[key], idMap);
    rewriteNodes(node.children ?? [], idMap);
  }
}

/** Nothing moves while another item still carries either id: the reference could mean that one. */
export function renameLinkId(node, before, questDoc) {
  const after = node.id;
  if (!before || before === after) return false;
  const ids = collectNodeIds(questDoc.tree);
  if (ids.includes(before) || ids.filter(id => id === after).length > 1) return false;
  const idMap = new Map([[before, after]]);
  rewriteNodes(questDoc.tree, idMap);
  rewriteValue(questDoc.variables, idMap);
  rewriteValue(questDoc.meta?._rawQuestExtensions, idMap);
  if (!node._helpLinkId) idMap.set(before + '-help', after + '-help');
  const known = new Set([...collectTextKeys(questDoc.tree), ...idMap.keys()]);
  for (const tables of Object.values(questDoc.translations ?? {})) {
    for (const entries of Object.values(tables)) {
      if (!plain(entries)) continue;
      for (const key of Object.keys(entries)) {
        const id = keyOwner(key, known);
        if (!idMap.has(id)) continue;
        entries[idMap.get(id) + key.slice(id.length)] = entries[key];
        delete entries[key];
      }
    }
  }
  return true;
}
