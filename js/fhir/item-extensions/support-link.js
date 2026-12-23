// questionnaire-supportLink: links to help or reference pages (0..*).
import { ItemExtension, itemExtensions } from './item-extension.js';
import { FHIR } from '../urls/fhir.js';

class SupportLink extends ItemExtension {
  repeats = true;
  urls = [FHIR.supportLink];
  canWrite(node) { return !!node._supportLinks?.length; }
  read(matches, node) {
    const links = matches.filter((e) => e.valueUri).map((e) => e.valueUri);
    if (links.length) node._supportLinks = links;
  }
  write(node) { return node._supportLinks.filter(Boolean).map((uri) => ({ url: FHIR.supportLink, valueUri: uri })); }
}

itemExtensions.register(new SupportLink());
