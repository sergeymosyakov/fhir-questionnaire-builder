// Today's date: today().
import { registerBlock } from './registry.js';

export const TODAY = 'today';

export const today = () => ({ kind: TODAY });

/** True for today() and for today() plus/minus durations: the only date arithmetic fhirpath.js can evaluate on it. */
export function isTodayBased(b) {
  if (!b) return false;
  if (b.kind === TODAY) return true;
  return b.kind === 'arith' && (b.op === '+' || b.op === '-') && isTodayBased(b.left) && b.right?.kind === 'duration';
}

/** Whether a block mixes today() with something it cannot be combined with (a plain number, a question, minus, rounding). */
export function mixesToday(op, left, right) {
  const l = isTodayBased(left), r = isTodayBased(right);
  if (!l && !r) return false;
  if (l && !r) return !((op === '+' || op === '-') && right?.kind === 'duration');
  return true; // today on the right, or on both sides
}

registerBlock({
  kind: TODAY,
  atomic: true,
  emit: () => 'today()',
  describe: () => "today's date",
  formula: () => 'today',
  parseTerm: (term, { kids, identText }) => {
    const call = kids(term)[0];
    if (call?.type !== 'FunctionInvocation') return null;
    const fn = kids(call)[0];
    return identText(kids(fn)[0]) === 'today' && !kids(fn).some((c) => c.type === 'ParamList') ? today() : null;
  },
});
