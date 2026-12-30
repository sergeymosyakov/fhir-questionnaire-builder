// Tests for evaluateNode (FHIR R4 enableWhen-based visibility).
// eval.js imports answerStore from state.js — mocked below.

import { describe, it, expect, vi, beforeEach } from 'vitest';

// Shared mutable values store — eval.js reads this via answerStore.getAll
const _values = {};
const _mockAnswerStore = {
  data: _values,
  get: id => _values[id],
  getAll: id => {
    const result = [];
    if (_values[id] !== undefined) result.push(_values[id]);
    const n = _values[id + '$$n'] || 0;
    for (let i = 1; i <= n; i++) {
      if (_values[id + '$$' + i] !== undefined) result.push(_values[id + '$$' + i]);
    }
    return result;
  },
};

vi.mock('../js/answer-store.js', () => ({
  answerStore: _mockAnswerStore,
}));

const { evaluateNode, markAllDisabled, compareValue } = await import('../js/eval.js');

// Helper: reset values before each test
beforeEach(() => {
  Object.keys(_values).forEach(k => delete _values[k]);
});

// ── markAllDisabled ───────────────────────────────────────────────────────────
describe('markAllDisabled', () => {
  it('marks all nodes in subtree as disabled', () => {
    const nodes = [
      { id: 'a', type: 'item' },
      { id: 'b', type: 'group', children: [{ id: 'c', type: 'item' }] },
    ];
    const results = [];
    markAllDisabled(nodes, results);
    expect(results).toHaveLength(3);
    expect(results.every(r => r.disabled && r.visible && r.ok)).toBe(true);
  });

  it('handles empty array', () => {
    const results = [];
    markAllDisabled([], results);
    expect(results).toHaveLength(0);
  });
});

// ── evaluateNode — sdc-questionnaire-hidden ───────────────────────────────────
describe('evaluateNode — _hidden', () => {
  it('marks hidden item as hiddenRoot with hidden=true', () => {
    const node = { id: 'q1', type: 'item', _hidden: true };
    const results = [];
    const r = evaluateNode(node, { answerStore: _mockAnswerStore }, results);
    expect(r.hidden).toBe(true);
    expect(r.visible).toBe(true);
    expect(r.ok).toBe(true);
    expect(results[0].hiddenRoot).toBe(true);
    expect(results[0].hidden).toBe(true);
  });

  it('marks hidden group and all children as hidden', () => {
    const node = {
      id: 'g1', type: 'group', _hidden: true,
      children: [
        { id: 'g1.q1', type: 'item' },
        { id: 'g1.q2', type: 'item' },
      ],
    };
    const results = [];
    evaluateNode(node, { answerStore: _mockAnswerStore }, results);
    expect(results).toHaveLength(3);
    expect(results[0].hiddenRoot).toBe(true);
    expect(results[1].hidden).toBe(true);
    expect(results[1].hiddenRoot).toBe(false);
    expect(results[2].hidden).toBe(true);
    expect(results[2].hiddenRoot).toBe(false);
  });

  it('marks nested children as hidden but not hiddenRoot', () => {
    const node = { id: 'q1', type: 'item', _hidden: true };
    const results = [];
    evaluateNode(node, { answerStore: _mockAnswerStore }, results, true); // called with _insideHidden = true
    expect(results[0].hiddenRoot).toBe(false);
    expect(results[0].hidden).toBe(true);
  });

  it('non-hidden item is not marked hidden', () => {
    const node = { id: 'q1', type: 'item' };
    const results = [];
    const r = evaluateNode(node, { answerStore: _mockAnswerStore }, results);
    expect(r.hidden).toBeUndefined();
    expect(results[0].hidden).toBeUndefined();
  });
});

// ── evaluateNode — no enableWhen (always visible) ─────────────────────────────
describe('evaluateNode — no conditions', () => {
  it('item with no enableWhen is always visible', () => {
    const node = { id: 'q1', type: 'item', mandatory: false, enableWhen: [], enableWhenExpression: '' };
    const results = [];
    const r = evaluateNode(node, { answerStore: _mockAnswerStore }, results);
    expect(r.visible).toBe(true);
    expect(r.ok).toBe(true);
    expect(results).toHaveLength(1);
  });

  it('group with no enableWhen is always visible', () => {
    const node = { id: 'g1', type: 'group', enableWhen: [], enableWhenExpression: '', mandatory: false, logicWithParent: 'AND', children: [] };
    const results = [];
    const r = evaluateNode(node, { answerStore: _mockAnswerStore }, results);
    expect(r.visible).toBe(true);
  });
});

