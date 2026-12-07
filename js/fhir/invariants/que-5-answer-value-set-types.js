// que-5: answerValueSet is only valid on choice, open-choice, decimal, integer, date, dateTime, time, string and quantity items.
import { ItemInvariant, itemInvariants } from './item-invariant.js';

const ALLOWED = new Set(['select', 'radio', 'checklist', 'open-choice', 'decimal', 'integer', 'number', 'text', 'date', 'dateTime', 'time', 'quantity']);

class AnswerValueSetTypes extends ItemInvariant {
  field = 'answerValueSet';
  severity = 'error';
  forbids(node) { return node.type === 'item' && !!node._answerValueSet && !ALLOWED.has(node.itemType); }
  message(node) { return `answerValueSet is not valid for item type "${node.itemType}" — R4 invariant que-5 only allows it on choice, open-choice, decimal, integer, date, dateTime, time, string, and quantity items. It will be omitted from the export.`; }
}

itemInvariants.register(new AnswerValueSetTypes());
