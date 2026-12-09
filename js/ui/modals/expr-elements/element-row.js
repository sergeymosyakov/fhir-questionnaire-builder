// Base of the rows of a condition about one element of the response (inside repeat(item).where(…)), and the registry they add themselves to.
// A row is one friendly test (a field, "has an answer", a value of the answer): a subclass says which block it reads and writes and draws itself.
import { Registry } from '../../../registry.js';
import { createCustomSelect } from '../../custom-select.js';

const registry = new Registry({ name: 'element row', key: 'id' });

export class ElementRow {
  static id = '';        // registry key
  static label = '';     // what the author picks to start a row of this kind
  static fromBlock() { return null; }   // (block) → an instance, or null when the block is not this kind of test
  static create() { return null; }      // () → a fresh, incomplete instance

  toBlock() { return null; }            // → the block, or null while incomplete
  render() {}                           // (host, { notify }) the controls of this row

  // A compact select of the row's controls
  pick(items, value, testid, label, onChange) { return createCustomSelect({ items, value, className: 'sc-trigger--sm', testid, ariaLabel: label, onChange }).el; }
}

export const registerElementRow = (RowClass) => registry.register(RowClass);
export const elementRows = () => registry.all();
export const elementRowFromBlock = (block) => (block ? registry.first((RowClass) => RowClass.fromBlock(block)) : null);
