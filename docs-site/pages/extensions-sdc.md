# Extensions & SDC

Plain FHIR `Questionnaire` covers structure and basic answer types. Almost
everything richer — computed fields, dynamic options, rendering hints, extra
validation — comes from **extensions**, most of them defined by the
[Structured Data Capture (SDC)](https://hl7.org/fhir/uv/sdc/) implementation
guide. The builder imports, edits, previews and re-exports a broad set of them,
and round-trips the ones it does not render so nothing is lost.

For the exhaustive, field-by-field list of what is supported and where to set it
in the UI, use the built-in **FHIR Field Reference** (**More ▾ → FHIR Reference**).
This page explains, in plain terms, what each group of features does for you.

## Logic & expressions

These make a form *react* to what the user enters (all powered by
[FHIRPath](fhirpath.md)):

- **Calculated answers** — fill a read-only field automatically from other
  answers, e.g. compute BMI from height and weight (`calculatedExpression`).
- **A number of entries that follows an answer** — let a repeating group start with, and
  allow at most, as many entries as another answer says ("How many phone numbers?" →
  that many rows). Set it in **Repeatable → Min / Max (calculated)** with a formula (a
  `cqf-expression` on `minOccurs` / `maxOccurs`).
- **Read-only while a condition holds** — lock a field only when another answer
  says so, e.g. a guardian name that is read-only for adults. Set it in **States →
  Read-only when** with a formula (a `cqf-expression` on `readOnly`). While the
  condition is true the field shows its value and cannot be edited.
- **Initial values from an expression** — pre-fill an answer when the form opens,
  e.g. today's date or a value pulled from the patient (`initialExpression`). Can
  also name a `define` from an external CQL Library instead of a FHIRPath formula
  — see [CQL execution](cql-execution.md).
- **Expression-based visibility** — show or hide an item using a formula when the
  simple condition rows aren't enough (`enableWhenExpression`).
- **Dynamic option lists** — build the choices for a question at run time from a
  formula instead of a fixed list (`answerExpression` / `candidateExpression`).
- **Questionnaire variables** — named formulas defined once and reused across the
  form as `%name` (the core `variable` extension; the older `sdc-questionnaire-variable` address is still read and saved back at the core address; variables declared on individual items, at either address, are kept unchanged but cannot be edited in the builder).
- **Launch contexts** — resources the form expects when it opens, such as the
  patient or current user, referenced as `%patient`, `%user`, …
  (`sdc-questionnaire-launchContext`). A server that fills in or evaluates the form can use them;
  the builder's own preview does not provide these variables (see [FHIRPath in the builder](fhirpath.md)).
- **Constraints** — custom validation rules that must hold true, with your own
  error message (`questionnaire-constraint`).

## Validation & limits

Rules that restrict what counts as a valid answer:

- **Minimum / maximum value** — bound a number or date to a range
  (`minValue` / `maxValue`).
- **Text length** — set a minimum and/or maximum number of characters
  (`minLength` / `maxLength`).
- **Repeat count** — for a repeating item, require at least / at most N entries
  (`minOccurs` / `maxOccurs`).
- **File rules** — for file-upload items, cap the file size and restrict the
  allowed file types (`maxSize` / `mimeType`).
- **Input format hint** — a placeholder showing the expected format
  (`entryFormat`).
- **Unit** — the unit label for a numeric quantity, e.g. `kg` or `mmHg`
  (`questionnaire-unit`).

## Repeating groups

Any **group**, not just a question, can be made repeating via its **Repeatable**
control (`item.repeats`) — the respondent then gets an **+ Add** button that
appends another full copy of the group's fields (an "instance"), and each
instance has its own **✕ remove**. Use `minOccurs` / `maxOccurs` on the group to
require a minimum number of instances (fewer than the minimum are auto-created
empty) or cap the maximum.

Each instance is evaluated independently — a calculated value, an `enableWhen`
condition, or a validation rule inside a repeating group's fields is scoped to
that one instance, not shared or cross-checked across instances. A **GTABLE**
layout (`itemControl = gtable`) renders a repeating group's instances as rows of
a table instead of stacked blocks — see below.

## Presentation & rendering

How an item looks and how the user interacts with it:

- **Control type** — choose how a choice question appears: radio buttons, a
  drop-down, or check-boxes; render groups as headers/footers or as a table; show
  hover "flyover" help, or hide text behind a click-to-reveal "Help button"
  (`questionnaire-itemControl`). A choice question's radio/
  checkbox options can also render as an **answer table** (one row for the
  question, one column per option) via its own toggle in the answer-type editor
  (`itemControl = atable`); a **group** renders as an HTML table (one column per
  child item, one row per repeat instance) via the group's **Appearance → Group
  display** setting (`itemControl = gtable`).
- **Collapsible groups** — a group can render as a collapsible section in the
  patient-facing view, via **States → Collapsible**: *Default open* starts
  expanded but collapsible, *Default closed* starts collapsed
  (`sdc-questionnaire-collapsible`).
- **Slider** — present a number as a drag slider with a fixed step
  (`sliderStepValue`).
- **Multi-column options** — lay a long list of choices out across several
  columns (`columnCount`), horizontally or vertically (`choiceOrientation`).
- **Rich item text** — format question text with XHTML or Markdown, or apply
  styling; the builder sanitizes this markup before showing it
  (`rendering-xhtml` / `rendering-markdown` / `rendering-style`).
- **Media** — attach an image or other media to a question or to individual
  answer options (`sdc-questionnaire-itemMedia` / `sdc-questionnaire-itemAnswerMedia`).
- **Option prefixes & help links** — show a short prefix before each option, and
  add "more info" links next to an item (`questionnaire-optionPrefix` /
  `questionnaire-supportLink`).

## Answers & terminology

How choice options are sourced and scored:

- **Value-set–bound options** — draw a question's choices from a coded value set;
  external value sets are expanded through the configured terminology server
  (`answerValueSet`).
- **Scores** — attach a numeric score to each option, used for sums and risk
  scoring (`ordinalValue` / `itemWeight`).
- **Subject item** — mark the one question whose answer identifies who the
  response is about (`sdc-questionnaire-isSubject`).

## Behaviour & typing

- **Hidden items** — keep an item off-screen for the patient while it still takes
  part in calculations and logic, e.g. a computed score you don't want shown
  (the core `questionnaire-hidden` extension; the older `sdc-questionnaire-hidden` address is still read).
- **Usage mode** — control whether an item is for data entry, display-only, or
  only shown when it has a value (`questionnaire-usageMode`).
- **Disabled display** — when a visibility condition fails, choose whether the
  item is greyed-out or removed entirely (`disabledDisplay`) — see [enableWhen
  & visibility](enablewhen.md#when-not-visible) for the two options and how a
  hidden item still participates in logic.
- **Data-element typing** — link an item to an external data-element definition
  and carry its underlying data type (`item.definition`,
  `questionnaire-baseType`, `questionnaire-fhirType`).

## Round-tripping

Extensions the builder understands are shown and editable in the UI. Extensions
it does not specifically render are still **preserved** on import and written back
on export, so importing and re-exporting a questionnaire never silently drops
information.

---

Next: [Extraction (definition & StructureMap)](extraction.md).
