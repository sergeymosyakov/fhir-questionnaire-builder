// The QuestionnaireResponse of the current answers, without the questions conditions have switched off.
import { buildQR } from './qr-builder.js';
import { hasConditions, settleEnablement, pruneDisabled } from '../eval.js';
import { buildVarEnv, withWhole, entryQR } from './calc.js';
import { getFhirpath } from '../core/fhirpath.js';

export function buildResponse(base, questDoc, answerStore) {
  const values = answerStore.toValueMap();
  const resolve = answerStore.codingResolver(questDoc.tree);
  const response = buildQR(base, values, resolve);
  if (!hasConditions(questDoc.tree)) return response;
  const fp = getFhirpath();
  const enabled = settleEnablement(questDoc.tree, answerStore, {
    fp,
    response: (path) => entryQR(base, values, resolve, path),
    variables: (qr) => withWhole(buildVarEnv(questDoc.variables, qr, fp, base), qr),
  });
  return pruneDisabled(response, enabled);
}
