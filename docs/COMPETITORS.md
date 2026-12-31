# Honest Competitive Comparison

> A deliberately unvarnished assessment of where this builder stands against
> other FHIR Questionnaire / SDC tools. Written to expose gaps, not to market.
> If something here reads as a weakness — it is one. Last reviewed: August 2026.

This is a **zero-backend, single-page browser tool** served as static files
(GitHub Pages). That framing matters: several "competitors" below are full
healthcare platforms with a FHIR store, auth, and server-side operations. We do
not compete with them on that axis and never will. The fair comparison is
"browser-based questionnaire authoring + a live SDC runtime."

---

## The field

| Tool | Type | License | Backend |
|---|---|---|---|
| **This builder** | Standalone SPA builder + live runtime | Source-available, non-commercial | None (static) |
| **NLM LHC-Forms Form Builder** | Standalone SPA builder | Open source (public domain) | None (static) |
| **CSIRO Smart Forms** | SPA renderer + authoring | Apache-2.0 | Optional FHIR server |
| **Aidbox Forms** (Health Samurai) | Commercial platform module | Proprietary | Aidbox FHIR server |
| **Medplum** | Open-core platform | Apache-2.0 / commercial | Medplum server |
| **Firely** ecosystem | SDK + server tooling | Proprietary / OSS mix | Vonk/Firely server |

The only true apples-to-apples peers are **LHC-Forms** and **Smart Forms**.
Aidbox / Medplum / Firely are platforms; comparing the whole platform to a
single SPA is unfair to both sides, so those rows below focus only on the
authoring/runtime slice.

---

## Where we are genuinely competitive

