// weight() asks a terminology server about an answer whose option states no weight, which a form cannot wait for.
const SCORE = /\/StructureDefinition\/(itemWeight|ordinalValue)$/;
const scored = (o) => [...(o.extension ?? []), ...(o.valueCoding?.extension ?? [])].some((e) => SCORE.test(e.url ?? ''));

/**
 * The questionnaire with an empty CodeSystem for every system whose questions all weigh their own options: there an
 * option without a weight simply has none. Left as it is when a question takes its options from elsewhere.
 */
export function withOwnScores(questionnaire) {
  const systems = new Map(); // system → every question using it weighs its options
  let external = false;
  const walk = (items) => {
    for (const item of items ?? []) {
      if (item.answerValueSet) external = true;
      const options = item.answerOption ?? [];
      const own = options.some(scored);
      for (const o of options) if (o.valueCoding?.system) systems.set(o.valueCoding.system, own && systems.get(o.valueCoding.system) !== false);
      walk(item.item);
    }
  };
  walk(questionnaire?.item);
  const held = new Set((questionnaire?.contained ?? []).filter((r) => r.resourceType === 'CodeSystem').map((r) => r.url));
  const empty = external ? [] : [...systems].filter(([url, own]) => own && !held.has(url)).map(([url]) => ({ resourceType: 'CodeSystem', url, content: 'not-present', concept: [] }));
  return empty.length ? { ...questionnaire, contained: [...(questionnaire.contained ?? []), ...empty] } : questionnaire;
}
