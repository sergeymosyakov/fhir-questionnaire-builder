// Writes sampledata/xlsform-health-intake.xlsx and its FHIR conversion. Run: node scripts/gen-xlsform-sample.mjs
import { writeFileSync } from 'node:fs';
import { writeWorkbook, rowsToObjects } from '../js/fhir/converters/xlsform/xlsx.js';
import { propertiesOf } from '../js/fhir/converters/xlsform/metadata.js';
import { toFHIR } from '../js/fhir/converters/xlsform/to-fhir.js';

const survey = [
  ['type', 'name', 'label', 'hint', 'required', 'relevant', 'calculation', 'constraint', 'constraint_message', 'default', 'appearance', 'parameters', 'repeat_count', 'read_only'],
  ['note', 'intro', 'Health intake — please answer every question you can.'],
  ['begin group', 'about', 'About you'],
  ['text', 'full_name', 'Full name', 'As on your ID', 'yes'],
  ['date', 'visit_date', 'Visit date', '', 'yes', '', '', '. <= today() + 30', 'The visit cannot be more than 30 days ahead', 'today()'],
  ['integer', 'age', 'Age in years', '', 'yes', '', '', '. >= 0 and . <= 120', 'Age must be between 0 and 120'],
  ['select_one sex', 'sex', 'Sex', '', '', '', '', '', '', '', 'minimal'],
  ['select_one region', 'region', 'Region where you live', '', '', '', '', '', '', '', 'minimal'],
  ['select_one city', 'city', 'Town (only the towns of your region)', '', '', '', '', '', '', '', 'minimal'],
  ['select_one yes_no', 'pregnant', 'Are you pregnant?', '', '', "${sex} = 'female' and ${age} >= 12"],
  ['text', 'guardian', 'Parent or guardian name', 'Needed for anyone under 18', '${age} < 18'],
  ['text', 'school', 'School', 'Hidden for adults (a read_only condition becomes a show condition)', '', '', '', '', '', '', '', '', '', '${age} >= 18'],
  ['text', 'helper', 'Name of the person helping you', '', '', "${age} < 18 or ${age} >= 75 and ${full_name} != ''"],
  ['calculate', 'summary', 'Summary', '', '', '', "concat(${full_name}, ' (', ${age}, ')')"],
  ['end group'],
  ['begin group', 'body', 'Measurements'],
  ['decimal', 'height_cm', 'Height (cm)', '', '', '', '', '. >= 30 and . <= 250', 'Height must be between 30 and 250 cm'],
  ['decimal', 'weight_kg', 'Weight (kg)', '', '', '', '', '. > 0 and . <= 400', 'Weight must be between 0 and 400 kg'],
  ['calculate', 'bmi', 'BMI', '', '', '', 'round(${weight_kg} div ((${height_cm} div 100) * (${height_cm} div 100)), 1)'],
  ['end group'],
  ['begin group', 'habits', 'Habits'],
  ['select_one yes_no', 'smoker', 'Do you smoke?'],
  ['integer', 'cigs', 'Cigarettes per day', '', '', "${smoker} = 'yes'", '', '. >= 1 and . <= 100', 'Enter a number from 1 to 100'],
  ['select_multiple symptoms', 'symptoms', 'Current symptoms', 'Tick all that apply'],
  ['text', 'symptom_notes', 'Describe your symptoms', '', '', "${symptoms} != ''", '', '', '', '', 'multiline'],
  ['range', 'pain', 'Pain level today', '0 = none, 10 = worst', '', '', '', '', '', '', '', 'start=0 end=10 step=1'],
  ['end group'],
  ['begin repeat', 'medicines', 'Medicines you take'],
  ['text', 'medicine', 'Medicine name', '', 'yes'],
  ['integer', 'dose_mg', 'Dose (mg)', '', '', '', '', '. > 0', 'The dose must be above zero'],
  ['text', 'dose_reason', 'Why this dose?', '', '', "${dose_mg} > 500 or ${dose_mg} < 5 and string-length(${medicine}) > 2"],
  ['end repeat'],
  ['begin repeat', 'contacts', 'Emergency contacts (two)', '', '', '', '', '', '', '', '', '', '2'],
  ['text', 'contact_name', 'Contact name'],
  ['end repeat'],
  ['integer', 'phone_count', 'How many phone numbers?', '', '', '', '', '', '', '2'],
  ['begin repeat', 'phones', 'Phone numbers', '', '', '', '', '', '', '', '', '', '${phone_count}'],
  ['text', 'phone', 'Phone number'],
  ['end repeat'],
  ['datetime', 'filled_at', 'Form opened at', '', '', '', '', '', '', 'now()'],
  ['select_one yes_no or_other', 'referral', 'How did you hear about us?'],
  ['image', 'photo', 'Photo of your prescription (optional)'],
  ['acknowledge', 'consent', 'I agree that my answers may be used for my care', '', 'yes'],
];
const choices = [
  ['list_name', 'name', 'label'],
  ['sex', 'female', 'Female'], ['sex', 'male', 'Male'], ['sex', 'other', 'Other'],
  ['yes_no', 'yes', 'Yes'], ['yes_no', 'no', 'No'],
  ['region', 'north', 'North'], ['region', 'south', 'South'],
  ['city', 'alpha', 'Alpha'], ['city', 'beta', 'Beta'], ['city', 'gamma', 'Gamma'],
  ['symptoms', 'cough', 'Cough'], ['symptoms', 'fever', 'Fever'], ['symptoms', 'fatigue', 'Fatigue'], ['symptoms', 'headache', 'Headache'],
];
const settings = [['form_title', 'form_id', 'version', 'default_language'], ['Health intake (XLSForm)', 'health_intake', '1', 'English (en)']];

