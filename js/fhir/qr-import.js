// Parse and load answers from a FHIR R4 QuestionnaireResponse into the plain values object
import { joinCodes } from './checklist-codec.js';
import { collectResponseCodings } from './coding-resolver.js';
import { hasEntries, isGroupEntries, isSubEntries, entriesKey, subKey, subOwner } from './entries.js';
import { dropEmptyUnread, isAnswered, keepUnmentioned, unreadValue } from './qr-merge.js';
import { carriesAnswer, hasValue } from './qr-builder.js';

// All builder nodes of the tree by linkId
function _nodesById(nodes, map = new Map()) {
  for (const n of nodes) {
    if (n.id) map.set(n.id, n);
    if (n.children) _nodesById(n.children, map);
  }
  return map;
}

// Flatten QR item[] recursively → { [linkId]: [row0, row1, …] } (repeat rows as array).
// A repeating group instead maps to one answer map per QR item occurrence, as the store expects.
// Containers are null-prototype so linkIds like 'constructor' or '__proto__' are plain keys.
function _flattenQR(items, out = Object.create(null), repeatGroups = new Set(), openChoiceIds = new Set(), skipped = [], parents = new Set()) {
  for (const item of items || []) {
    if (item.linkId === '__proto__') continue;
    if (repeatGroups.has(item.linkId)) {
      (out[item.linkId] ||= []).push(_flattenQR(item.item, Object.create(null), repeatGroups, openChoiceIds, skipped, parents));
      continue;
    }
    if (item.answer && item.answer.length) {
      const extractVal = ans => {
        if (ans.valueBoolean  !== undefined) return ans.valueBoolean;
        // open-choice keeps the whole Coding (a picked option); other choice types keep the code
        if (ans.valueCoding   !== undefined) {
          if (!openChoiceIds.has(item.linkId)) {
            if (ans.valueCoding.code == null || ans.valueCoding.code === '') skipped.push(item.linkId); // a coding with only a display has no code to select; said so, not guessed
            return ans.valueCoding.code;
          }
          const c = ans.valueCoding;
          return { code: c.code ?? c.display ?? '', ...(c.display ? { display: c.display } : {}), ...(c.system ? { system: c.system } : {}) };
        }
        if (ans.valueDecimal  !== undefined) return ans.valueDecimal;
        if (ans.valueInteger  !== undefined) return ans.valueInteger;
        if (ans.valueDate      !== undefined) return ans.valueDate;
        if (ans.valueDateTime  !== undefined) return ans.valueDateTime;
        if (ans.valueTime      !== undefined) return ans.valueTime;
        if (ans.valueQuantity  !== undefined) return {
          value: ans.valueQuantity.value, unit: ans.valueQuantity.code || ans.valueQuantity.unit || '',
          ...(ans.valueQuantity.system ? { system: ans.valueQuantity.system } : {}),
          ...(ans.valueQuantity.code   ? { code:   ans.valueQuantity.code }   : {}),
          ...(ans.valueQuantity.comparator ? { comparator: ans.valueQuantity.comparator } : {}),
        };
        if (ans.valueUri       !== undefined) return ans.valueUri;
        if (ans.valueReference !== undefined) return {
          reference: ans.valueReference.reference || '',
          ...(ans.valueReference.type ? { type: ans.valueReference.type } : {}),
          ...(ans.valueReference.identifier ? { identifier: JSON.parse(JSON.stringify(ans.valueReference.identifier)) } : {}),
          ...(ans.valueReference.display ? { display: ans.valueReference.display } : {}),
        };
        // The store keeps the file-chip fields plus the original Attachment so export can restore it verbatim
        if (ans.valueAttachment !== undefined) return {
          name: ans.valueAttachment.title || ans.valueAttachment.url || '',
          type: ans.valueAttachment.contentType || '',
          size: ans.valueAttachment.size,
          attachment: JSON.parse(JSON.stringify(ans.valueAttachment)),
        };
        if (ans.valueString    !== undefined) return ans.valueString;
        return undefined;
      };
      if (parents.has(item.linkId)) {
        // one value and one map of sub-answers per answer, kept in step (an answer may hold sub-items only)
        const given = item.answer.filter(ans => hasValue(ans) || ans.item?.some(carriesAnswer));
        if (!given.length) continue;
        const values = (out[item.linkId] ||= []);
        const maps = (out[subKey(item.linkId)] ||= []);
        for (const ans of given) {
          const value = extractVal(ans);
          const map = _flattenQR(ans.item, Object.create(null), repeatGroups, openChoiceIds, skipped, parents);
          if (value === undefined && hasValue(ans)) unreadValue.add(map);
          values.push(value);
          maps.push(map);
        }
        continue;
      }
      // the same linkId twice in one scope adds to the earlier answers instead of replacing them
      const vals = item.answer.map(extractVal).filter(v => v !== undefined);
      if (vals.length) out[item.linkId] = [...(out[item.linkId] || []), ...vals];
      // Nested items inside answers (non-group questions with sub-items)
      for (const ans of item.answer) {
        if (ans.item) _flattenQR(ans.item, out, repeatGroups, openChoiceIds, skipped, parents);
      }
    }
    // Group children
    if (item.item) _flattenQR(item.item, out, repeatGroups, openChoiceIds, skipped, parents);
  }
  return out;
}

// Collect open-choice node linkIds from tree
function _collectOpenChoiceIds(nodes, set = new Set()) {
  for (const n of nodes) {
    if (n.itemType === 'open-choice' && n.id) set.add(n.id);
    if (n.children) _collectOpenChoiceIds(n.children, set);
  }
  return set;
}

