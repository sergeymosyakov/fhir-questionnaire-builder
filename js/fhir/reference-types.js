// The resource types a reference item may point to (the builder edits the first).
/** @returns {string[]} empty when any type is allowed */
export const referenceTypesOf = (node) => (node.referenceResource ? [node.referenceResource, ...(node._moreReferenceResources || [])] : []);
