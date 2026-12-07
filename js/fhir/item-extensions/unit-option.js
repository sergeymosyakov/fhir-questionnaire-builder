// questionnaire-unitOption: the units a quantity offers (0..*).
import { ItemExtension, itemExtensions } from './item-extension.js';
import { FHIR } from '../urls/fhir.js';

const NUMERIC = new Set(['quantity', 'decimal', 'integer']);

class UnitOption extends ItemExtension {
  urls = [FHIR.unitOption];
  canRead(node) { return NUMERIC.has(node.itemType); }
  canWrite(node) { return node.itemType === 'quantity' && !!node._unitOptions?.length; }
  read(matches, node) {
    node._unitOptions = matches.filter((e) => e.valueCoding).map((e) => ({ system: e.valueCoding.system, code: e.valueCoding.code, display: e.valueCoding.display }));
  }
  write(node) {
    return node._unitOptions.map((u) => {
      const coding = {};
      if (u.system)  coding.system  = u.system;
      if (u.code)    coding.code    = u.code;
      if (u.display) coding.display = u.display;
      return { url: FHIR.unitOption, valueCoding: coding };
    });
  }
}

itemExtensions.register(new UnitOption());