// French: the labels (and the hint of the name) travel as translations
const FR = {
  intro: "Formulaire d'accueil santé — répondez à toutes les questions que vous pouvez.", about: 'À propos de vous', full_name: 'Nom complet', visit_date: 'Date de la visite',
  age: 'Âge en années', sex: 'Sexe', guardian: 'Nom du parent ou tuteur', school: 'École', body: 'Mesures', height_cm: 'Taille (cm)', weight_kg: 'Poids (kg)', habits: 'Habitudes',
  smoker: 'Fumez-vous ?', medicines: 'Médicaments que vous prenez', medicine: 'Nom du médicament', dose_mg: 'Dose (mg)', symptoms: 'Symptômes actuels', phone_count: 'Combien de numéros de téléphone ?', phones: 'Numéros de téléphone', phone: 'Numéro de téléphone',
};
const FR_HINT = { full_name: "Comme sur votre pièce d'identité", guardian: 'Nécessaire pour toute personne de moins de 18 ans' };
const FR_CHOICE = { female: 'Femme', male: 'Homme', other: 'Autre', yes: 'Oui', no: 'Non', cough: 'Toux', fever: 'Fièvre', fatigue: 'Fatigue', headache: 'Mal de tête' };
const width = survey[0].length;
survey[0].push('label::French (fr)', 'hint::French (fr)');
for (const row of survey.slice(1)) { while (row.length < width) row.push(''); row.push(FR[row[1]] ?? '', FR_HINT[row[1]] ?? ''); }
const FR_MESSAGE = { visit_date: 'La visite ne peut pas avoir lieu plus de 30 jours à l\'avance', age: "L'âge doit être compris entre 0 et 120" }; // the message of a rule, translated
survey[0].push('constraint_message::French (fr)');
for (const row of survey.slice(1)) row.push(FR_MESSAGE[row[1]] ?? '');
survey[0].push('image'); // the media file of a row: the note shows the app's own icon
for (const row of survey.slice(1)) row.push(row[1] === 'intro' ? 'favicon.svg' : '');
survey[0].push('choice_filter'); // the towns offered depend on the region chosen
for (const row of survey.slice(1)) row.push(row[1] === 'city' ? 'region = ${region}' : '');
choices[0].push('label::French (fr)', 'region');
const REGION_OF = { alpha: 'north', beta: 'north', gamma: 'south' }; // the region column the filter reads
for (const row of choices.slice(1)) row.push(FR_CHOICE[row[1]] ?? '', REGION_OF[row[1]] ?? '');

// form metadata travels as custom document properties of the workbook
const properties = propertiesOf({ status: 'active', publisher: 'FHIR Questionnaire Builder', description: 'A short health intake form that shows what an XLSForm carries into FHIR.' });
writeFileSync('sampledata/xlsform-health-intake.xlsx', writeWorkbook([{ name: 'survey', rows: survey }, { name: 'choices', rows: choices }, { name: 'settings', rows: settings }], properties));
const parsed = { survey: rowsToObjects(survey), choices: rowsToObjects(choices), settings: rowsToObjects(settings).rows[0], properties };
const issues = [];
const q = toFHIR(parsed, { issues });
writeFileSync('sampledata/xlsform-health-intake.fhir.json', JSON.stringify(q, null, 2) + '\n');
console.log(issues.length ? issues : 'no conversion notes');