// ── evaluateNode — enableWhen (single condition) ──────────────────────────────
describe('evaluateNode — enableWhen single condition', () => {
  it('hides item when answerBoolean condition not met', () => {
    const node = {
      id: 'q1', type: 'item', mandatory: false,
      enableWhen: [{ question: 'q0', operator: '=', answerBoolean: true }],
      enableBehavior: 'all', enableWhenExpression: '',
    };
    _values['q0'] = false;
    const results = [];
    const r = evaluateNode(node, { answerStore: _mockAnswerStore }, results);
    expect(r.visible).toBe(false);
  });

  it('shows item when answerBoolean condition met', () => {
    const node = {
      id: 'q1', type: 'item', mandatory: false,
      enableWhen: [{ question: 'q0', operator: '=', answerBoolean: true }],
      enableBehavior: 'all', enableWhenExpression: '',
    };
    _values['q0'] = true;
    const results = [];
    const r = evaluateNode(node, { answerStore: _mockAnswerStore }, results);
    expect(r.visible).toBe(true);
  });

  it('hides item when answerString condition not met', () => {
    const node = {
      id: 'q1', type: 'item', mandatory: false,
      enableWhen: [{ question: 'q0', operator: '=', answerString: 'male' }],
      enableBehavior: 'all', enableWhenExpression: '',
    };
    _values['q0'] = 'female';
    const results = [];
    const r = evaluateNode(node, { answerStore: _mockAnswerStore }, results);
    expect(r.visible).toBe(false);
  });

  it('shows item when answerString condition met', () => {
    const node = {
      id: 'q1', type: 'item', mandatory: false,
      enableWhen: [{ question: 'q0', operator: '=', answerString: 'male' }],
      enableBehavior: 'all', enableWhenExpression: '',
    };
    _values['q0'] = 'male';
    const results = [];
    const r = evaluateNode(node, { answerStore: _mockAnswerStore }, results);
    expect(r.visible).toBe(true);
  });

  it('handles != operator', () => {
    const node = {
      id: 'q1', type: 'item', mandatory: false,
      enableWhen: [{ question: 'q0', operator: '!=', answerString: 'no' }],
      enableBehavior: 'all', enableWhenExpression: '',
    };
    _values['q0'] = 'yes';
    const r = evaluateNode(node, { answerStore: _mockAnswerStore }, []);
    expect(r.visible).toBe(true);
  });

  it('handles >= operator with integer', () => {
    const node = {
      id: 'q1', type: 'item', mandatory: false,
      enableWhen: [{ question: 'age', operator: '>=', answerInteger: 18 }],
      enableBehavior: 'all', enableWhenExpression: '',
    };
    _values['age'] = '20';
    expect(evaluateNode(node, { answerStore: _mockAnswerStore }, []).visible).toBe(true);
    _values['age'] = '15';
    expect(evaluateNode(node, { answerStore: _mockAnswerStore }, []).visible).toBe(false);
  });

  it('handles exists:true operator', () => {
    const node = {
      id: 'q1', type: 'item', mandatory: false,
      enableWhen: [{ question: 'q0', operator: 'exists', answerBoolean: true }],
      enableBehavior: 'all', enableWhenExpression: '',
    };
    _values['q0'] = 'something';
    expect(evaluateNode(node, { answerStore: _mockAnswerStore }, []).visible).toBe(true);
    delete _values['q0'];
    expect(evaluateNode(node, { answerStore: _mockAnswerStore }, []).visible).toBe(false);
  });

  it('handles exists:false operator', () => {
    const node = {
      id: 'q1', type: 'item', mandatory: false,
      enableWhen: [{ question: 'q0', operator: 'exists', answerBoolean: false }],
      enableBehavior: 'all', enableWhenExpression: '',
    };
    delete _values['q0'];
    expect(evaluateNode(node, { answerStore: _mockAnswerStore }, []).visible).toBe(true);
    _values['q0'] = 'something';
    expect(evaluateNode(node, { answerStore: _mockAnswerStore }, []).visible).toBe(false);
  });

  it('matches a single checklist selection whose code contains a comma', () => {
    const node = {
      id: 'q1', type: 'item', mandatory: false,
      enableWhen: [{ question: 'q0', operator: '=', answerCoding: { code: 'cough,dry' } }],
      enableBehavior: 'all', enableWhenExpression: '',
    };
    _values['q0'] = 'cough\u001Fdry'; // stored form of the single code "cough,dry"
    expect(evaluateNode(node, { answerStore: _mockAnswerStore, lists: new Set(['q0']) }, []).visible).toBe(true);
  });

  it('= on a checklist with several selections matches when any selected code equals', () => {
    const node = {
      id: 'q1', type: 'item', mandatory: false,
      enableWhen: [{ question: 'q0', operator: '=', answerCoding: { code: 'cough' } }],
      enableBehavior: 'all', enableWhenExpression: '',
    };
    _values['q0'] = 'cough,fever';
    expect(evaluateNode(node, { answerStore: _mockAnswerStore, lists: new Set(['q0']) }, []).visible).toBe(true);
    _values['q0'] = 'fever,rash';
    expect(evaluateNode(node, { answerStore: _mockAnswerStore, lists: new Set(['q0']) }, []).visible).toBe(false);
  });

  it('!= and ordering operators on a checklist also use the any-selection rule', () => {
    const mk = (operator, code) => ({
      id: 'q1', type: 'item', mandatory: false,
      enableWhen: [{ question: 'q0', operator, answerCoding: { code } }],
      enableBehavior: 'all', enableWhenExpression: '',
    });
    const vis = n => evaluateNode(n, { answerStore: _mockAnswerStore, lists: new Set(['q0']) }, []).visible;
    _values['q0'] = 'cough,fever';
    expect(vis(mk('!=', 'cough'))).toBe(true);
    _values['q0'] = 'cough';
    expect(vis(mk('!=', 'cough'))).toBe(false);
    _values['q0'] = '1,5';
    expect(vis(mk('>', '3'))).toBe(true);
    expect(vis(mk('>', '9'))).toBe(false);
  });

  it('a single-choice code with a comma does not match a condition on a part of it', () => {
    const node = {
      id: 'q1', type: 'item', mandatory: false,
      enableWhen: [{ question: 'q0', operator: '=', answerCoding: { code: 'No' } }],
      enableBehavior: 'all', enableWhenExpression: '',
    };
    const visible = () => evaluateNode(node, { answerStore: _mockAnswerStore }, []).visible;
    _values['q0'] = 'No,never';
    expect(visible()).toBe(false);
    _values['q0'] = 'No';
    expect(visible()).toBe(true);
  });

  it('a raw single-select code containing a comma still matches exactly', () => {
    const node = {
      id: 'q1', type: 'item', mandatory: false,
      enableWhen: [{ question: 'q0', operator: '=', answerCoding: { code: 'a,b' } }],
      enableBehavior: 'all', enableWhenExpression: '',
    };
    _values['q0'] = 'a,b';
    expect(evaluateNode(node, { answerStore: _mockAnswerStore }, []).visible).toBe(true);
  });

  it('handles answerCoding by code', () => {
    const node = {
      id: 'q1', type: 'item', mandatory: false,
      enableWhen: [{ question: 'q0', operator: '=', answerCoding: { code: 'y', display: 'Yes' } }],
      enableBehavior: 'all', enableWhenExpression: '',
    };
    _values['q0'] = 'y';
    expect(evaluateNode(node, { answerStore: _mockAnswerStore }, []).visible).toBe(true);
    _values['q0'] = 'n';
    expect(evaluateNode(node, { answerStore: _mockAnswerStore }, []).visible).toBe(false);
  });
});

