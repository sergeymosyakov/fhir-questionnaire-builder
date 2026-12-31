# XLSForm import/export

The builder can convert between an **XLSForm** workbook — the Excel format used by
ODK and KoboToolbox to define a survey — and a FHIR `Questionnaire`, in **both
directions**. This lets you bring an existing survey into FHIR, or hand a FHIR
questionnaire to a team that collects data with ODK or Kobo.

An XLSForm is an `.xlsx` file with three sheets: **survey** (the questions),
**choices** (the answer lists) and **settings** (title, version). The file is read
in your browser; nothing is uploaded.

## Importing an XLSForm

Open **Questionnaires ▾ → From file…**, choose the format **XLSForm — ODK /
KoboToolbox (.xlsx)**, and pick your file. The converter maps XLSForm concepts to
FHIR:

- **Question types** — text, integer, decimal, date, time, date and time, notes,
  `acknowledge` (a single "I agree" box), image/audio/video/file uploads, and
  `range` (a slider with its start, end and step) → the matching questionnaire item
  types. A `text` question with the `multiline` appearance becomes a multi-line text
  box.
- **Choices** — `select_one` and `select_multiple` take their answers from the
  choices sheet; `select_multiple` allows several answers; adding `or_other` lets
  the person type their own answer. The `minimal` appearance gives a drop-down.
- **Groups and repeats** — `begin group … end group` become groups, and
  `begin repeat … end repeat` become groups that can be repeated.
- **Required, read-only, hint** — a required question stays required; a hint on a
  question or a group becomes its help text. A `required` cell that holds a condition
  (such as `${age} >= 18`) is not a yes/no: FHIR has no "required when" field, so the
  question is not marked required. Instead a rule is added that fails while the condition
  holds and the question is empty; exporting turns it back into the `required` cell. A
  condition that cannot be written as FHIRPath is kept as text and reported, and the
  question stays optional.
  A `read_only` cell that holds a condition (such as `${age} < 18`) means "the question
  is visible but locked while this is true". FHIR's read-only flag is only yes or no, but
  the SDC guide lets a condition (a `cqf-expression` extension) sit on it, so the
  question stays one question: it is read-only, showing its value, while the condition
  holds (also: not locked while the answers it reads are still empty), and editable
  otherwise. Exporting turns it back into the `read_only` cell. This is reported on
  import. Software that does not know the extension keeps the question editable. A
  condition that cannot be written as FHIRPath is kept as text, reported, and the
  question stays editable. On a group, `read_only` (a plain `yes` or a condition) locks
  everything inside it.
- **Default values** — a default answer is kept. A default that is a calculation, such
  as `today()`, `now()` or `${weight} + 1`, is worked out once, when the form opens,
  from the answers present at that moment (so `${weight} + 1` stays empty while
  `weight` is empty). A default that cannot be converted is kept as text and
  reported; it is not put into the field.
- **Fixed number of repeats (`repeat_count`)** — `repeat_count` with a plain number
  from 1 to 100 (for example `2`) sets the repeat to exactly that many entries. The group is also
  marked required, because FHIR allows a minimum number of entries only on a required
  item; exporting writes the number back to `repeat_count` and does not add a `required`
  column. A `repeat_count` that is **calculated from another answer** (for example
  `${phone_count}`) sets the number of entries from that answer: the SDC guide lets a
  FHIRPath (a `cqf-expression`) sit on the minimum and maximum number of entries, so the
  form starts with that many entries, no more can be added, and it follows the answer
  when it changes (at most 100; an answer that is empty or not a whole number leaves the
  repeat without a limit; entries already there stay when the answer drops, and can be removed by hand). Exporting writes the calculation back to `repeat_count`. A
  `repeat_count` that is `0`, is above 100, reads a question inside the repeat itself, is
  not a number, or sits on a repeat whose `required` cell is a condition is not applied:
  the text is kept and reported, and the repeat has no fixed size. Software that does not
  know the extension ignores the calculated size.
