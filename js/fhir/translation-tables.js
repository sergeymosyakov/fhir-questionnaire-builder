// The string tables a questionnaire keeps per language (the builder's UI, XHTML and Markdown texts), each in its own extension on the Questionnaire.
import { APP_URL } from './urls/app.js';

export const STRING_TABLES = [
  { field: 'ui',       url: APP_URL.uiTranslations },
  { field: 'xhtml',    url: APP_URL.xhtmlTranslations },
  { field: 'markdown', url: APP_URL.markdownTranslations },
];
