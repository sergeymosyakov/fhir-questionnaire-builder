// @vitest-environment jsdom
// Totals over the entries of a repeat: entries that are equal all count, and a formula of an earlier release keeps its text until it is edited.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { parseExpression } from '../js/fhir/expr-builder/parse.js';
import { emit, emitEdited } from '../js/fhir/expr-builder/emit.js';
import { aggregate, pipeline, setLiteral } from '../js/fhir/expr-builder/model.js';
import { answerScores } from '../js/fhir/expr-builder/blocks/answer-scores.js';
import { elements } from '../js/fhir/expr-builder/blocks/elements.js';
import { ORDINAL_VALUE_URL } from '../js/fhir/expr-builder/blocks/index.js';
import { createValueEditor } from '../js/ui/modals/expr-value/value-editor.js';
import { createExprTreeEditor } from '../js/ui/modals/expr-tree/tree-editor.js';
import { loadFhirpath } from './helpers/fhirpath-node.js';

const fp = loadFhirpath();
const parse = (s) => parseExpression(s, fp);

const entry = (value) => ({ linkId: 'visit', item: [{ linkId: 'dose', answer: [value] }] });
const form = (...answers) => ({ resourceType: 'QuestionnaireResponse', status: 'completed', item: [{ linkId: 'group', item: answers.map(entry) }] });
const run = (expression, qr) => fp.evaluate(qr, expression, { resource: qr });
const doses = form({ valueInteger: 5 }, { valueInteger: 5 }, { valueInteger: 7 });
const scored = (n) => ({ valueCoding: { code: `c${n}`, extension: [{ url: ORDINAL_VALUE_URL, valueDecimal: n }] } });

describe('a formula over the entries of a repeat counts equal entries', () => {
  const dose = { linkId: 'dose', accessor: 'valueInteger' };

  it('counts and lists the answers of one question', () => {
    expect(run(emit(pipeline(dose, [], { fn: 'count' })), doses)).toEqual([3]);
    expect(run(emit(pipeline(dose, [], null)), doses)).toEqual([5, 5, 7]);
  });

  it('keeps the values in a set as often as they are answered', () => {
    const qr = form(scored(2), scored(2), scored(3));
    const kept = (fn) => run(emit(pipeline({ linkId: 'dose', accessor: 'valueCoding.code' }, [{ op: 'intersect', set: setLiteral(['c2', 'x']) }], fn)), qr);
    expect(kept({ fn: 'count' })).toEqual([2]);
    expect(kept({ fn: 'join', sep: ', ' })).toEqual(['c2, c2']);
  });

  it('adds the scores of the chosen answers', () => {
    const qr = form(scored(2), scored(2), scored(3));
    expect(run(emit(aggregate('sum', answerScores(['dose']))), qr)).toEqual([7]);
    expect(run(emit(aggregate('count', answerScores(['dose']))), qr)).toEqual([3]);
  });

  it('finds an element below an answer whether it asks for any, none or how many', () => {
    const qr = { resourceType: 'QuestionnaireResponse', item: [{ linkId: 'top', answer: [{ valueBoolean: true, item: [{ linkId: 'under', answer: [{ valueInteger: 4 }] }] }] }] };
    const results = ['exists', 'empty', 'count'].map((reduce) => run(emit(elements(conditionOf("linkId = 'under'"), reduce)), qr)[0]);
    expect(results).toEqual([true, false, 1]);
  });

  it('counts the elements that meet a condition, and nothing that is not an element', () => {
    const count = (condition) => run(emit(elements(conditionOf(condition), 'count')), doses);
    expect(count("linkId = 'dose'")).toEqual([3]);
    expect(count('answer.empty()')).toEqual([4]); // the group and its three entries
  });
});

// the condition as the elements block reads it, in the scope of one element
const conditionOf = (condition) => parse(`%resource.repeat(item).where(${condition}).exists()`).condition;