- **Conditions (`relevant`)** — simple conditions become "show when" rules:
  comparisons such as `${age} >= 18`, `selected(${symptoms}, 'cough')`, "is answered"
  (`${name} != ''`), and several of these joined by only `and` or only `or`. Other
  true/false conditions — those that mix `and` with `or`, compare two answers or use
  text functions such as `string-length` — become a condition written as an expression
  (an "enable when" expression). Inside a repeat the expression reads the entry it is
  in, so a condition may use answers of its own repeat (or of a repeat around it); it is
  not converted when it reads a single answer of a repeat it is not in (a count or sum
  over all entries of another repeat is). A condition that
  uses a function with no equivalent (for example `pulldata`) is kept as text
  and reported: the question is always shown.
- **Conditions on export** — "show when" rules are written as `relevant`. A condition
  written as an expression (an "enable when" expression) is written as `relevant` too when
  XLSForm would show the question in exactly the same cases: comparisons of an answer with
  a value, "is answered", "includes this option", joined by `and`, `or` and `not`. It may
  look longer than what you typed, for example `${age} != '' and ${age} != 5`, because
  XLSForm treats a missing answer differently. Anything else (`%variables`, arithmetic,
  comparing two answers) is not exported, and the report names the question. A question with
  both "show when" rules and an expression gets both, joined by `and`; if one of them has no
  XLSForm form, only the other is written and the report says so.
- **Calculations (`calculation`)** — arithmetic over other numeric answers, `round`,
  `if`, `min`/`max`, `today()` (also `today() + 7` or `${visit} - 30`, a date plus or
  minus a whole number of days, also written `date(${visit} + 30)`, and the days between two
  dates), text functions (`concat`, `substr`, `string-length`, `starts-with`, `ends-with`,
  `contains`, `normalize-space`, `coalesce`, and the `translate` this app writes for upper and
  lower case), and counts and
  totals over answers (`count`, `sum`, `count-selected`) become a calculated expression. A
  calculation of type `calculate` is a hidden, read-only value. A calculation that
  cannot be converted is kept as text and reported.
- **Constraints (`constraint`)** — rules such as `. >= 0 and . <= 120` become answer
  checks; the `constraint_message` becomes the message shown to the person. An empty
  answer always passes, as in XLSForm.
- **Settings** — the form title and version.
- **Form details** — XLSForm has no place for the description, publisher, status,
  URL, identifiers and the rest, so they travel as **custom document properties** of
  the workbook, one for each, named `fhir.description`, `fhir.publisher` and so on. In
  Excel: **File → Info → Properties → Advanced Properties → Custom**. You can edit them
  there; importing reads them back. A long value is split into parts
  (`fhir.description`, `fhir.description~2`, …): when you shorten such a value, delete
  the `~` parts that are no longer needed. To remove a detail, delete its property; if
  the workbook also keeps the original questionnaire and **all** `fhir.*` properties are
  gone, it is taken as lost by a program and the original is used. ODK and KoboToolbox ignore these
  properties, and a program that does not keep them when saving loses them.

Row types that have no counterpart (locations and maps, ranking, questions that read
choices from an external file) and form metadata such as `start`, `end` and `audit`
are not shown in the builder, but they are kept and written back unchanged in the same
place when you export to XLSForm. Sheets other than `survey`, `choices` and `settings`
are not imported and not written back; the report names them. The file is checked as it
loads, and every row that cannot be represented is listed in a report so you know what
to review.

- **Filtered choices (`choice_filter`)** — a filter such as `region = ${region}` (a column
  of the choices sheet compared with an earlier answer) offers each option only while its
  condition holds: with a region chosen, only the towns of that region are listed, and
  none is listed before a region is chosen. Each option's condition is written as an
  answer-option toggle; a filter with no FHIRPath form is kept as text and reported, and
  all choices are offered. Exporting writes the filter back to `choice_filter`.
- **Media (`image`, `audio`, `video`, `media::image` …)** — the file named in a media
  column becomes the picture, sound or video of that question or note (first of image,
  audio, video when several are given; the file name is the address, so it shows in the
  preview when the file sits next to the builder or the name is a web address).
  Exporting writes the file name back to the same column.