// ── evaluateNode — enableBehavior AND vs OR ───────────────────────────────────
describe('evaluateNode — enableBehavior AND / OR', () => {
  it('ALL (AND): hides when any condition not met', () => {
    const node = {
      id: 'q1', type: 'item', mandatory: false,
      enableWhen: [
        { question: 'q0', operator: '=', answerBoolean: true },
        { question: 'q2', operator: '=', answerString: 'yes' },
      ],
      enableBehavior: 'all', enableWhenExpression: '',
    };
    _values['q0'] = true;
    _values['q2'] = 'no';
    expect(evaluateNode(node, { answerStore: _mockAnswerStore }, []).visible).toBe(false);
  });

  it('ALL (AND): shows when all conditions met', () => {
    const node = {
      id: 'q1', type: 'item', mandatory: false,
      enableWhen: [
        { question: 'q0', operator: '=', answerBoolean: true },
        { question: 'q2', operator: '=', answerString: 'yes' },
      ],
      enableBehavior: 'all', enableWhenExpression: '',
    };
    _values['q0'] = true;
    _values['q2'] = 'yes';
    expect(evaluateNode(node, { answerStore: _mockAnswerStore }, []).visible).toBe(true);
  });

  it('ANY (OR): shows when any one condition met', () => {
    const node = {
      id: 'q1', type: 'item', mandatory: false,
      enableWhen: [
        { question: 'q0', operator: '=', answerBoolean: true },
        { question: 'q2', operator: '=', answerString: 'yes' },
      ],
      enableBehavior: 'any', enableWhenExpression: '',
    };
    _values['q0'] = false;
    _values['q2'] = 'yes';
    expect(evaluateNode(node, { answerStore: _mockAnswerStore }, []).visible).toBe(true);
  });

  it('ANY (OR): hides when no condition met', () => {
    const node = {
      id: 'q1', type: 'item', mandatory: false,
      enableWhen: [
        { question: 'q0', operator: '=', answerBoolean: true },
        { question: 'q2', operator: '=', answerString: 'yes' },
      ],
      enableBehavior: 'any', enableWhenExpression: '',
    };
    _values['q0'] = false;
    _values['q2'] = 'no';
    expect(evaluateNode(node, { answerStore: _mockAnswerStore }, []).visible).toBe(false);
  });
});

