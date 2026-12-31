# What's new

Notable new features and fixes, newest first. Small changes are not listed.

## 31 December 2026

- **Times, counts and patterns work in ODK and KoboToolbox**: a condition or limit that names a time (`later than 10:00`) or a date with a time now holds there; until now ODK took it as never met. Hours and minutes can be added to such answers, days and months to a date with a time (a date moved by months is a formula again when the file is loaded here), and the entries of a repeating group can be counted, all of them or those that meet a condition. A pattern that looks for a part of the answer no longer refuses answers with more text, and a yes/no answer inside a text reads `true` or `false`, as here.
- **Totals and counts of a repeating group from an XLSForm or ODM file take every entry**: two entries with the same answers were counted once. Load the file again to get the corrected formula.
- **Totals and counts made in the Expression Builder take every entry of a repeating group**: two entries with the same answers were counted once, also by "keep only values in set". "Any" and "no" element now find a question asked under an answer as well. A calculation or a condition row made earlier is corrected when you edit it in the Expression Builder; until then it stays as it is. Such a count of the answers in a repeating group is a formula in ODK too.
- **Quantities, repeated questions and read-only groups work in ODK and KoboToolbox**: a quantity is asked as a number and a unit, a question with several answers as a repeating group, and a locked group is locked there too. Conditions and calculations read them, and loaded here again each is one question, also after the file was edited. Code systems of answer options, references and web addresses are kept as well.
- **Choosing the unit of a quantity** shows the questions that depend on it at once, not only after the next answer.
- **An ODM file edited in another program keeps the rest of your form**: the file carries the original questionnaire (a checkbox when you export, on by default), so notes, groups in groups, prefixes and controls come back when you load it here, and what was edited elsewhere wins.
- **Starting values, hidden and read-only questions are kept in ODM**. A hidden question without a value is not asked in other clinical systems, and a value nobody can change is filled in there. A starting value people can change comes back when the file is loaded here.
- **Answers under a calculated question are no longer lost** when its source is cleared and typed again, or hidden and shown: they return with the value they were given for, and after an empty field only with that one: a dose does not go to another drug. What you typed, cleared or set back to the default meanwhile stays. Totals that read them are right at once.
- **Pre-filling says more about what it replaced**: a sub-answer that finds no value any more is named in the message, one typed before its question stays, and an answer that cannot be read leaves yours as it is, and the message names the question when answers sent under it were left out.
- **NOT conditions edited in the Expression Builder work**: they are now written as `(…).not()`. The older `not(…)` around a condition, which FHIRPath does not know, is still read anywhere in a condition, and corrected when the tree is applied. The result shown beside a number joined to a condition is now the one the form uses.
- The Expression Builder keeps comments in a condition, and warns about a half-filled row also when it is shown as text.
- **Several answers, "Other", repeated questions and quantities work in ODM**: other clinical systems see yes/no items, a text field for "Other", a repeating group and a number with its units, and conditions and calculations read them. Loaded here again, each is one question, with what was edited elsewhere. Code systems of answer options and references are kept too.
- A calculation with the logarithm of zero or of a negative number gives no answer, instead of `-Infinity` or `NaN`.

## 30 December 2026

- **More calculations work in ODK and KoboToolbox**: a date plus days or weeks, `upper()` and `lower()`, and scores added across questions. `sum()` over a repeating group now stays empty until something is answered, instead of showing 0.
- **Conditions and calculations work in REDCap**: Show When expressions, calculations, scores, and conditions, hidden or read-only settings of a group are now written in REDCap's own language. The import reads more of it too: `AND` mixed with `OR`, two fields compared, `datediff`, `@CALCTEXT` and `@CALCDATE`.
- **A form sent to REDCap comes back with what REDCap cannot hold**: the dictionary carries the original questionnaire (a checkbox when you export), so question ids, codes, scores and groups in groups return, and what you edited in REDCap wins. Free answers, units and validation rules now work there too, as fields beside the question.
- **Calculations and conditions in ODM are written in XPath**, so other clinical systems can read them, and scores and variables are included. Your own formula comes back when the file is loaded here again, unless the XPath was edited. Scores of answer options are kept too.
- **Validation rules, patterns and minimum lengths go to ODM** as range checks, with their messages in every language, and are read back; range checks written as formulas in other systems work here too.
- **More formulas for ODK**: absolute values, roots, logarithms, rounding down or up and the days between two dates are written to XLSForm.
- In XLSForm, a yes/no question joined to a fixed `true` or `false` in an expression no longer gives a condition that is always true.
- **Groups can be made read-only in the builder** (States → Read-only).
- A locked value that breaks a limit, length or pattern, or is required and empty, now says so.
- In an **any item** group, an optional question left empty no longer counts as the item that passes.
- **"Check my form" is closer to what a person can answer**: a read-only question with one starting value keeps it, and the dates your Show When rules and calculations name are tried.
- When a score cannot be computed because an option has no weight, the message now says so.
- When only one of a date-time answer and its limit names a time zone, the other is read as your local time.
- **Pre-filling from a server keeps your other answers**: the answer to a sub-question stays with the value it was given for, and ticked boxes and repeating entries the server says nothing about stay as they were.
- **Answers no longer get lost in repeating entries**: an entry left empty does not hide the answers of the next one, and a repeating radio question shown as an answer table exports every row.
- A Show When condition on the option `No` is no longer met by an option such as `No, never`.
- An empty row added to an answered required question is no longer an error.
- **Pre-filling joins repeating entries that match**: your other answers in such an entry stay, and when the entries cannot be matched, the message names the group that was replaced.
- The Expression Builder warns when a condition or a filter is unfinished instead of leaving it out, also when you switch to text.
- "Apply" on a condition inside NOT changes that condition only. It used to delete all the others.
- In a calculated repeating question, the answer to a sub-question stays with its value when another value goes.
- In a required repeating question, a row without a value fails the check when you typed over the computed answer to its sub-question.
- In an answer table over a value set, a code with a comma stays one answer.
- A condition with `or`, `xor` or `implies` inside a larger one keeps its parentheses in the Expression Builder.
- A copied question keeps each translation with its own text.

