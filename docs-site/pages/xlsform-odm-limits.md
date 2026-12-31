# XLSForm & ODM: what is not supported

[XLSForm](xlsform.md) and [CDISC ODM](odm.md) were made for other tools, and they
cannot say everything a FHIR questionnaire says (nor the other way round). This page
lists what the converters **do not** carry over, so you can tell before you import or
export. The import report or the export compatibility report names what is lost
(additions that a vendor makes to an ODM file, outside the standard, are not listed).
What happens to each item:

- **Kept** — it is stored with the questionnaire and written back on export, but it does
  nothing in the builder.
- **Dropped** — it is not carried over at all.

A few terms are used throughout. A **FHIRPath** is the formula language FHIR uses for
conditions and calculations; **XPath** is the older formula language XLSForm and ODM
use. The converter translates XPath into FHIRPath where it can. A **value set** is a
list of allowed answers, kept on a terminology server or inside the questionnaire. An
**initial value** is the answer a question starts with, an **item control** is how a
question is shown (a slider, a drop-down), and a **hidden** question is not shown to
the person filling in the form. A **range check** (ODM) is a minimum or maximum on an
answer, and a **collection condition** (ODM) says when a question is *not* asked.

## XLSForm — importing a workbook

**Question types.** These rows have no counterpart; the question is **kept** (the row
is written back on export) but is not in the questionnaire: `geopoint`, `geotrace`,
`geoshape`, `osm`, `rank`, `select_one_from_file`, `select_multiple_from_file`,
`select_one_external`, `xml-external`, `csv-external`, `trigger`, and any type the
builder does not know. Metadata rows (`start`, `end`, `today`, `deviceid`,
`subscriberid`, `simserial`, `phonenumber`, `username`, `email`, `audit`,
`start-geopoint`) are not used and are **kept**.

**Sheets and columns.**
- Sheets other than `survey`, `choices` and `settings` are **dropped**.
- Only the first row of the `settings` sheet is used.
- Cells in a column without a header are **dropped**.
- A column the builder has no field for (for example `bind::…`) is **kept**.

**Formulas.** A condition (`relevant`), calculation, constraint, default, answer filter
(`choice_filter`) or `required` cell that uses something with no FHIRPath equivalent is
**kept** as text and does nothing: the question behaves as if the cell were empty (it
is shown, editable and not checked; a `calculate` question, a computed hidden value, stays hidden with no value).
Functions that cannot be converted include `pulldata`, `indexed-repeat`, `random`,
`uuid`, `once`, `join`, `digest`, `selected-at`, `substring-before`, `substring-after`, `translate`,
`boolean`, `boolean-from-string`, `avg`, `exp10`, `pi()`, the
trigonometric functions (`sin`, `cos`, `tan`, `asin`, `acos`, `atan`, `atan2`),
`area`, `distance`, `checklist` and `weighted-checklist`; paths such as `position(..)` and `instance('x')/root/item`
are not even read, and `current()` and `instance()` are read but cannot be converted.
`decimal-time`, `decimal-date-time`, `format-date` and `format-date-time` are converted where they
compare or move dates and times, or write a date as `%Y-%m-%d`; other uses of them are not.
Others outside the supported list may fall in the same group. A condition that reads one answer of a repeat from outside that repeat is
**kept** too, because it would be unclear which entry is meant, and a question with
several answers (`select_multiple`) cannot be used in arithmetic or comparisons.

**Number of entries (`repeat_count`).** A whole number from 1 to 100 and a calculation
from another answer (for example `${phone_count}`) are applied. A `repeat_count` of `0`,
above 100, a calculation that cannot be converted or that reads a question inside the
repeat itself, text that is not a number, or any `repeat_count` on a repeat whose
`required` cell is a condition, is **kept** and the repeat has no fixed size.

**Read-only.** A `read_only` condition on a note has no effect and is **kept** (FHIR does
not allow a read-only note). A condition that is not a true/false test is **kept** and the
question stays editable.

**Appearance, parameters, media, messages.**
- Of the appearances only `multiline` (on a `text` question) and `minimal` (on a
  `select_one` without `or_other`) do something; any other (`field-list`, `quick`, `likert`, …) is **kept**.
- Of `parameters`, only `start`, `end` and `step` of a `range` question are used; the
  rest is **kept**.
