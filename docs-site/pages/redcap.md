# REDCap import/export

The builder can convert between a **REDCap Data Dictionary** (the CSV that defines
a REDCap instrument) and a FHIR `Questionnaire`, in **both directions**. This lets
you bring existing REDCap instruments into FHIR, or hand a FHIR questionnaire to a
REDCap user.

## Importing a REDCap Data Dictionary

Open **Questionnaires ▾ → 📂 From file…**, choose the format **REDCap CSV — Data
Dictionary (.csv)**, and pick your file. The converter maps REDCap concepts to
FHIR:

- **Field types** (text, notes, radio, dropdown, checkbox, yes/no, calc, …) →
  the matching questionnaire item types.
- **Choices** → answer options.
- **Branching logic** → `enableWhen` visibility conditions, including "is answered" / "is not answered"
  (`[field] <> ''` / `[field] = ''`) and a single ticked checkbox option (`[field(3)] = '1'`). A
  comparison follows the type of the field it reads: `[smoker] = '1'` on a yes/no field means "yes".
  Other logic (two fields compared, `AND` mixed with `OR`, functions such as `datediff` or `contains`)
  becomes a show-when expression in FHIRPath (`enableWhenExpression`). Logic that cannot be converted
  (smart variables, fields of another event, a field that is not in the file) is reported; the question is then always shown.
  When every field of a section (two or more) is shown under the same condition, or their `AND` conditions start with the same
  ones, that part is set on the section instead.
- **Calculated fields** → a calculation in FHIRPath (`calculatedExpression`), read-only as in REDCap. Radio and dropdown
  answers count as their codes, yes/no as 1 or 0, and `sum`, `mean`, `min` and `max` skip blank fields. The date functions
  (`datediff`, `year`, `month`, `day`), the text functions (`concat`, `left`, `mid`, `right`, `upper`, `lower`, `length`, `trim`,
  `replace_text`) and ticked checkbox options work too. A formula that cannot be translated (`stdev`, `median`, smart variables, fields of another
  event, …) is reported and kept, and the field stays open for typing. `datediff` of dates with a time works in a comparison only
  (which one is earlier).
- **`@CALCTEXT(…)` and `@CALCDATE(…, n, 'd')`** on a text or notes field → the same kind of calculation, for a text or a date.
  On other fields they are kept, but do nothing here, and the report says so.
- **Section headers** → groups inside the form. As in REDCap, a header sits on the
  first field of a section and covers the fields after it until the next header.
- **Date limits** (minimum / maximum of a date field) → date limits on the item.
- **Field note** → the help text of the question.
- **Action tags** (the `@…` words in Field Annotation) that the form can follow:

  | Tag | In the form |
  |---|---|
  | `@HIDDEN` | the question is not shown |
  | `@READONLY` | the answer cannot be edited |
  | `@DEFAULT="…"` | the answer the question starts with |
  | `@TODAY` | a date field starts with today's date |
  | `@CHARLIMIT=n` | a text field takes at most n characters |

  Other tags, variants such as `@HIDDEN-SURVEY`, and tags inside `@IF(…)` are kept and
  written back, but do nothing here. So are a `@DEFAULT` that pipes another field or a
  smart variable (`[…]`), one on a date-with-time field or longer than the length limit,
  and `@READONLY` on a required field that starts empty (it could never be filled in).

The file is checked as it loads, and any rows that can't be represented are
reported so you know what to review. A file that is not UTF-8 is read as Windows-1252
(what Excel often saves), also reported.

## Exporting to a REDCap Data Dictionary

Open **Save ▾ → Questionnaire as…**, choose the format **REDCap CSV — Data
Dictionary (.csv)**, and download. Before the file is produced, a **compatibility report** runs and
warns about anything in the FHIR questionnaire that REDCap cannot represent
exactly — so you can decide whether to adjust the form or accept the loss.

What you change in the builder is what gets exported: an imported condition, formula,
form or section name is written back as it was only while it is unchanged.

A condition or calculation made in the builder is written in REDCap's own language:

