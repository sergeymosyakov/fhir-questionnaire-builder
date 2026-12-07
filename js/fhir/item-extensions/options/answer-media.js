// sdc-questionnaire-itemAnswerMedia (older files: sdc-questionnaire-answerMedia): a picture, audio or video for an option.
import { OptionExtension, optionExtensions } from './option-extension.js';
import { FHIR } from '../../urls/fhir.js';

class AnswerMedia extends OptionExtension {
  urls = [FHIR.answerMedia, FHIR.answerMediaLegacy];
  prop = '_answerMedias';
  take(ext) { return ext.valueAttachment || undefined; }
  has(value) { return !!value; }
  entry(value) { return { url: FHIR.answerMedia, valueAttachment: value }; }
}

optionExtensions.register(new AnswerMedia());