| Area | Honest status |
|---|---|
| Field-mapping coverage | On par with LHC-Forms for R4 Questionnaire fields and common SDC extensions, including dynamic `answerExpression` / `candidateExpression`, `isSubject`, and `choiceColumn` / `columnCount`. |
| Round-trip transparency | **Better than most.** Every import↔export mapping is documented and silent data loss is explicitly flagged (`docs/FHIR-MAPPING.md`). Few tools publish this. |
| Live SDC runtime | Real client-side FHIRPath: `enableWhen` / `enableWhenExpression`, `calculatedExpression`, `initialExpression` chains evaluate against an injected Patient. Comparable to Smart Forms. |
| Multi-version support | STU3→R4 normalization on import; R5-only fields downgraded to private extensions on R4/R4B export with lossless re-import. Engineering-solid. |
| Logic testing UX | Patient-context presets to drive expressions, undo/redo, autosave, drag-and-drop, cloud persistence, and a Simple/Advanced view mode that hides FHIR plumbing for faster authoring. This is our strongest differentiator over LHC-Forms. |
| Visual expression authoring | Build `enableWhen` / `calculatedExpression` / `initialExpression` and collection pipelines (`descendants().where(linkId=…).answer…where($this in (…)).join(…)`) visually — condition trees, arithmetic chains (with one level of parenthesized grouping and a final round/abs/ceiling/floor/truncate wrapper), and answer→value pipelines — with **two-way** parsing (existing FHIRPath re-opens as editable blocks) and type-aware comparators. LHC-Forms and Smart Forms require hand-writing FHIRPath; few browser tools offer a visual FHIRPath builder. |
| Embeddable renderer widget | The live runtime ships as a standalone `QuestionnaireRenderer` — a **framework-agnostic vanilla ES module + IIFE global** (downloadable GitHub Release, npm package, and a NuGet static-asset package for .NET/Blazor apps), drop-in with a `<script>`/`import`, **multiple isolated instances per page**, no iframe, driven by config + a small API. Smart Forms (React) and LHC-Forms (Angular/web-component) also offer embeddable renderers, so this is **parity on the capability** — our differentiator is a **zero-framework, zero-dependency** drop-in for teams not standardized on a specific stack. |
| Validation | HAPI `$validate` integration plus formal R4 invariants and cross-field semantic warnings. |
| Client-side transform/logic engines | Both directions of StructureMap execution (`targetStructureMap` extraction, `sourceStructureMap` population — real FML via `fhir-structuremap-js`) and CQL execution (`text/cql-identifier` initialExpression via a `cqf-library`'s embedded ELM, using `cql-execution`/`cql-exec-fhir`) run entirely client-side, no server. Rare among browser-only tools — most either skip StructureMap/CQL entirely or require a server-side engine. |

## Where we are at parity (with caveats)

| Area | Honest status |
|---|---|
| `$populate` | Implemented, but **requires an external SDC-capable server** (e.g. Matchbox). Cannot be exercised without one. Aidbox does this natively. |
| Definition-based extraction | Implemented **client-side** for `item.definition` + `definitionExtract`, incl. repeating field values → arrays and repeating group instances → multiple resources. Not a StructureMap-based extraction engine, and no profile-typed value coercion. |
| `item.definition` resolution | Implemented **client-side**: "Resolve from profile" in Item Properties loads an uploaded StructureDefinition and auto-fills `text`, `type`, and value constraints for the referenced element. Profile must be supplied (upload) — no auto-fetch/registry resolution. |
| Reference resolution | Resource-type dropdown + id input + live FHIR server search (when a base server is configured). **Client-side type validation**: a reference answer whose resource type differs from the item's allowed type fails preview validation with an inline error. No instance-level profile conformance (needs the target resource from a server). |
| Terminology binding | `answerValueSet` expansion works against a configured tx server; falls back to built-in lists. Fine for demos, limited in practice. |

## Where we are honestly behind

| Gap | Who does it better | Why it matters |
|---|---|---|
| **CQL execution — external Library resolution** (`cqf-library` pointing at a live FHIR server, not a `#contained` resource) | Any CQL/ELM-capable engine (CQF Ruler, cql-engine, Firely .NET) | A `#contained` `Library` with embedded precompiled ELM *is* executed client-side (`cql-execution` + `cql-exec-fhir`) — see [FHIR-MAPPING.md](FHIR-MAPPING.md). External absolute canonical `Library` URLs (e.g. the real WHO SMART Guidelines EmCare/IMCI library) and VSAC-backed terminology CQL are not yet resolved. |
| **Licensed terminology** (LOINC, SNOMED CT) | Any platform with a real tx server | Public HAPI doesn't load these, so validation of coded answers is partial. |
| **Persistence / API / auth as a product** | Aidbox, Medplum, Firely | We have Supabase-backed cloud save, but we are not a FHIR store and have no server API. |
| **Renderer maturity / accessibility audit** | LHC-Forms (battle-tested at NIH scale) | Their renderer has years of production hardening and formal a11y review. Ours now has a broad in-house a11y pass — accessible names on all controls, AA contrast, modal focus-trap/return, keyboard-operable dropdowns and builder tree, ARIA roles, and `aria-live` validation announcements (all e2e-guarded) — but still lacks a formal external a11y audit and production hardening. |
| **Ecosystem / adoption** | LHC-Forms, Medplum | Reference implementations with large user bases, integrations, and community. We are an early-stage prototype. |

---

## Brutally honest summary

- As a **free, browser-only FHIR questionnaire builder + tester with trustworthy
  export**, this is competitive today and arguably ahead of LHC-Forms on UX
  (including visual, two-way FHIRPath expression authoring).
- It is **not** an industrial SDC engine: no external-canonical `StructureMap`/
  `Library` resolution, no profile resolution, no licensed terminology, no server.
- It is **not** a platform and should not be evaluated against Aidbox / Medplum /
  Firely as if it were one.
- It is an **early-stage prototype** by adoption and hardening, regardless of
  feature breadth. Feature count ≠ production maturity.

**The two things that would move us from "good prototype" to "industrial-grade":**
resolving external canonical resources (StructureMap/Library) from a live FHIR
server, and integration with a real (licensed) terminology server. Everything
else is polish.
