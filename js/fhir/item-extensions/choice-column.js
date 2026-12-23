// sdc-questionnaire-choiceColumn: the columns of a multi-column choice display (0..*).
import { ItemExtension, itemExtensions } from './item-extension.js';
import { FHIR } from '../urls/fhir.js';

class ChoiceColumn extends ItemExtension {
  repeats = true;
  urls = [FHIR.choiceColumn];
  canRead(node) { return node.type !== 'group'; }
  canWrite(node) { return !!node._choiceColumns?.length; }
  read(matches, node) {
    node._choiceColumns = matches.map((ext) => {
      const sub = ext.extension || [];
      const col = {};
      const path = sub.find((s) => s.url === 'path');
      if (path?.valueString) col.path = path.valueString;
      const label = sub.find((s) => s.url === 'label');
      if (label?.valueString) col.label = label.valueString;
      const width = sub.find((s) => s.url === 'width');
      if (width?.valueQuantity) col.width = width.valueQuantity;
      const forDisplay = sub.find((s) => s.url === 'forDisplay');
      if (forDisplay?.valueBoolean !== undefined) col.forDisplay = forDisplay.valueBoolean;
      return col;
    });
  }
  write(node) {
    return node._choiceColumns.map((col) => {
      const sub = [];
      if (col.path)  sub.push({ url: 'path',  valueString: col.path });
      if (col.label) sub.push({ url: 'label', valueString: col.label });
      if (col.width) sub.push({ url: 'width', valueQuantity: col.width });
      if (col.forDisplay !== undefined) sub.push({ url: 'forDisplay', valueBoolean: col.forDisplay });
      return { url: FHIR.choiceColumn, extension: sub };
    });
  }
}

itemExtensions.register(new ChoiceColumn());