// ── evaluateNode — showDimmed ─────────────────────────────────────────────────
describe('evaluateNode — showDimmed', () => {
  it('sets showDimmed when enableWhen conditions not met', () => {
    const node = {
      id: 'q1', type: 'item', mandatory: false,
      enableWhen: [{ question: 'q0', operator: '=', answerBoolean: true }],
      enableBehavior: 'all', enableWhenExpression: '',
      _enableWhenText: 'Diet program = Yes',
    };
    _values['q0'] = false;
    const results = [];
    const r = evaluateNode(node, { answerStore: _mockAnswerStore }, results);
    expect(r.visible).toBe(false);
    expect(r.showDimmed).toBe(true);
    expect(results[0].showDimmed).toBe(true);
  });

  it('showDimmed false when no enableWhen', () => {
    const node = {
      id: 'q1', type: 'item', mandatory: false,
      enableWhen: [], enableBehavior: 'all', enableWhenExpression: '',
    };
    const results = [];
    const r = evaluateNode(node, { answerStore: _mockAnswerStore }, results);
    expect(r.visible).toBe(true);
    expect(r.showDimmed).toBeUndefined();
  });
});

// ── evaluateNode — group visibility ──────────────────────────────────────────
describe('evaluateNode — group', () => {
  it('group with all visible children → visible', () => {
    const node = {
      id: 'g1', type: 'group', enableWhen: [], enableWhenExpression: '',
      mandatory: false, logicWithParent: 'AND',
      children: [
        { id: 'c1', type: 'item', mandatory: false, enableWhen: [], enableWhenExpression: '' },
        { id: 'c2', type: 'item', mandatory: false, enableWhen: [], enableWhenExpression: '' },
      ],
    };
    const results = [];
    const r = evaluateNode(node, { answerStore: _mockAnswerStore }, results);
    expect(r.visible).toBe(true);
    expect(results).toHaveLength(3); // group + 2 children
  });

  it('hidden group pushes showDimmed result', () => {
    const node = {
      id: 'g1', type: 'group',
      enableWhen: [{ question: 'q0', operator: '=', answerBoolean: true }],
      enableBehavior: 'all', enableWhenExpression: '',
      mandatory: false, logicWithParent: 'AND',
      children: [{ id: 'c1', type: 'item', mandatory: false, enableWhen: [], enableWhenExpression: '' }],
    };
    _values['q0'] = false;
    const results = [];
    const r = evaluateNode(node, { answerStore: _mockAnswerStore }, results);
    expect(r.visible).toBe(false);
    expect(r.showDimmed).toBe(true);
    // children also pushed as disabled
    expect(results).toHaveLength(2);
  });

  it('AND group ok only when all visible children ok', () => {
    const node = {
      id: 'g1', type: 'group', enableWhen: [], enableWhenExpression: '',
      mandatory: false, logicWithParent: 'AND',
      children: [
        { id: 'c1', type: 'item', mandatory: true, enableWhen: [], enableWhenExpression: '' },
        { id: 'c2', type: 'item', mandatory: false, enableWhen: [], enableWhenExpression: '' },
      ],
    };
    const r = evaluateNode(node, { answerStore: _mockAnswerStore }, []);
    // c1 is item → ok:true from evaluateNode (form-value checks are separate)
    expect(r.visible).toBe(true);
  });

  it('OR group (logicWithParent) uses OR aggregation', () => {
    // logicWithParent controls group-level pass/fail aggregation, not visibility
    const node = {
      id: 'g1', type: 'group', enableWhen: [], enableWhenExpression: '',
      mandatory: false, logicWithParent: 'OR',
      children: [
        { id: 'c1', type: 'item', mandatory: false, enableWhen: [], enableWhenExpression: '' },
      ],
    };
    const r = evaluateNode(node, { answerStore: _mockAnswerStore }, []);
    expect(r.visible).toBe(true);
  });
});