- A question with several of `image`, `audio` and `video` shows the first.
- A `required_message` on a plain `required: yes` has nowhere to go in FHIR (it has no
  message field), so it is **kept** and is not shown or translated. Messages are
  translated only for rules (a `constraint`, or a `required` that holds a condition).
- A language column with no language code (`label::Klingon`) is **kept**.

## XLSForm — exporting

With **Keep the original questionnaire in the file** ticked (see [XLSForm](xlsform.md)),
what is listed here still does not reach other software, but this builder gets it back
from the workbook wherever it was not edited (see [XLSForm](xlsform.md)).

The export compatibility report names most of these; you can still export.

- XLSForm has no type for a web address (`url`) or a link to a record (`reference`): other
  software asks for them as text. This builder gets the type back.
- An answer list that comes from a value set kept on a server (not inside the
  questionnaire) is written as a text question, because the list is not copied; an
  option with neither a code nor a text is **dropped**, and a choice question with no
  usable options becomes a text question.
- A yes/no question becomes a choice question with a `yes_no` list (XLSForm's standard
  yes/no answer list).
- A question inside another question is written right after it (XLSForm only nests
  inside groups).
- A repeating question that is hidden or calculated is written as a single one. Any other
  becomes a repeating group with that one question (see [XLSForm](xlsform.md)); a multiple
  choice is a `select_multiple`. A smallest and
  largest number of answers that differ are **kept** for this builder: ODK does not check them.
- **Not computed by ODK:** CQL that reads patient records (observations, conditions and the
  like) or a library kept outside the form, expressions that read other resources, a count over
  a repeating group inside another one or made by a question inside a repeating group, and FHIRPath with no XLSForm equivalent. The report
  names each one.
- ODK starts a question with its first initial value only; the others are **kept** for the import back.
- `upper()` and `lower()` are written as `translate()`, which changes one letter for one letter:
  `ß` stays as it is, and `lower()` writes the Greek `Σ` at the end of a word as `σ`.
- Putting two texts in order (`name > 'M'`) is not exported: XLSForm orders numbers, dates and
  times only.
- A pattern is written as `regex()`, which ODK compares with the **whole** answer, so one that may
  match a part of it gets `[\s\S]*` around it. The few patterns ODK has no form for are named in the
  report and **kept** for the import back.
- **Circles:** ODK does not open a form in which something depends on itself. Where a question is
  shown by a value that depends on it (a group shown by its own question), the condition is not
  written and ODK does not apply it; where values are computed from each other (two totals that
  count each other), their formulas are not written. The report names each one.