// Collect the linkIds of repeating questions with sub-items
function _collectParentIds(nodes, set = new Set()) {
  for (const n of nodes) {
    if (isSubEntries(n) && n.id) set.add(n.id);
    if (n.children) _collectParentIds(n.children, set);
  }
  return set;
}

// Collect repeating group linkIds from tree
function _collectRepeatGroupIds(nodes, set = new Set()) {
  for (const n of nodes) {
    if (n.type === 'group' && n.repeats && n.id) set.add(n.id);
    if (n.children) _collectRepeatGroupIds(n.children, set);
  }
  return set;
}

// Takes out of the maps read from a response the items the form does not have, and the answers that held nothing else.
function dropUnknown(map, byId, unmatched) {
  for (const key of Object.keys(map)) {
    if (subOwner(key) !== null && byId.has(subOwner(key))) continue; // goes with its question
    const node = byId.get(key);
    if (!node) { unmatched.add(key); delete map[key]; continue; }
    if (isGroupEntries(node)) { map[key].forEach((entry) => dropUnknown(entry, byId, unmatched)); continue; }
    const maps = map[subKey(key)];
    if (!maps) continue;
    maps.forEach((entry) => dropUnknown(entry, byId, unmatched));
    const holds = map[key].map((v, i) => v !== undefined || unreadValue.has(maps[i]) || isAnswered(node.children, maps[i]));
    map[key] = map[key].filter((_, i) => holds[i]);
    map[subKey(key)] = maps.filter((_, i) => holds[i]);
    if (!map[key].length) { delete map[key]; delete map[subKey(key)]; }
  }
}

/**
 * Load QR answers into the plain `values` object.
 * Only loads answers for linkIds that exist in the current questionnaire tree.
 * @param {object} qrJson - Parsed QuestionnaireResponse JSON
 * @param {object} values - Plain values store (modified in-place)
 * @param {Array}  tree   - Current builder tree array
 * @returns {{ ok: boolean, error?: string, loaded: number, unmatched: string[], replaced: string[], leftOut: string[], questionnaire: string }}
 *   replaced: titles of the repeating groups and questions whose typed entries or sub-answers gave way to those of the response
 *   leftOut: titles of the questions with sub-answers that were not taken, because the value they belong to could not be read
 */
export function importQRAnswers(qrJson, values, tree) {
  if (!qrJson || qrJson.resourceType !== 'QuestionnaireResponse') {
    const rt = qrJson?.resourceType ?? 'unknown';
    return { ok: false, error: 'Not a QuestionnaireResponse (resourceType: ' + rt + ')' };
  }

  const byId      = _nodesById(tree);
  const skipped   = [];
  const extracted = _flattenQR(qrJson.item || [], undefined, _collectRepeatGroupIds(tree), _collectOpenChoiceIds(tree), skipped, _collectParentIds(tree));
  const unmatched = new Set();
  const report    = { replaced: new Set(), leftOut: new Set() };
  let loaded = 0;

  dropUnknown(extracted, byId, unmatched);

  // Merge multi-answer QR entries for checklist items into a single encoded row (also inside repeating-group instances)
  const mergeChecklists = (nodes, scope) => {
    for (const n of nodes) {
      if (n.itemType === 'checklist') {
        const arr = Object.hasOwn(scope, n.id) ? scope[n.id] : undefined;
        if (Array.isArray(arr) && (arr.length > 1 || (arr.length === 1 && typeof arr[0] === 'string'))) {
          scope[n.id] = [joinCodes(arr.filter(v => v !== undefined))];
        }
      }
      if (!n.children?.length) continue;
      if (hasEntries(n)) {
        const rows = Object.hasOwn(scope, entriesKey(n)) ? scope[entriesKey(n)] : undefined;
        if (Array.isArray(rows)) for (const row of rows) if (row && typeof row === 'object') mergeChecklists(n.children, row);
      } else mergeChecklists(n.children, scope);
    }
  };
  mergeChecklists(tree, extracted); // only what the response brought: stored checklists are encoded already

  keepUnmentioned(extracted, values, tree, report);
  dropEmptyUnread(extracted, tree);

  for (const [linkId, arr] of Object.entries(extracted)) {
    values[linkId] = arr;
    const node = byId.get(linkId); // sub-answers are counted with their question, and an outline of entries holds no answer
    if (node && (!isGroupEntries(node) || arr.some((entry) => isAnswered(node.children, entry)))) loaded++;
  }

  return { ok: true, loaded, unmatched: [...unmatched], replaced: [...report.replaced], leftOut: [...report.leftOut], skipped: [...new Set(skipped)], questionnaire: qrJson.questionnaire || '', codings: collectResponseCodings(qrJson.item),
    meta: {
      status:           qrJson.status  || 'in-progress',
      subject:          qrJson.subject?.reference || '',
      author:           qrJson.author?.reference  || '',
      id:               qrJson.id || '',
      language:         qrJson.language || '',
      metaVersionId:    qrJson.meta?.versionId || '',
      metaSource:       qrJson.meta?.source    || '',
      metaProfile:      (qrJson.meta?.profile  || []).slice(),
      metaTag:          (qrJson.meta?.tag       || []).map(c => ({ ...c })),
      metaSecurity:     (qrJson.meta?.security  || []).map(c => ({ ...c })),
    },
  };
}
