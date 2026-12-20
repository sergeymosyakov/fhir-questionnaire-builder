import { Section } from '../section.js';

export class ItemSection extends Section {
  /** Return a partial pending object initialised from node. */
  initPending(_node)       { return {}; }
  /** Write draft values back to the node on Apply. */
  commit(_pending, _node)  {}
  /** Apply changes staged during editing (not part of Copy to…); returns the node, which may have been replaced. */
  applyStaged(_pending, node) { return node; }
  /** Return a patch object to apply to a node (null value = delete key). */
  buildPatch(_pending, _node) { return {}; }
}
