---
name: add-fhir-extension
description: "Step-by-step recipe to add support for a FHIR field, extension, or SDC feature to the Questionnaire Builder end to end. USE WHEN: adding a new FHIR R4 field or SDC extension (e.g. candidateExpression, isSubject, columnCount, entryFormat, sliderStepValue); wiring import → export → preview render → validation → builder UI → sample data → docs → tests for a FHIR feature. DO NOT USE FOR: fixing existing FHIR behavior, general refactors, or non-FHIR UI work."
---

# Add a FHIR extension / field end to end

Follow this checklist in order. Each layer has a canonical home in the codebase.
Confirm the extension is real (HL7 R4 or HL7/sdc FSH) before modeling it — never
invent a URL or cardinality.

## 1. Verify the spec
- Find the canonical extension URL and value type in the HL7 R4 or HL7 SDC definitions.
- Determine cardinality (0..1 vs 0..*), the value[x] type (`valueBoolean`, `positiveInt`, `Expression`, etc.), and which item types it is allowed on.

## 2. Import and 3. Export — one file
- An item extension is one class in `js/fhir/item-extensions/<name>.js` (extend `ItemExtension`, or `ExpressionExtension` / `BoundExtension`): `urls`, `read(matches, node, fhirItem)` (FHIR → node property), `write(node)` (node → extension entries), `canRead` / `canWrite` where it applies, `consumed` when only some value shapes are taken. It registers itself; add `import './<name>.js'` to `js/fhir/item-extensions/index.js` **in the order it should be written**. Import, export and the pass-through of unknown extensions all derive from the registry — do not edit `import-item.js`, `export.js` or a list of known URLs. A test fails if a file is not in `index.js`.
- An extension on an answer option (ordinal value, prefix, …) is a class in `js/fhir/item-extensions/options/` (`OptionExtension`).
- Where a FHIR version differs (R4 / R4B / R5), put it in the same class: `warning(node, version)` (said to the author) and `enforce(item, version)` (repairs the exported item). The base export (`buildFHIRObject`) stays lossless; the version's `build()` applies `enforce`.
- An R4 invariant about a field (que-3, que-5, …) is a class in `js/fhir/invariants/` (`ItemInvariant`): the export and the validator both ask it.
- Export receives plain objects in unit tests — gate on concrete properties (`node.itemType === '...'`), not on methods that only exist on live node instances.

## 4. Preview render
- Render/apply the feature in the relevant node class under `js/nodes/*.js`.
- If it introduces a validation rule, follow the two-layer preview-validation
  checklist (visual indicator in `buildControl()` + `calcFormOk()` in `js/fhir/form-checks.js`).

## 5. Validation
- If the field constrains the questionnaire, add checks in the relevant validator
  under `js/fhir/validators/`, or — for a rule the export enforces — an `ItemInvariant` / the extension's `warning()` (see steps 2–3).

## 6. Builder UI
- Add the editing control to the correct modal section (e.g. an
  `AnswerTypeSection` in `js/ui/modals/answer-type/sections/`, or a states section in `js/ui/modals/states-sections/`).
- Mandatory FHIR tooltip: set `data-tip-title`, `data-tip-body`, `data-tip-fhir`
  (exact FHIR path), `data-tip-spec` (`R4`, `SDC` or `R5`, optional ` · qualifier`) on the control.
- Use `createCustomSelect` for dropdowns; never a native `<select>`.

## 7. Sample data
- Add representative usage to an existing `sampledata/*.fhir.json` (preferred) or a
  new file. Update `sampledata/library.json` and the `sampledata/` table in
  `docs/CONTEXT.md`. A feature only in `tests/fixtures/` is not user-visible.

## 8. Docs
- `docs/FHIR-MAPPING.md`: move the field OUT of any Not Supported table INTO a
  supported table (never leave a ✅ in Not Supported).
- If tracked as a `roadmap`-labeled GitHub issue: close it (`Closes #<n>` in the PR) — the backlog lives as issues, not a file.
- `help.html`: add/update the row in the `HELP_DATA` array.
- `docs/CONTEXT.md` / `docs/context/file-manifest.md`: update file table / feature list if structure changed.

## 9. Tests
- Unit (Vitest, node env, no DOM): cover import + export round-trip and any pure logic.
- E2E (Playwright): add a spec under `tests/e2e/` using `data-testid` selectors and a
  matching fixture under `tests/fixtures/` (fixture must be valid — a `choice` item
  needs ≥1 `answerOption`).

## 10. Validate before finishing
- `npm run lint` (zero errors), `npx vitest run` (all pass).
- Run the new e2e spec on demand: `npx playwright test tests/e2e/<name>.spec.js`.
- Re-grep the Not Supported sections to confirm nothing implemented lingers there.
