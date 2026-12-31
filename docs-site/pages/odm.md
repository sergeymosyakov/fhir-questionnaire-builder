# CDISC ODM import/export

The builder can convert between a **CDISC ODM** file — the XML format clinical-data
systems use to define a study's forms — and a FHIR `Questionnaire`, in **both
directions**. This lets you bring a form defined for clinical data capture into FHIR,
or hand a FHIR questionnaire to a team that works with ODM. The file is read in your
browser; nothing is uploaded.

An ODM file describes a study with forms (`FormDef`), the groups of questions in them
(`ItemGroupDef`), the questions themselves (`ItemDef`) and the lists of answers
(`CodeList`). The builder reads ODM 1.3.x and writes ODM 1.3.2.

## Importing an ODM file

Open **Questionnaires ▾ → From file…**, choose the format **CDISC ODM 1.3 (.xml)**, and
pick your file. The converter maps ODM concepts to FHIR:

- **Forms and groups** — the groups of the form become groups of the questionnaire, in
  the order of their order numbers, and a group marked repeating can be repeated. When a
  file has several forms, each form becomes a group that holds its groups.
- **Questions** — the question text becomes the label; the name is used when there is
  none. A question or item group that is marked mandatory is required.
- **Help texts** — the description of a question becomes its help button (with its
  translations).
- **Question codes** — an `Alias` whose `Context` is the web or `urn:` address of a code
  system (for example `http://loinc.org`) becomes a code of the question; its `Name` is
  the code. Other aliases, such as SDTM names, are only kept.
- **Data types** — `text` and `string` → text (a `text` longer than 255 characters is a
  multi-line box), `integer`, `float` and `double` → number, `date`, `time`, `datetime`,
  `boolean`, `URI`. The length becomes the maximum length and the number of significant
  digits the number of decimal places. Types with no counterpart (partial dates,
  intervals, binary data) become text questions and are reported.
- **Code lists** — a question that refers to a code list becomes a choice question with
  one option per entry; the decoded text is the label, the coded value the code and the
  `Rank`, when there is one, the score of the option. A
  code system named by an alias of the entry (a web address with the same code) becomes the code system of the option. A
  list kept in an external dictionary that gives a web address (`href`) becomes a
  choice question that takes its answers from the value set at that address. An
  external list with only a dictionary name and no address has no options here: the
  question is a plain text, reported; the dictionary is written back on export.
- **Units** — a number with one measurement unit is a number with that unit; one with several
  units becomes a quantity, where the person picks the unit. An alias of the unit that names a code
  system (UCUM, for example) gives its code; without one the symbol is the code.
- **Answers in parts** — when this builder wrote one question as several items (see
  "Answers ODM has no single item for" below), they are one question again. What was edited in another program counts: a label (in the item or in the code
  list), an option added to the code list or taken out of the form, the order, a check. When a part says something the
  one question has no place for (it was copied, moved, given another type, a condition, a description or an
  alias of its own), the parts stay questions of their own and the report says so.
- **Versions** — when the study has several versions of its definitions
  (`MetaDataVersion`), you are asked which one to import. Only that one is imported and
  written back; the others are left out, and the report says so.
- **Calculations** — a question that has a calculation (`MethodDef`) written in XPath
  (or with no language named) becomes a calculated, read-only question. In the formula
  the questions are named by their identifiers (OIDs), for example `I.AGE * 12`, and
  the usual operators and functions work (`+ - * div`, comparisons, `and`/`or`, `round`,
  `concat`, `not`). A formula in another language (Python, SAS), one that names
  a question the file does not define, or one whose result is not the type of the
  question is not applied: it is kept, reported, and written back as it was. A formula
  whose language is named **FHIRPath** is used as it is. When a definition holds both,
  the XPath is read, or the FHIRPath when the XPath cannot be read. When this builder
  wrote the two together, the FHIRPath counts while the XPath is as it was written, and
  only the XPath once it was edited (see below).
- **Fixed values** — a calculation that is nothing but one value (`'USA'`, `5`, `true()`)
  becomes a read-only question that starts with that value.
- **Collection conditions** — a question or group with a collection condition
  (`ConditionDef`, written in XPath) is shown **unless** the condition holds: ODM says
  when a question is *not* collected, FHIR says when it is shown. While an answer the
  condition reads is still empty the question is shown. A condition in another language,
  or one that is not a true/false test, is kept and reported, and the question is
  always shown. A condition that always holds (`true()`) makes the question or group
  hidden.
- **Range checks** — each check (`GE`, `GT`, `LE`, `LT`, `EQ`, `NE`, `IN`, `NOTIN`)
  becomes a rule on the answer, with the error message of the check. A **hard** check is
  an error that fails the form; a **soft** check is a warning. An empty answer passes.
  A check written as a formula (in XPath or FHIRPath) becomes a rule in the same way, for
  example `I.END >= I.START`; a hard one without a message that only tests the length of
  the text or its pattern becomes the minimum length or the pattern of the question. A formula in another
  language is kept, reported and written back.
