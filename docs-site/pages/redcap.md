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

Where a question has no answer yet, a calculation in the builder has no result. REDCap versions differ here, so the
formula says it itself: `if([a] = '' or [b] = '', '', [a] + [b])`. A calc field gets the note `@FHIR-TYPE="integer"` or
`"boolean"` in its annotation: plain text to REDCap, it tells the builder which kind of question it was; a calculated text of several lines gets `"text"`. A variable's value that
`@DEFAULT` cannot hold (square brackets, both kinds of quotes, a line break) is kept in a note `@FHIR-VALUE`, and the report says that
the field starts empty in REDCap.

What REDCap has no words for (a date plus months, a pattern test, data of the patient record) is named in the report
with its formula, and the field is written without it. The report also names
the settings the Data Dictionary export does not write, such as minimum length and
pattern rules. These formulas follow REDCap's published function reference; try the instrument in REDCap before you use it.

A question id that is not a valid REDCap variable name (lower-case letters, digits and `_`, at
most 100) is rewritten to at most 26, also in branching logic, imported REDCap formulas and text that pipes it. REDCap separates choices with `|` and a code from
its label with `,`, so those characters are replaced, as are brackets in the codes of a checkbox. A section has no end in a Data Dictionary:
a question after a sub-group becomes part of it. The report names each case.

Text that a spreadsheet would run as a formula (starting `=`, `+`, `-` or `@`) is written with a leading `'`, which the
import takes off again.

A hidden or read-only question, its initial value, the length limit of a text field and
its help text are written as action tags and the field note, also for a questionnaire
that did not come from REDCap.

## Round-tripping

To make REDCap ↔ FHIR conversions reversible, the converter stores REDCap-specific
details that have no FHIR equivalent in private extensions (under a
`fhir-qb.app/redcap/` namespace). Because of differences between the two formats,
treat a round-trip as **high-fidelity but not always byte-identical** — the
compatibility report tells you where the two models diverge.

---

Next: [Cloud save & sharing](cloud-save.md).