- **Languages** — the plain `label` (or the column of the `default_language` in the
  settings sheet) is the text shown; every other language column that names its language
  (`label::French (fr)`, `label::fr`, `hint::French (fr)`, and the same on the choices
  sheet) becomes a translation of the question, its help text or the answer option, so
  the preview's language menu can switch to it. Exporting writes the text of each
  translation back into its column; a language removed in the builder is no longer a
  column and a language added there becomes a new column named by its code. A column
  whose language has no code (for example `label::Klingon`) is kept as it is.
  The message of a rule is translated the same way: `constraint_message::French (fr)`
  is a translation of the message shown when the constraint fails, and so is
  `required_message::French (fr)` for a `required` that holds a condition (the rule
  made from it has a message to translate). The preview shows the message in the
  language chosen, in the tooltip of the constraint badge of a question or a table column. The **Translate questionnaire** dialog lists these messages too, so they can be written or edited in the builder, and the generated documentation lists them. Renaming the key of a constraint keeps its translations, removing a rule drops them, and **Copy to…** in the Constraints dialog copies the translations with the rules. A plain `required` of
  `yes` has no rule and no message in FHIR, so its `required_message` columns are kept
  as they are and not translated.

Columns the builder has no field for (for example `bind::…` or media columns), the extra columns of the choices sheet, answer lists that
no question uses, and the text of every condition, calculation and constraint are stored
with the form, so they survive a trip through the builder and back out to XLSForm.

## Exporting to an XLSForm

Open **Save ▾ → Questionnaire as…**, choose the format **XLSForm — ODK /
KoboToolbox (.xlsx)**, and download. Before the file is produced, a **compatibility report** runs
and lists what XLSForm cannot hold exactly, so you can decide whether to adjust the
form or accept the loss. For example:

- a web address or a reference is asked as plain text, because XLSForm has no such type (the
  file remembers the type for this builder);
- a yes/no question is written as a choice with a `yes_no` list;
- an answer list that comes from a value set on a server cannot be written, so the
  question is exported as a text question;
- a question nested under another question is written right after it, because
  XLSForm only nests inside groups;
- a calculation, condition or FHIRPath rule that ODK cannot compute the same way (for example
  one that reads patient records, or a count over a repeating group inside another one) is named
  in the report;
- a name that XLSForm does not allow (for example `1.1`) is changed to one it does (`q_1.1`),
  together with every `${…}` that names it, and the report lists the new name;
- a question with no text gets its name as the label, because ODK does not open a form
  with a question that shows nothing;
- a hidden computed value whose formula is not exported keeps its default, or is written
  as an empty one.

What you build here is written so that ODK behaves the same way where it can:

- **Calculations, show-when expressions, constraints and initial-value expressions** written in
  FHIRPath become XLSForm formulas. This includes a date plus or minus days or weeks, `upper()`
  and `lower()` (letter for letter, so `ß` stays as it is) and the total of a repeating group:
  `sum()` stays empty until an entry is answered, `aggregate($this + $total, 0)` starts at 0.
- **Times and dates with a time** can be compared, in conditions as well as in limits, and moved:
  8 hours after the last dose, 30 minutes before a visit, and for a date with a time also the same
  time three days or a month later. ODK compares such answers as numbers only, so the file says `10:00` as 36000 seconds.
- **Counting the entries of a repeating group** (`count()`, "at least one", "none"), all of them or
  those that meet a condition, works in conditions and calculations of questions that are in no repeating group.
- **Scores** summed from the values of the chosen answers (`weight()`, `ordinal()` or the
  `ordinalValue` extension) become a sum in ODK, empty while nothing is answered. The weights of
  several single-choice questions can be added one by one (`a.weight() + b.weight()`).
- **CQL** of a library stored inside the form: ages counted from the birth date, comparisons,
  arithmetic and if/else become formulas. ODK has no patient record, so the form **asks** for
  the birth date (and gender) it needs.
- **Variables**: a computed one is a `calculate` row; one that holds a fixed value, or that a
  formula reads but the form does not declare, becomes a question, so it can be filled in.
- **A quantity** (a number with a unit) becomes a number and, right after it, a question for the
  unit: a list when the question offers units, a text when it does not. ODK asks for the unit once the number is given. With one fixed unit there
  is only the number, and the unit stands in the hint. Conditions and calculations read both.
  Delete the unit row in the workbook and the question comes back as a plain number.