- **Languages** — the texts of the first language are shown; the texts of other languages
  (questions, help texts, group descriptions, decoded answers, error messages) become translations, so the preview's
  language menu can switch to them.
- **What is kept** — study, form, group and item attributes the builder has no field for,
  aliases (such as SDTM names) and the study events are stored with the form so an
  export writes them back.
- **What is not converted** — a `MethodDef` or `ConditionDef` no question uses is
  dropped (the report names it). The full list is on
  [XLSForm & ODM: what is not supported](xlsform-odm-limits.md).

## Exporting to ODM

Choose **Save ▾ → Questionnaire as…**, pick **CDISC ODM 1.3 (.xml)**. A compatibility report
lists what ODM cannot hold; you can export anyway.

- **Structure** — the questionnaire becomes one form. Each top-level group is an item
  group; questions outside a group are put in a group of their own, where they stand. ODM item groups do
  not nest, so a group inside a group is written as a group of its own. A required
  group (other than one that stands for a whole form) is written as mandatory, and so is the group made for loose questions when one of
  them is required.
- **Questions** — each question becomes an item with its data type, length and mandatory
  flag; a choice question gets a code list (identical lists are written once), with the
  score of an option as its `Rank`. Limits set
  in the builder (minimum and maximum) become hard range checks. A rule from an imported
  range check is written back as that check while it still says what it said.
- **Rules, patterns and minimum lengths** — a validation rule becomes a range check with a
  formula that is true for a valid answer, written like a calculation (see below): hard for
  an error, soft for a warning, with the message in every language it has. A minimum length
  and a pattern are checks too. A pattern needs the function `matches`, which XPath has since
  version 2.0, so the file names that version; a pattern XPath cannot say (one that looks
  ahead, for example) is written in FHIRPath only. A rule on a group is not written.
- **Help texts and codes** — the help text of a question is written as its
  description, and each code of a question as an `Alias` (the code system as `Context`,
  the code as `Name`). The display name of a code is not written, and a code without a
  code system cannot be; both are reported.
- **Form details** — the description goes to the study and the title to its name (a form
  without a description gets its title as one, because ODM requires it). The
  status, publisher, URL, version, identifiers and the other details ODM has no element
  for are written as aliases of the protocol (`Alias Context="fhir.status" Name="active"`)
  and read back on import. That is standard ODM, though another program may not keep
  them. A narrative written by hand and contained resources are not exported and are
  reported.
- **Show conditions** — a condition on when a question or group is shown is written as a
  collection condition: ODM text that says when the question is *not* collected
  (`not(...)`, with the questions named by their identifiers). A condition that came
  from an ODM file is written back as it was while it is unchanged; conditions added in
  the builder are joined to it. A show-when expression is written as XPath in the same
  way, with its FHIRPath beside it, as calculations are (see below); so are conditions
  that compare a date. Which of two times or date-times is earlier is written in
  FHIRPath only: XPath cannot put them in order. A yes/no answer is compared with the
  text ODM keeps, `'true'` or `'false'`, a quantity by its number: unless the question has exactly one
  unit, "equal to 5 kg" is written in FHIRPath only, because the number alone does not say it. A structured
  condition that compares an incomplete date or time (a year and
  month, a time without seconds), a choice without a code or a text holding both kinds of
  quotes, is
  reported and not written. Several conditions on one question (imported, built as rules,
  written as an expression) are joined in one formula, in XPath, or in FHIRPath when that
  says more of them. A part that cannot be said in it is
  reported: an expression that is not FHIRPath, for example.
- **Calculations** — a calculation that came from an ODM file is written back as its
  `MethodDef` while the calculation is unchanged. A calculation made in the builder (or
  one you changed) is written as a `MethodDef` in **XPath**, for example
  `if(I.AGE = '', '', I.AGE * 12)`, so
  that other software can read it: sums, comparisons, scores from option weights, counts
  of answers, dates and texts. ODM does not say which functions a system has to know; the
  ones written here are those ODK uses in its forms: XPath 1.0 with `if`, `today`, `date`,
  `selected`, `count-selected`, `substr`, `int`, `pow`, `format-date` and the like. ODM lets one definition hold the same formula in
  several languages, so the FHIRPath you made is written beside the XPath, with a mark
  that says which XPath it belongs to: loaded here, you get your own formula back, and
  if the XPath was edited in another program, the edited XPath is used. (The FHIRPath is
  left out when it could not work on the file, because a question it reads has another
  type there; then the XPath is what you get back. The expression a
  question starts with always keeps it.) A formula XPath
  cannot say is written in FHIRPath only (`Context="FHIRPath"`), which this builder reads
  back. A question the formula reads that is not exported is reported.
- **Hidden questions and groups** — written as a collection condition that always holds,
  `true()` (or `true() or (…)` when there is a show condition too), so other software does
  not ask them. A hidden question that has a value (a calculation or a starting value) is
  written as a calculation without that condition, because other software might stop computing
  it: there the question can be seen, here it stays hidden, noted in an alias
  (`fhir.hidden`). In a hidden group with such a question, the others are not asked.
