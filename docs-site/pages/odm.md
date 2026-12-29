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
  one option per entry; the decoded text is the label and the coded value the code. A
  list kept in an external dictionary that gives a web address (`href`) becomes a
  choice question that takes its answers from the value set at that address. An
  external list with only a dictionary name and no address has no options here: the
  question is a plain text, reported; the dictionary is written back on export.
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
  whose language is named **FHIRPath** (the builder writes its own calculations that
  way, see below) is used as it is.
- **Collection conditions** — a question or group with a collection condition
  (`ConditionDef`, written in XPath) is shown **unless** the condition holds: ODM says
  when a question is *not* collected, FHIR says when it is shown. While an answer the
  condition reads is still empty the question is shown. A condition in another language,
  or one that is not a true/false test, is kept and reported, and the question is
  always shown.
- **Range checks** — each check (`GE`, `GT`, `LE`, `LT`, `EQ`, `NE`, `IN`, `NOTIN`)
  becomes a rule on the answer, with the error message of the check. A **hard** check is
  an error that fails the form; a **soft** check is a warning. An empty answer passes.
- **Languages** — the texts of the first language are shown; the texts of other languages
  (questions, help texts, group descriptions, decoded answers) become translations, so the preview's
  language menu can switch to them.
- **What is kept** — study, form, group and item attributes the builder has no field for,
  aliases (such as SDTM names) and the study events are stored with the form so an
  export writes them back.
- **What is not converted** — measurement-unit definitions are stored for the export
  but do nothing in the builder, and a `MethodDef` or `ConditionDef` no question uses is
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
  flag; a choice question gets a code list (identical lists are written once). Limits set
  in the builder (minimum and maximum) become hard range checks. A rule from an imported
  range check is written back as that check while it still says what it said; a rule you
  added yourself has no ODM form and is reported.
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
  the builder are joined to it. A show-when condition written as FHIRPath (the
  "show when" expression) is written as a condition in FHIRPath, in the same way.
  Conditions that compare a date, a date-time or a time are written too, as FHIRPath, because
  XPath has no dates or times that systems agree on. A structured
  condition that compares a quantity, a reference, an incomplete date or time (a year and
  month, a time without seconds), a choice without a code or a text holding both kinds of
  quotes, is
  reported and not written. Several conditions on one question (imported, built as rules,
  written as an expression) are joined in one formula, in XPath or in FHIRPath, whichever
  says more of them (FHIRPath for dates and times). A part that cannot be said in it is
  reported: an expression that is not FHIRPath or reads a variable, for example.
- **Calculations** — a calculation that came from an ODM file is written back as its
  `MethodDef` while the calculation is unchanged. A calculation made in the builder (or
  one you changed) is written as a `MethodDef` whose formal expression is **FHIRPath**
  (`Context="FHIRPath"`), with the questions it reads named by their identifiers (written as `linkId = '…'`, also `linkId = 'a' or 'b'`; a question that is not exported is reported). ODM
  allows any language there; software that does not understand FHIRPath will not run
  it, but this builder reads it back as the same calculation.
- **Value sets** — a choice question that takes its answers from a value set on a
  server (a web address) is written with an external code list pointing there.
- **Not exported** — notes (ODM has no static text) and attachment, reference and
  quantity answers (written as text) are reported.
- **Names** — the identifiers of the file (OIDs) are the ones it came from; a question
  made in the builder gets an identifier made from its link id.

## Keeping the original in the file

The export dialog has a **Keep the original questionnaire in the file** box, off by
default. With it ticked, the whole FHIR questionnaire is stored inside the ODM file (in
an element of this builder's own, `OriginalQuestionnaire`). Other ODM software has no use
for it; **anyone who receives the file can read all of it**, design notes included.

The export without the box ticked follows the CDISC ODM 1.3.2 schema. With it ticked,
the file has a vendor extension, described by two schema files:
[odm-1-3-2-fhirqb.xsd](https://fhirbuilder.com/schema/odm-1-3-2-fhirqb.xsd) and
[fhirqb-odm.xsd](https://fhirbuilder.com/schema/fhirqb-odm.xsd). To validate such a file,
put them next to the CDISC schema files of ODM 1.3.2.

When such a file is loaded here:

- **The file was not edited** since it was exported — you get the original questionnaire
  back exactly, with everything ODM cannot hold.
- **Anything in the file was edited** — the original is not used at all: the file is
  converted as an ordinary ODM file, and a warning says so. Indentation and the order of
  attributes do not count as edits.

Treat the round trip as lossless for what the converter reads. The exceptions: a
formula in a language other than XPath comes back as it was but does nothing in the
builder, and a calculation or condition you change in the builder is not written back as
it was (the report says so). A calculation or condition inside a repeating group is
worked out per entry in this builder; other FHIR software may read the first entry only.