## 29 December 2026

- **More of your form works in ODK and KoboToolbox**: calculations, scores, conditions, constraints, initial values, variables, hidden questions, exclusive and computed options, and CQL that counts from the patient's birth date.
- **Editing an exported XLSForm no longer throws the rest away**: the file now keeps the original questionnaire by default (untick it to share the form without it), and what XLSForm cannot hold comes back wherever you edited nothing.
- **Earliest and latest dates are checked** in the preview: an answer outside them is marked, as numbers already were.
- **Scores from option weights are computed** (`weight()` in a calculation or condition; a chosen option that has a code system needs a weight of its own).
- **A read-only group locks the questions inside it** (before, they stayed editable).
- **ODM export keeps Show When rules that compare a date or a time** (before, they were left out).
- In ODM export, conditions imported from a file, Show When rules and expressions on one question are now written together.

## 25 December 2026

- **Exported XLSForm files open in ODK and KoboToolbox** even when a question name has a space or a dot, or a question has no text. Text with an apostrophe in a condition no longer breaks the file.
- **XLSForm and ODM keep the form details**, such as description, publisher and status, and read them back.
- A question with both **Show When rules and an expression** is now shown only when both hold (before, the expression was ignored).
- **Visibility expressions are exported to XLSForm** when ODK would show the question in the same cases; otherwise the export report names the question.
- The save menu item is now **Questionnaire as…**, followed by the choice of format.

## 24 December 2026

- Fixes after a full review: the **preview** keeps each answer where it belongs, and **REDCap, XLSForm and ODM** keep more of your conditions, formulas, names and cells.
- Security fixes: loaded rich text and formula-like cells in a REDCap export are made harmless.
- Two changes you may notice: a new question ID applies when you leave the field, and arithmetic on a text answer is now reported as an error.

## 23 December 2026

- Fixes after a full review: loading and saving **FHIR** keeps your content, and undo, autosave and cloud save no longer lose work.
- Security fixes: a crafted link can no longer sign you into someone else's account, and tokens and keys stay with their own server. Sign-in lets you pick the GitHub account.
- XLSForm and ODM export can **keep the original questionnaire inside the file**, so that loading an unedited file gives it back whole.
- **REDCap** field notes and the action tags `@HIDDEN`, `@READONLY`, `@DEFAULT`, `@TODAY` and `@CHARLIMIT`, and **ODM** help texts and question codes, are read and written.
- The **number of entries** of a repeating group can be calculated.

## 22 December 2026

- **XLSForm** import and export understand much more: pictures, sound and video, filtered choices, translations, date arithmetic, conditional required and read-only.
- **Read-only when**: a question can be locked by a condition.
- Messages of validation rules can be **translated**.
- **Repeating groups**: a condition or a rule reads the answers of its own entry.

## 21 December 2026

- **Import and export XLSForm** (ODK and KoboToolbox) workbooks.

## 18 December 2026

- A calculated or initial value that **fails** is now shown on the form.

## 9 December 2026

- A new **elements where…** block in the expression builder.

## 7 December 2026

- **Form Check** got a Structure tab, a round-trip check and item rules for each FHIR version.

## 26 November 2026

- A new **[Form Check](https://fhirbuilder.com/questionnaire-check.html)** page checks any Questionnaire: it looks for results no answers can produce, and compares an edited form with a saved reference.

## 25 November 2026

- **Check my form** in the builder tries generated answers on every calculation and lists results that no answers can produce, with a report to print or save as CSV.

## 24 November 2026

- **Repeat over answers** in the expression builder: count, list or join the answers of a repeating question.

## 16 November 2026

- The **visual expression builder** opens many more formulas as blocks, including every calculation shipped with the builder.

## 13 November 2026

- New screening **[templates](https://fhirbuilder.com/templates.html)** (PC-PTSD-5, GDS-15, ASQ), and a link from a template page that opens it in the builder.

## 6 November 2026

- More **scale templates** (Glasgow, Apgar, qSOFA, CHA2DS2-VASc, Charlson), template categories and a page for each template.

## 5 November 2026

- **Templates** for clinical scales and calculators, and a public **[calculation gallery](https://fhirbuilder.com/gallery.html)** with sources.