- **Starting values and read-only** — when nobody can change what a question starts with
  (it is read-only or hidden), the value, or the expression that works it out, is written as
  a calculation, so other software fills it in. ODM has no place for a starting value or
  expression a person can change, a read-only setting without a value, a condition that
  makes a question read-only, or a value XPath cannot say (a year without a day, a text with
  both kinds of quotes). These are written as aliases (`fhir.initial`,
  `fhir.initialExpression`, `fhir.readOnly`, `fhir.readOnlyExpression`): loaded here they
  work again, other software does not read them, and the report names the questions. A
  starting value that does not fit its question any more after an edit in another program is
  left out and reported.
- **Variables** — a variable the form defines (a constant or a calculated one) is written
  out inside the XPath of every formula that reads it, so other software needs to know
  nothing about it; the definition itself travels with the form details and comes back.
  A variable the form reads without giving it a value (such as `%gender`, which another
  system would supply) becomes a question in a group called "Variables" at the start of the first
  form: a person fills it in there. Loaded back here, it is a variable again.
- **Value sets** — a choice question that takes its answers from a value set on a
  server (a web address) is written with an external code list pointing there.
- **Not exported** — notes (ODM has no static text) are reported, and so are attachments,
  which are written as text.
- **Answers ODM has no single item for** — they are written as items any ODM software can
  fill in, with aliases that make them one question again here:
    - *several answers of a choice* — a yes/no item for each option, named "Question: Option".
      Conditions and calculations read those items. "Required" and the smallest and largest number
      of answers are range checks on the first of them. When the answers are calculated, or nobody can change
      them, each item has its own calculation (is this option chosen?);
    - *a free answer beside the options* — an option "Other" in the list and a text item that
      is asked for once "Other" is chosen. Beside options from a value set on a server there is only the text item;
    - *a question that can be answered again and again* — a repeating item group with that one
      question. The same goes for several answers from a value set on a server, or from a list with one code twice;
    - *a quantity* — a number with its measurement units and their codes. When the question
      lists no units, other software records the number only;
    - *a reference* — a text such as `Patient/123`;
    - *the code system of an option* — an alias of the code-list entry.
- **Names** — the identifiers of the file (OIDs) are the ones it came from; a question
  made in the builder gets an identifier made from its link id.

## Keeping the original in the file

The export dialog has a **Keep the original questionnaire in the file** box, on by
default. With it ticked, the whole FHIR questionnaire is stored inside the ODM file (in
an element of this builder's own, `OriginalQuestionnaire`). Other ODM software has no use
for it; **anyone who receives the file can read all of it**, design notes included.
Untick it when the reader should not see it, or when the receiving system takes strictly
standard files only.

The export without the box ticked follows the CDISC ODM 1.3.2 schema. With it ticked,
the file has a vendor extension, described by two schema files:
[odm-1-3-2-fhirqb.xsd](https://fhirbuilder.com/schema/odm-1-3-2-fhirqb.xsd) and
[fhirqb-odm.xsd](https://fhirbuilder.com/schema/fhirqb-odm.xsd). To validate such a file,
put them next to the CDISC schema files of ODM 1.3.2.

When such a file is loaded here:

- **The file was not edited** since it was exported — you get the original questionnaire
  back exactly, with everything ODM cannot hold.
- **The file was edited in another program** — what was edited is taken from the file, and
  everything else from the original. A question with a new text keeps its link id, prefix,
  item control, validation and the rest. Notes, questions inside a question and groups inside a
  group stand where they stood; questions that were added, moved or deleted are where the file has them.
  Indentation and the order of attributes do not count as edits.

What to know about such a merge (the report after loading names what could not be brought together):

- a question whose **data type** was changed loses the settings of its former type;
- a group that was **moved out of the group it was in**, or whose outer group now repeats,
  is hidden or has a condition that the file does not give the inner one, stands beside it;
- a question whose identifier (OID) was changed is still known by its `Name`; when both were changed it
  is a new question. When the identifiers were numbered anew, the names decide;
- when an answer option that was a plain text gets another label, all options of that question
  become options with a code. Conditions, calculations and checks that are in the file follow; a formula ODM
  cannot hold (a variable, a rule that switches options) stays as it was, and the report asks you to check it;
- a new text of a label drops the formatting the old one had;
- notes go with the group they were in when that group was deleted;
- the name or description of a calculation or condition you did not otherwise edit is not kept;
- when every mark the builder left in the file (its aliases) is gone, another program dropped them, and
  they come from the original;
- a file exported by another version of the builder cannot be compared: it is converted as an
  ordinary ODM file.

Treat the round trip as lossless for what the converter reads. The exceptions: a
formula in a language other than XPath comes back as it was but does nothing in the
builder, and a calculation or condition you change in the builder is not written back as
it was (the report says so). A calculation or condition inside a repeating group is
worked out per entry in this builder; other FHIR software may read the first entry only.