- **A multiple choice** is a `select_multiple`. **Any other question that can be answered several
  times** becomes a repeating group with that one question in it; a fixed number of answers becomes its `repeat_count`. Conditions hold when any of
  the answers meets them, as in the builder, and are read back when you edit them. A `repeat_count`
  you calculate from another answer works here too.
- **Read-only groups** and **read-only conditions** go to the `read_only` column.
- **Hidden questions** stay hidden; a hidden choice or slider question (other than yes/no) or
  group is shown by ODK and hidden again on import; the report says so.
- **Limits** (minimum, maximum, length, pattern, decimal places) and an **exclusive option** become
  a `constraint`. A pattern without `^` and `$` finds its text anywhere in the answer, in ODK too.
- **Unanswered questions** count as in the builder: a condition on a missing answer is not met,
  also when it is negated.
- **Answer options computed by a formula** from fixed texts become a list with a `choice_filter`.
- **Option prefixes and pictures**, **units**, **entry formats** and **how choices are laid out**
  are written to the label, media column, `hint` and `appearance`.

Conditions you change in the builder are written out from the current "show when"
rules, and a condition, calculation or constraint you remove stays removed. The original
text from an import is used only while it still means the same as the rules in the builder,
or when it could not be converted in the first place.

## Round-tripping

An XLSForm imported and exported again keeps its question types, lists, conditions,
calculations, constraints, defaults and extra columns. The same holds for a form made in the
builder: a quantity, a question answered several times, a reference or a web address comes back
as the one question it was, also after the file was edited. The columns `fhir_type`,
`fhir_system` and others that start with `fhir_` make that possible; other software ignores them,
and they are best left alone. If you take one of the rows apart (for example, add a second question to the
repeating group), it stays what you made of it, and the import report says so. Treat the round trip as
**high-fidelity but not byte-identical**: lists you did not name are named after
their first question, and a yes/no question becomes a `yes_no` list.

## Keeping the original in the workbook

The export dialog has a **Keep the original questionnaire in the file** box, on by
default for XLSForm, so that loading the file here gives back what XLSForm cannot hold. With it ticked, the whole FHIR questionnaire is stored in the workbook on a
hidden sheet named `fhir_original`, together with a fingerprint of the other sheets.
XLSForm tools do not read that sheet; **anyone who receives the file can read all of
it**, design notes included.

When such a workbook is loaded here:

- **The workbook was not edited** — you get the original questionnaire back exactly,
  with everything XLSForm cannot hold.
- **The workbook was edited** — it is imported, and what XLSForm cannot hold is taken from
  the original **where you edited nothing**. What the cells say wins: a changed or cleared
  cell is not undone by the original.
- **The workbook was edited and was exported by another version of the builder**, which wrote
  the cells differently — it is imported as it is, and the report says so.

In an edited workbook, for each question (found by its `name`):

| What the original has | It comes back |
|---|---|
| the question's code and definition, design notes, notes kept for REDCap and ODM | while the question is still there |
| the text with its prefix and formatting | while the label is not edited |
| the answer options or value set | while its choice list is not edited |
| conditions, rules and limits, calculations and initial values | while the cells they were written to are not edited and the type is the same |
| slider step, reference and unit settings and the like | while the type is the same |
| the type `reference`, `quantity` or `url` | while the row keeps its type; a new default that does not fit the type is kept but not used, and the report says so |
| anything else | only while the whole row is not edited |

The import report names what did not come back. A question you **renamed** or deleted gets
nothing back from the original; what is written beside its own cells (formulas, limits, look)
follows a renamed row. Editing only the message of a constraint keeps its rules and limits, and
the new text goes into the rule it stands for (a message that joins several rules is edited in the
builder). Empty cells and rows added at the end of a sheet do not count as edits.

A spreadsheet program that rewrites cell values when it saves makes those cells count
as edited.

## No server needed

Reading and writing the workbook happens entirely in the browser.

What the converter does not carry over is listed on [XLSForm & ODM: what is not supported](xlsform-odm-limits.md).

Next: [REDCap import/export](redcap.md).
