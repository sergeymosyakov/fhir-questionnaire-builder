// sdc-questionnaire-answerOptionsToggleExpression: answer options that are shown only while an expression is true.
import { ItemExtension, itemExtensions } from './item-extension.js';
import { FHIR } from '../urls/fhir.js';

class AnswerOptionsToggleExpression extends ItemExtension {
  repeats = true;
  urls = [FHIR.answerOptionsToggleExpression];

  // one entry per extension: { options: [answer values], expression: { language, expression } }
  read(matches, node) {
    const toggles = matches.flatMap((ext) => {
      const sub = ext.extension || [];
      const expression = sub.find((e) => e.url === 'expression')?.valueExpression;
      const options = sub.filter((e) => e.url === 'option').map(({ url: _url, ...value }) => value);
      return expression?.expression && options.length ? [{ options, expression }] : [];
    });
    if (toggles.length) node._optionToggles = toggles;
  }

  write(node) {
    return (node._optionToggles || []).map(({ options, expression }) => ({
      url: FHIR.answerOptionsToggleExpression,
      extension: [...options.map((value) => ({ url: 'option', ...value })), { url: 'expression', valueExpression: expression }],
    }));
  }
}

itemExtensions.register(new AnswerOptionsToggleExpression());