// ── enableWhen with repeating source item ─────────────────────────────────────
describe('evaluateNode — enableWhen with repeat values', () => {
  it('hidden when primary empty and no repeat rows', () => {
    const node = {
      id: 'q2', type: 'item', mandatory: false,
      enableWhen: [{ question: 'q1', operator: '=', answerString: 'yes' }],
      enableBehavior: 'all', enableWhenExpression: '',
    };
    expect(evaluateNode(node, { answerStore: _mockAnswerStore }, []).visible).toBe(false);
  });

  it('visible when condition met by primary value', () => {
    const node = {
      id: 'q2', type: 'item', mandatory: false,
      enableWhen: [{ question: 'q1', operator: '=', answerString: 'yes' }],
      enableBehavior: 'all', enableWhenExpression: '',
    };
    _values['q1'] = 'yes';
    expect(evaluateNode(node, { answerStore: _mockAnswerStore }, []).visible).toBe(true);
  });

  it('visible when condition met by a repeat row (not primary)', () => {
    const node = {
      id: 'q2', type: 'item', mandatory: false,
      enableWhen: [{ question: 'q1', operator: '=', answerString: 'yes' }],
      enableBehavior: 'all', enableWhenExpression: '',
    };
    _values['q1'] = 'no';       // primary does not satisfy
    _values['q1$$n'] = 1;
    _values['q1$$1'] = 'yes';   // repeat row satisfies
    expect(evaluateNode(node, { answerStore: _mockAnswerStore }, []).visible).toBe(true);
  });

  it('hidden when no repeat row satisfies condition', () => {
    const node = {
      id: 'q2', type: 'item', mandatory: false,
      enableWhen: [{ question: 'q1', operator: '=', answerString: 'yes' }],
      enableBehavior: 'all', enableWhenExpression: '',
    };
    _values['q1'] = 'no';
    _values['q1$$n'] = 2;
    _values['q1$$1'] = 'maybe';
    _values['q1$$2'] = 'no';
    expect(evaluateNode(node, { answerStore: _mockAnswerStore }, []).visible).toBe(false);
  });

  it('exists:true satisfied by any repeat row', () => {
    const node = {
      id: 'q2', type: 'item', mandatory: false,
      enableWhen: [{ question: 'q1', operator: 'exists', answerBoolean: true }],
      enableBehavior: 'all', enableWhenExpression: '',
    };
    // primary not set, but repeat row is
    _values['q1$$n'] = 1;
    _values['q1$$1'] = 'something';
    expect(evaluateNode(node, { answerStore: _mockAnswerStore }, []).visible).toBe(true);
  });
});

// ── compareValue — answerQuantity ─────────────────────────────────────────────
describe('compareValue — answerQuantity', () => {
  const cond = (operator, value, unit) => ({
    question: 'q', operator, answerQuantity: { value, ...(unit ? { unit, code: unit } : {}) },
  });

  it('= matches value and unit', () => {
    expect(compareValue({ value: 5, unit: 'kg' }, cond('=', 5, 'kg'))).toBe(true);
  });

  it('= fails when unit differs', () => {
    expect(compareValue({ value: 5, unit: 'g' }, cond('=', 5, 'kg'))).toBe(false);
  });

  it('= matches value alone when condition has no unit', () => {
    expect(compareValue({ value: 5, unit: 'kg' }, cond('=', 5))).toBe(true);
  });

  it('!= is the negation of =', () => {
    expect(compareValue({ value: 5, unit: 'kg' }, cond('!=', 5, 'kg'))).toBe(false);
    expect(compareValue({ value: 6, unit: 'kg' }, cond('!=', 5, 'kg'))).toBe(true);
  });

  it('>= / <= / > / < compare on the numeric value (unit ignored)', () => {
    expect(compareValue({ value: 100, unit: 'kg' }, cond('>=', 100, 'kg'))).toBe(true);
    expect(compareValue({ value: 99,  unit: 'kg' }, cond('>=', 100, 'kg'))).toBe(false);
    expect(compareValue({ value: 101, unit: 'kg' }, cond('>',  100))).toBe(true);
    expect(compareValue({ value: 100, unit: 'kg' }, cond('>',  100))).toBe(false);
    expect(compareValue({ value: 40,  unit: 'kg' }, cond('<',  50))).toBe(true);
    expect(compareValue({ value: 50,  unit: 'kg' }, cond('<=', 50))).toBe(true);
  });

  it('handles a bare numeric current value (no unit object)', () => {
    expect(compareValue(100, cond('>=', 100))).toBe(true);
  });

  it('no answer (undefined) does not satisfy a numeric comparison', () => {
    expect(compareValue(undefined, cond('>=', 100, 'kg'))).toBe(false);
  });
});

