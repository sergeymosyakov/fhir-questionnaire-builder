// What a CDISC ODM export cannot hold, reported while the export format is selected.
import { Validator } from './base.js';
import { toOdm } from '../converters/odm/from-fhir.js';

export class OdmCompatValidator extends Validator {
  constructor() {
    super();
    this.enabled = false;
  }

  get id()   { return 'odm-compat'; }
  get name() { return 'ODM Compatibility'; }
  get type() { return 'local'; }

  // eslint-disable-next-line no-unused-vars
  async _run(questJson, tree, values) {
    if (!questJson) return [];
    const issues = [];
    toOdm(questJson, { issues });
    return issues;
  }
}
