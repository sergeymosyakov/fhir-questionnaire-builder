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
  (`[field] <> ''` / `[field] = ''`) and a single ticked checkbox option (`[field(3)] = '1'`).
- **Calculated fields** → FHIRPath `calculatedExpression` where the formula can be
  translated.
- **Section headers** → groups inside the form. As in REDCap, a header sits on the
  first field of a section and covers the fields after it until the next header.
- **Date limits** (minimum / maximum of a date field) → date limits on the item.

The file is checked as it loads, and any rows that can't be represented are
reported so you know what to review.

## Exporting to a REDCap Data Dictionary

Open **Save ▾**, choose the export format **REDCap CSV — Data Dictionary (.csv)**,
and download. Before the file is produced, a **compatibility report** runs and
warns about anything in the FHIR questionnaire that REDCap cannot represent
exactly — so you can decide whether to adjust the form or accept the loss.

What you change in the builder is what gets exported: an imported condition, formula,
form or section name is written back as it was only while it is unchanged. A calculation
or condition you write in the builder that has no REDCap form is named in the report (a
FHIRPath formula is written as it is, and REDCap cannot run it). The report also names
the settings the Data Dictionary export does not write, such as hidden and read-only
flags, initial values, length and pattern limits, and the show condition of a group.

## Round-tripping

To make REDCap ↔ FHIR conversions reversible, the converter stores REDCap-specific
details that have no FHIR equivalent in private extensions (under a
`fhir-qb.app/redcap/` namespace). Because of differences between the two formats,
treat a round-trip as **high-fidelity but not always byte-identical** — the
compatibility report tells you where the two models diverge.

---

Next: [Cloud save & sharing](cloud-save.md).