describe('a formula that only looks like one of these', () => {
  const EVERY = 'descendants().where(linkId.exists())';
  it.each([
    `%resource.${EVERY}.where(text = 'x').where(answer.exists()).count()`,
    "%resource.repeat(item).where(text = 'x').where(answer.exists()).count()",
    "%resource.descendants().where(linkId = 'a').count()",
    "%resource.descendants().where(text.exists()).where(linkId = 'a').count()",
    "%resource.descendants().where(linkId.empty()).where(linkId = 'a').count()",
    "%resource.descendants().where(linkId.exists(true)).where(linkId = 'a').count()",
    "%resource.descendants().where(linkId.lower().exists()).where(linkId = 'a').count()",
    "%resource.descendants().where(linkId.exists().not()).where(linkId = 'a').count()",
    "%resource.descendants().select(linkId.exists()).where(linkId = 'a').count()",
    `%context.${EVERY}.where(linkId = 'a').count()`,
    `%resource.${EVERY}.item.where(linkId = 'a').count()`,
    "%resource.repeat(answer).where(linkId = 'a').count()",
    "%resource.select(item).where(linkId = 'a').count()",
    "%resource.repeat(answer).where(linkId='a').answer.valueInteger.count()",
    "%resource.descendants().where(linkId='a').answer.valueString.where('a' in $this).count()",
    "%resource.descendants().where(linkId='a').answer.valueString.where($this in ('a' | 'b'.upper())).count()",
  ])('%s keeps its text and is no such block', (text) => {
    const block = parse(text);
    expect(['elements', 'pipeline']).not.toContain(block.kind);
    expect(emit(block).replace(/\s/g, '')).toBe(text.replace(/\s/g, ''));
  });
});

describe('a formula of an earlier release', () => {
  const old = "%resource.repeat(item).where(linkId='dose').answer.valueInteger.count()";

  it('is read and written with its own spelling', () => {
    for (const text of [old, `${old} > 2`, "%resource.repeat(item).where(linkId = 'dose').count() >= 2"]) {
      expect(parse(text).kind, text).not.toBe('raw');
      expect(emit(parse(text)).replace(/\s/g, ''), text).toBe(text.replace(/\s/g, ''));
    }
  });

  it('stays as it was while the editor makes the same formula, and is renewed when it differs', () => {
    const read = parse(old);
    const same = pipeline({ linkId: 'dose', accessor: 'valueInteger' }, [], { fn: 'count' });
    const other = pipeline({ linkId: 'dose', accessor: 'valueInteger' }, [], { fn: 'first' });
    expect(emitEdited(read, same)).toBe(old);
    expect(emitEdited(read, other)).toBe("%resource.descendants().where(linkId='dose').answer.valueInteger.first()");
    expect(emitEdited(null, same)).toBe(emit(same));
  });
});

describe('the editor', () => {
  let hadScroll;
  beforeAll(() => { hadScroll = 'scrollIntoView' in Element.prototype; if (!hadScroll) Element.prototype.scrollIntoView = () => {}; });
  afterAll(() => { if (!hadScroll) delete Element.prototype.scrollIntoView; });
  const items = [{ id: 'dose', label: 'dose', itemType: 'integer', segments: ['dose'], answerAt: [] }];
  const open = (initialExpr) => {
    const t = createExprTreeEditor({ initialExpr, items, fp, onChange: () => {} });
    document.body.appendChild(t.el);
    return t;
  };
  const type = (t, testid, value) => {
    const input = t.el.querySelector(`[data-testid="${testid}"]`);
    input.value = value;
    input.dispatchEvent(new Event('input', { bubbles: true }));
  };

  it('keeps a condition of an earlier release until any part of it is changed, and gives it back when the change is undone', () => {
    const t = open("%resource.repeat(item).where(linkId = 'dose').count() >= 2");
    expect(t.getExpr()).toBe("%resource.repeat(item).where(linkId = 'dose').count() >= 2");
    type(t, 'eb-elements-count', '3');
    expect(t.getExpr()).toBe("%resource.descendants().where(linkId.exists()).where(linkId = 'dose').count() >= 3");
    type(t, 'eb-elements-count', '2');
    expect(t.getExpr()).toBe("%resource.repeat(item).where(linkId = 'dose').count() >= 2");
  });

  it('renews every part of a condition when its limit changes', () => {
    const t = open("%resource.repeat(item).where(linkId='dose').answer.valueInteger.intersect(('5')).count() > 1");
    type(t, 'eb-repeat-value', '3');
    expect(t.getExpr()).toBe("%resource.descendants().where(linkId='dose').answer.valueInteger.where($this in ('5')).count() > 3");
  });

  it('renews every part of a calculation when one is changed', () => {
    const total = "%resource.repeat(item).where(linkId='dose').answer.valueInteger.count() + 1";
    const value = createValueEditor({ items, allItems: items, variables: [], fp, initialExpr: total, onChange: () => {}, onEditAsText: () => {} });
    expect(value.getExpr()).toBe(total);
    const input = [...value.el.querySelectorAll('input')].find((i) => i.value === '1');
    input.value = '2';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    expect(value.getExpr()).toBe("%resource.descendants().where(linkId='dose').answer.valueInteger.count() + 2");
  });
});
