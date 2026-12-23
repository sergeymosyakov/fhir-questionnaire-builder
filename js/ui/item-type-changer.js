// ── Changes an item's answer type on request, then lets each Answer Type section clean up ──
import { AppEvents, EventState } from '../events.js';
import { changeNodeType } from '../nodes/change-type.js';
import { ANSWER_TYPE_SECTIONS } from './modals/answer-type/index.js';
import { untouched } from './modals/section.js';

export class ItemTypeChanger {
  constructor() {
    document.addEventListener(AppEvents.ITEM_TYPE_CHANGE_REQUESTED, e => this._change(e.detail ?? {}));
  }

  // `pending` is the dialog's draft; without it the draft is read from the node itself
  _change({ node, type, pending }) {
    if (!node || !type) return;
    const { questDoc, answerStore } = EventState.get(AppEvents.APP_CONTEXT_READY) ?? {};
    const draft = pending ?? Object.assign({}, ...ANSWER_TYPE_SECTIONS.map(s => s.initPending(node)));
    // with the type unchanged only the sections the user touched write; a new type needs every section to clean up
    const sections = type === node.itemType ? ANSWER_TYPE_SECTIONS.filter(s => !untouched(s, draft, node)) : ANSWER_TYPE_SECTIONS;
    const next = changeNodeType(node, type, questDoc?.tree, answerStore);
    sections.forEach(s => s.commit(draft, next, questDoc, answerStore));
    document.dispatchEvent(new CustomEvent(AppEvents.BUILDER_RERENDER));
    document.dispatchEvent(new CustomEvent(AppEvents.CALC_RECALC_REQUESTED));
  }
}