| In the builder | In REDCap |
|---|---|
| a show-when expression | branching logic |
| a calculated number | a calc field |
| roots, logarithms, rounding, the days between two dates | `sqrt`, `log`, `rounddown`, `roundup`, `datediff` |
| a calculated yes/no | a calc field that holds 1 or 0 |
| a calculated text | a text field with `@CALCTEXT(…)` |
| a date plus or minus days or weeks | a text field with `@CALCDATE(…, n, 'd')` |
| a score from option weights | `if([question] = 'code', weight, 0) + …` |
| a variable that is calculated | its formula, written out where it is used |
| a variable that is a fixed value, or that the program around the form gives | a field of the last form, "Variables", with that value as `@DEFAULT` and its description as the label; loaded back, it is the variable again |
| a condition of a group | the same condition on each field of the group, joined with the field's own |
| a hidden or read-only group | `@HIDDEN` or `@READONLY` on each of its fields |
| a choice with a free answer | the choices plus "Other", and a text field beside them that is asked for once "Other" is chosen |
| a quantity with several units | a number field, and a dropdown of the units beside it |
| a quantity with one unit | a number field with the unit in its field note |
| a validation rule, a minimum length, a limit of decimal places | a warning (a descriptive field) that is shown while the answer breaks it |
| a condition on a quantity | the same comparison of the number field and the unit field |

Where a question has no answer yet, a calculation in the builder has no result. REDCap versions differ here, so the
formula says it itself: `if([a] = '' or [b] = '', '', [a] + [b])`. A calc field gets the note `@FHIR-TYPE="integer"` or
`"boolean"` in its annotation: plain text to REDCap, it tells the builder which kind of question it was; a calculated text of several lines gets `"text"`. A variable's value that
`@DEFAULT` cannot hold (square brackets, both kinds of quotes, a line break) is kept in a note `@FHIR-VALUE`, and the report says that
the field starts empty in REDCap.

What REDCap has no words for (a date plus months, a pattern test, data of the patient record) is named in the report
with its formula, and the field is written without it. A pattern and a starting value that is calculated do nothing in REDCap
either. A Data Dictionary cannot say that a form repeats: turn that on in the project setup of REDCap (repeating
instruments). A calculation over all entries of a repeating group reads one entry there. These formulas follow REDCap's published function reference; try the instrument in REDCap before you use it.

A question id that is not a valid REDCap variable name (lower-case letters, digits and `_`, at
most 100) is rewritten to at most 26, also in branching logic, imported REDCap formulas and text that pipes it. REDCap separates choices with `|` and a code from
its label with `,`, so those characters are replaced, as are brackets in the codes of a checkbox. A section has no end in a Data Dictionary:
in REDCap a question after a sub-group becomes part of it. Groups deeper than a section are flattened there. The report names each case.

Text that a spreadsheet would run as a formula (starting `=`, `+`, `-` or `@`) is written with a leading `'`, which the
import takes off again.

A hidden or read-only question, its initial value, the length limit of a text field and
its help text are written as action tags and the field note, also for a questionnaire
that did not come from REDCap.

## Round-tripping

**From REDCap and back.** REDCap details that FHIR has no place for (alignment, matrix groups, the exact text of a formula)
are stored in private extensions of the questionnaire (under a `fhir-qb.app/redcap/` namespace) and written out again.

**From the builder, through REDCap, and back.** REDCap has no column for question ids, codes, scores, translations, groups in
groups or the details of the questionnaire. So the export dialog has a checkbox, **Keep the original questionnaire in the file**,
which is on by default. The whole questionnaire then travels in the Field Annotation of the first field, as a note
`@FHIR-ORIGINAL="…"`: a long line of letters and digits that REDCap shows as plain text and does nothing with. A very long one goes on in the
annotations of the next fields. The last field carries the short note `@FHIR-ORIGINAL`, which shows that there was an original if the first field is deleted.

- **Nothing was edited in REDCap**: loading the dictionary here gives back the questionnaire as it was.
- **Something was edited**: what you wrote in REDCap wins, and what you left alone comes from the original. An edited label is
  the new label, and the question keeps its id, codes and scores. A field you added stands where you put it; one you deleted is gone,
  and the report names the logic and formulas that still read it.
- **A field was renamed**: it is found by its place and label and keeps its settings. Renamed and given another label at once, it is a new question,
  and the report says so.
  When you change the type of a field, the settings of the old type go with it. The report names them, as it does
  translations of a text that you rewrote.
- **The sections of a form were changed**: its groups become the sections it has in REDCap now, and the questions keep their settings.
- **The note was cut or deleted**: the dictionary is read as any other, so what REDCap cannot hold is not there. A damaged or deleted note is reported.
- **Several dictionaries were joined in one file**: the original that has the most fields there is used, the other fields are read as REDCap has them, and the report says so.

The "Other", unit and warning fields become part of their question again. One that you turned into something else, or copied, is a
question of its own, and the report says so.

Whoever gets the file can read the whole questionnaire from that note, design notes included. To share a dictionary without it, clear the checkbox.
A form that came from REDCap and holds nothing REDCap cannot say gets no such note. If a very short form has too much
stored with it (a large value set, for example), there is no room for the note, and the report says so.

---

Next: [Cloud save & sharing](cloud-save.md).