- **Dropped:** rules of warning severity (XLSForm has no warning), all but the first help text, the initial value of a group, the item code, prefix and
  definition, value sets on a server, links to profiles and extraction maps, any other
  extension with no XLSForm form, an edited answer filter, media stored inside the
  questionnaire. (The questionnaire's own details — publisher, description and the others —
  are kept, in the workbook's custom document properties.)
- The code system of an answer option and of a unit stands in a column of its own
  (`fhir_system`), which other software does not read.
- A read-only condition ODK cannot check is **kept** for this builder: in ODK the question can
  always be edited.
- A group cannot be hidden in XLSForm: that is **dropped**. A hidden choice or
  slider question (other than yes/no) is shown by ODK; the import back hides it again.
- **Several answers of a hidden or calculated question** are one answer in ODK; the import back
  repeats the question again.
- **The unit of a hidden or calculated quantity**: ODK holds only the number. A condition on the
  unit of a calculated quantity is not written, and the report says so.
- The rows an export adds for a unit or a repeating question belong to the question. A change of
  their label, hint or appearance is **kept** for the next export; the builder does not show it.
- A name XLSForm does not allow (for example `1.1`) is **changed** (`q_1.1`), and text longer
  than a spreadsheet cell allows is cut.

## ODM — importing a file

- Only the first `Study` is read, and one `MetaDataVersion` (a version of the study's
  definitions; you choose when there are several); the others are **dropped**. A file that is not ODM 1.3 gets a warning.
- Everything about participants' data is **dropped**: `ClinicalData`
  (the entered answers), `AdminData` (users and sites), `ReferenceData` and
  `Association` (data linked to other data), audit records and signatures. Reading the answers in `ClinicalData` is on the roadmap, not available.
- `Include` (a reference to another file) and `Presentation` are not read.
- Data types with no FHIR counterpart (partial dates, intervals, durations, binary
  data) become text questions. A code list kept in an external dictionary without a web
  address becomes a text question; with a web address it becomes a question that takes
  its answers from that value set.
- A range check that cannot be converted is **kept** but not checked. When an `OID` (the
  identifier of a form, group, question or list) is defined twice, the last definition
  wins.
- **Kept:** attributes the builder has no field for, `Alias` elements of questions that
  are not codes (an alternative name, such as an SDTM variable, a standard name used in
  clinical-trial submissions) and of code-list entries, and the
  study events; they are written back on export but do nothing in the builder.
- **Dropped:** the `Alias` of forms, groups,
  code lists and study events, the descriptions of code lists, the archive
  layout of forms; the `Role`,
  `KeySequence` and `ImputationMethodOID` of a question in a group (what the question
  is used for in the study); the Define-XML parts (`ValueListDef`, `WhereClauseDef`,
  `CommentDef`: extra metadata for submission files); and a collection condition on a
  form reference inside a study event (`FormRef`). A condition on a group in a form is
  applied.
- A calculation or collection condition is applied only when it is written in XPath or
  FHIRPath, names questions the file defines, and gives the right kind of result. Any
  other (for example Python or SAS) is **kept** as text and reported. A calculation or
  condition that no question uses is **dropped** (reported as information).
- A group or question that several groups share becomes a copy in each group.

## ODM — exporting

With **Keep the original questionnaire in the file** ticked (see [CDISC ODM](odm.md)),
what is listed here still does not reach other software, but this builder gets it back
from the file wherever it was not edited.

- **Dropped:** notes (ODM has no static text), a calculated number of entries, and
  a narrative written by hand. These are reported.
- **Dropped:** item controls, the prefix and definition of a question, the code of a group, the
  display name of a question's code and a code without a code system, the requirements, location and message formatting of a rule, the extra settings of answer options, a code system that is not a web address, items nested under a
  question other than its first help text, the help text of a group, a condition on a
  help text, constraints on a group, text formatting, the limits on
  the number of entries, the questionnaire's contained
  resources, and any other
  extension. (The title, description, status, URL, version and the other details of the
  form are kept: the latter as aliases of the protocol.)
- **Kept for this builder only:** a starting value (or a starting expression) a person can
  change, a read-only setting without a value, a read-only condition, and that a
  question with a calculation or a value is hidden (other software shows it). They are written as aliases other software does not read.
- Attachments are written as text.
- A question with several answers **inside a repeating group** is one answer for
  other software, because ODM groups do not nest: this builder gets the repetition back, and the
  report says so. (A choice whose options are listed in the form does not have this limit: it is a yes/no item per option.)
- A quantity without a list of units is a number for other software, and units that come from a
  value set are not written. The smallest and largest number of answers are written only for a choice whose options are listed in the form.
- Answer options that are plain texts or numbers come back as options with a code.
- A calculation of several options that XPath cannot say, and starting values from a value set, are kept for this builder only.
- A group inside a group is written as a group of its own, and the conditions of the
  outer group do not apply to it. That the outer group is hidden or read-only does.
- A show condition that compares an incomplete date or time (a
  year and month, a time without seconds), a choice without a code or a text holding both
  kinds of quotes, is not
  written. Conditions on one question are joined; one that cannot be said in the language
  chosen for the others (an imported condition in another language, for example) is not
  written.
- A formula XPath cannot say (which of two times is earlier, a pattern that looks ahead, whether a
  quantity equals 5 kg when it can be given in other units too)
  is written in **FHIRPath** only: this builder reads it back, another ODM system will
  most likely not run it. A show condition that reads a question of a repeating group from outside it is written but not applied after
  import, and the report says so.
- Calculations, conditions and rules made in the builder are written in **XPath**, with
  the **FHIRPath** beside it. ODM does not say which functions a system has to know, so
  another one may not run all of them.
- An imported calculation or range check is not written back once the type of its
  question was changed in the builder.

## Only in this builder (and in software that knows the extension)

A **read-only condition** (a field that is read-only only while another answer says so)
and a **calculated number of entries** use a standard FHIR extension called
`cqf-expression`, which lets a value depend on a formula. A questionnaire that carries
them works as described on these pages; other FHIR software that does not know the
extension keeps the field editable and sets no limit on the repeats.

Back to [XLSForm](xlsform.md) · [CDISC ODM](odm.md).