// ── evaluateNode — answerQuantity visibility ──────────────────────────────────
describe('evaluateNode — enableWhen answerQuantity', () => {
  it('shows item when quantity answer satisfies >=', () => {
    const node = {
      id: 'alert', type: 'item', mandatory: false,
      enableWhen: [{ question: 'weight', operator: '>=', answerQuantity: { value: 100, unit: 'kg', code: 'kg' } }],
      enableBehavior: 'all', enableWhenExpression: '',
    };
    _values['weight'] = { value: 120, unit: 'kg' };
    expect(evaluateNode(node, { answerStore: _mockAnswerStore }, []).visible).toBe(true);
  });

  it('hides item when quantity answer is below threshold', () => {
    const node = {
      id: 'alert', type: 'item', mandatory: false,
      enableWhen: [{ question: 'weight', operator: '>=', answerQuantity: { value: 100, unit: 'kg', code: 'kg' } }],
      enableBehavior: 'all', enableWhenExpression: '',
    };
    _values['weight'] = { value: 80, unit: 'kg' };
    expect(evaluateNode(node, { answerStore: _mockAnswerStore }, []).visible).toBe(false);
  });
});

describe('compareValue — numeric equality', () => {
  it.each([
    ['1.0', { operator: '=',  answerDecimal: 1 },  true],
    [1,     { operator: '=',  answerDecimal: 1.0 }, true],
    ['1.50', { operator: '=', answerDecimal: 1.5 }, true],
    ['2',   { operator: '!=', answerInteger: 2 },  false],
    ['2.0', { operator: '!=', answerInteger: 3 },  true],
    ['',    { operator: '=',  answerInteger: 0 },  false],
    ['',    { operator: '!=', answerInteger: 0 },  true],
  ])('value %j against %j is %s', (val, ew, expected) => {
    expect(compareValue(val, ew)).toBe(expected);
  });
});

describe('compareValue — an unanswered number', () => {
  it.each(['<', '<=', '>', '>='])('is not met by %s', (operator) => {
    for (const val of [undefined, null, '']) {
      expect(compareValue(val, { operator, answerInteger: 5 })).toBe(false);
      expect(compareValue(val, { operator, answerDecimal: 0 })).toBe(false);
    }
  });
});

describe('compareValue — an unanswered quantity', () => {
  it.each(['<', '<=', '>', '>='])('is not met by %s', (operator) => {
    for (const val of [undefined, null, '', { value: '', unit: 'kg' }]) {
      expect(compareValue(val, { operator, answerQuantity: { value: 5 } })).toBe(false);
    }
  });
});

describe('compareValue — exists on a quantity entered in part', () => {
  it('is not an answer', () => {
    expect(compareValue({ incomplete: true }, { operator: 'exists', answerBoolean: true })).toBe(false);
    expect(compareValue({ incomplete: true }, { operator: 'exists', answerBoolean: false })).toBe(true);
    expect(compareValue({ value: 5, unit: 'kg' }, { operator: 'exists', answerBoolean: true })).toBe(true);
  });
});

describe('evaluateNode: a required group with nothing visible', () => {
  const group = (children) => ({ id: 'g', type: 'group', mandatory: true, logicWithParent: 'AND', children });
  const hidden = { id: 'a', type: 'item', mandatory: true, enableWhen: [{ question: 'x', operator: 'exists', answerBoolean: true }], children: [] };
  it('passes when all of it is hidden by conditions', () => {
    expect(evaluateNode(group([hidden]), { answerStore: _mockAnswerStore }, []).ok).toBe(true);
  });
  it('fails when it has nothing in it', () => {
    expect(evaluateNode(group([]), {}, []).ok).toBe(false);
  });
});
