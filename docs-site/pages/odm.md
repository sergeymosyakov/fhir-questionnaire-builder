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
  none. A question that is marked mandatory is required.
- **Data types** — `text` and `string` → text (a `text` longer than 255 characters is a
  multi-line box), `integer`, `float` and `double` → number, `date`, `time`, `datetime`,
  `boolean`, `URI`. The length becomes the maximum length and the number of significant
  digits the number of decimal places. Types with no counterpart (partial dates,
  intervals, binary data) become text questions and are reported.
- **Code lists** — a question that refers to a code list becomes a choice question with
  one option per entry; the decoded text is the label and the coded value the code. A
  list kept in an external dictionary has no options here and the question is a plain
  text, reported.
- **Range checks** — each check (`GE`, `GT`, `LE`, `LT`, `EQ`, `NE`, `IN`, `NOTIN`)
  becomes a rule on the answer, with the error message of the check. A **hard** check is
  an error that fails the form; a **soft** check is a warning. An empty answer passes.
- **Languages** — the texts of the first language are shown; the texts of other languages
  (questions, group descriptions, decoded answers) become translations, so the preview's
  language menu can switch to them.
- **What is kept** — study, form, group and item attributes the builder has no field for,
  aliases (such as SDTM names) and the study events are stored with the form so an
  export writes them back.
- **What is not converted** — calculations (`MethodDef`), collection conditions
  (`ConditionDef`) and measurement-unit definitions are not converted; the report names
  them and the question is always shown.

## Exporting to ODM

Choose **Save ▾ → Questionnaire…**, pick **CDISC ODM 1.3 (.xml)**. A compatibility report
lists what ODM cannot hold; you can export anyway.

- **Structure** — the questionnaire becomes one form. Each top-level group is an item
  group; questions outside a group are put in a group of their own. ODM item groups do
  not nest, so a group inside a group is written as a group of its own.
- **Questions** — each question becomes an item with its data type, length and mandatory
  flag; a choice question gets a code list (identical lists are written once). Limits set
  in the builder (minimum and maximum) become hard range checks. A rule from an imported
  range check is written back as that check while it still says what it said; a rule you
  added yourself has no ODM form and is reported.
- **Not exported** — notes (ODM has no static text), conditions on when a question is
  shown, calculations, and attachment, reference and quantity answers (written as text)
  are reported.
- **Names** — the identifiers of the file (OIDs) are the ones it came from; a question
  made in the builder gets an identifier made from its link id.

Treat the round trip as lossless for what the converter reads. A file with calculations
or collection conditions loses them.
