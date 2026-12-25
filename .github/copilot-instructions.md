# GitHub Copilot Instructions for FHIR Questionnaire Builder

> **Critical workflow rules for AI agents working on this codebase.**  
> Full architecture docs: `docs/CONTEXT.md`, `docs/FHIR-MAPPING.md`. Feature backlog: [GitHub issues labeled `roadmap`](https://github.com/sergeymosyakov/fhir-questionnaire-builder/issues?q=is%3Aissue+is%3Aopen+label%3Aroadmap) (not a file).

---

## 🚨 THE MUST — highest priority, no exceptions

0. **Announce every step — wait for yes/no.** Before any action (edit, run, push, read, create) output:
   > **Plan:** [numbered list of all steps you intend to take]
   
   Then **STOP** and wait for explicit "да" / "yes" / "go". Only after confirmation — execute step 1. If more steps remain — stop again after each one and wait. Do NOT chain actions silently. Do NOT proceed on assumption of approval.
1. **Stop and ask after one failed attempt.** If a bug or issue is not resolved on the first real attempt — STOP immediately. Ask the user to reproduce manually and provide more details. Do NOT keep iterating or running more diagnostics.
   **STOP command is absolute.** If the user writes "стоп", "stop", "стоять", "прекрати", "остановись", "стой" — immediately stop ALL actions, output one sentence max, and wait. No explanations, no tool calls, no "I'll just quickly check one more thing". Zero tolerance.
2. **Never guess. Never infer. Ask.** If any detail is unclear or missing — stop and ask exactly what information is needed. Do not proceed on assumptions.
3. **FHIR support ⇄ docs must stay in sync.** Implemented FHIR fields are removed from the Not Supported tables in `docs/FHIR-MAPPING.md`; any matching `roadmap`-labeled GitHub issue is closed; `help.html` and `sampledata/` are updated; every FHIR-mapped control carries the four `data-tip-*` attributes. Full details in [instructions/fhir.instructions.md](instructions/fhir.instructions.md).

---

## ⚠️ WORKFLOW RULES — MANDATORY

1. **git commit/push only on explicit user instruction.** Never automatically.
   - `commit` and `push` are **two separate operations** — each requires explicit permission.
   - **Neither commit nor push is EVER included in a proposed plan automatically.** Do not commit or push until the user explicitly says so ("да", "камить", "пушай", "commit", "push", etc.).
   - "commit and push" / "пушай" = permission for both in one step.
   - "move / create / fix" without explicit commit/push instruction = only edit files, do NOT commit or push.
   - **PRs default to squash auto-merge** (`gh pr create` then `gh pr merge <branch> --squash --auto`), unless the change is large/needs manual review (say so explicitly when skipping auto-merge, e.g. a big feature branch). After a PR merges, delete the branch both locally and on origin (`git branch -d`, `git push origin --delete`) — don't leave merged branches lying around.
2. **Before every push** — announce "I'm about to push, running pre-push checklist first", then: run `npm run lint` (must pass, zero errors); run `npx vitest run` (must pass); update relevant `docs/` files: `docs/CONTEXT.md` + `docs/context/file-manifest.md` (file table) + `docs/context/ux-features.md` (UX features) + architecture sections, `docs/FHIR-MAPPING.md` (if FHIR mapping changed); close or open GitHub issues labeled `roadmap` (if features completed or new features planned) — the backlog lives as issues, not a file. `README.md` — only update for major changes (running instructions, sample data list, tech stack summary). **E2E (Playwright) tests are on-demand only** — run only when the user explicitly asks ("run e2e"). Do NOT run playwright as part of the default pre-push checklist.
3. **English only** — all code comments, doc strings, commit messages, CONTEXT.md, README.md, any in-repo text, **and all UI labels, button text, and tooltip text in HTML and JS** must be in English. No Russian anywhere in the codebase.
4. **Every new feature ships with tests + sample coverage.** For any new user-facing functionality: (a) add **e2e (Playwright)** coverage under `tests/e2e/` proving the feature works end-to-end (plus unit tests for any pure logic); (b) if the feature is data-driven (FHIR field/extension, item type, control), either **add a new `sampledata/` file or extend an existing one** so the feature is visible to users, and keep `sampledata/library.json` + docs in sync. A feature that exists only in `tests/fixtures/` is not considered shipped.
5. **New rules go into the repo, not just memory** — whenever a new rule is established (in conversation, from a bug, from a lesson learned), add it immediately to the correct customization file (see layout below), without asking. Do not store rules only in local memory.
6. **Always run tests in an observable way — never blind-buffer.** Any test run (Vitest or Playwright), especially long ones, must be launched so their live state can be inspected at any moment. Do NOT pipe the command through `tail`/`head`/`grep` (that hides all output until the process ends and makes progress invisible). Instead stream output live (plain `npx vitest run` / `npx playwright test`) or tee it to a log file that can be read mid-run (e.g. `npx playwright test 2>&1 | tee /tmp/e2e.log`). Then filter the saved log afterwards if a summary is needed.
7. **Lean comments & commits — essence only.** Comments: one-line file/class headers, comment only the non-obvious _why_; no big JSDoc blocks or multi-paragraph history/phase narration; don't restate what the code obviously does. Commit messages follow the same discipline: subject + short essence-only bullets (why/what in a few words), no essays, no restating the diff. Keep rationale in memory, not the file/commit body. (Code-comment specifics live in [instructions/js-architecture.instructions.md](instructions/js-architecture.instructions.md).)
8. **GitHub Actions: SHA-pin every third-party action.** All `uses:` references in `.github/workflows/*.yml` are pinned to a full commit SHA with a `# vX.Y.Z` comment (resolve via `gh api repos/OWNER/REPO/git/ref/tags/vX`), never a floating tag (`@v5`, `@v4`). See [skills/github-actions-hardening/SKILL.md](skills/github-actions-hardening/SKILL.md). Also: this account maintains multiple repos (fhir-qb, fhir-structuremap-js, ...) — keep CI/release conventions identical across them where reasonable; flag and ask before letting them diverge.
9. **Companion-library gaps fixed upstream, not worked around.** `fhir-structuremap-js` (and any other sibling library this repo consumes) is maintained by this same account. If it's missing a capability or is awkward to integrate, the fix goes into that library's own repo — add the missing feature there, release a new version, then consume that version here. Do not patch around a library gap locally (vendoring a fork, monkey-patching its output, duplicating its logic in `js/`).
10. **Independent review before every PR.** After lint and tests (rule 2) and before `gh pr create`, a separate read-only agent that has not seen your reasoning reviews the diff against the repo rules (give it the diff and the areas to check, not your conclusion). Announce it in the plan; passing it grants no commit/push/PR permission (rule 1). Verify findings, fix the real ones, and re-review after any logic change. Applies to every PR, including docs. If no agent tool is available, ask the user.
11. **The CORS proxy is asked about.** A change that touches it (`scripts/cors-proxy.worker.js`, `scripts/cors-proxy-rules.js`, `wrangler.toml`, `deploy-cors-proxy.yml`) is put to the user before it is merged, and auto-merge is not enabled on it until the user says yes: merging a change to the worker, its rules or `wrangler.toml` starts a deploy, and the workflow file decides how deploys run. An agent never approves a deploy, and does not start one by hand (not even to check the secrets) unless the user asks.

12. **"What's new" is kept current.** A PR with a feature or fix that users notice adds it to `docs-site/whats-new.md` in plain words, under its date, newest on top, and runs `npm run docs:guide`. Internal changes are left out.

---

## 🗂️ Customization layout

Domain rules live in scoped instruction files (auto-loaded by their `applyTo` glob) and on-demand skills. These files are authoritative — when a domain rule changes, edit the file below, not this one.

| File | Scope (`applyTo`) | Contains |
|------|-------------------|----------|
| [instructions/js-architecture.instructions.md](instructions/js-architecture.instructions.md) | `js/**` | OOP/DI/DRY, event-driven comms (AppEvents/EventState/detail-less/no-tick), `app.js` composition root, 500-line & UI-behavior-class rules, no inline styles, custom-select, tooltips, `innerHTML`/URL security, toasts, textarea rows |
| [instructions/fhir.instructions.md](instructions/fhir.instructions.md) | `js/**`, `docs/**`, `help.html`, `sampledata/**` | Mandatory FHIR tooltips, implemented→remove-from-Not-Supported/ROADMAP, `help.html` sync, sample-data requirement, two-layer preview validation |
| [instructions/unit-tests.instructions.md](instructions/unit-tests.instructions.md) | `tests/**/*.test.js` | No wall-clock assertions (per-test timeout, scaling ratio), the 60 s global timeout, split slow tests |
| [instructions/e2e.instructions.md](instructions/e2e.instructions.md) | `tests/e2e/**` | `data-testid` selector policy, flaky-test patterns, fixture validity, no silent workarounds |
| [skills/add-fhir-extension/SKILL.md](skills/add-fhir-extension/SKILL.md) | on-demand | End-to-end recipe for adding a FHIR field/extension/SDC feature |
| [skills/feature-workflow/SKILL.md](skills/feature-workflow/SKILL.md) | on-demand | Standard issue → branch → implement/validate → commit → push → PR-with-auto-merge → close-out flow for any feature/fix |
| [skills/security-review/SKILL.md](skills/security-review/SKILL.md) | on-demand | AI-reasoned OWASP-style codebase security scan (injection, secrets, access control, crypto, deps) — report only, no auto-applied patches |
| [skills/github-actions-hardening/SKILL.md](skills/github-actions-hardening/SKILL.md) | on-demand | Security review for `.github/workflows/*.yml` — script injection, privileged triggers, action pinning, token scopes — report only |
| [skills/release-widget/SKILL.md](skills/release-widget/SKILL.md) | on-demand | Recipe for releasing the embeddable QuestionnaireRenderer widget (GitHub Release + npm + NuGet) via `release-widget.yml`: hand-written release notes first (`docs/releases/widget/<semver>.md`, required by the workflow), incl. NuGet-only recovery mode |

---

## Project Context

- **Tech stack**: Vanilla JS ES Modules, event-driven reactivity (`AppEvents` custom events), FHIRPath, Playwright e2e + Vitest unit tests
- **Architecture**: OOP node rendering (BaseNode → GroupNode/ItemNode), modal registry pattern, dependency injection via `_rc` context (`js/preview/render-ctx.js`)
- **app.js is a pure composition root** — allowed: creating singletons with data-DI (`questDoc`, `answerStore`), dispatching `APP_CONTEXT_READY`, `storage.register()`. Forbidden: DOM queries (`getElementById`/`querySelector`), callbacks in constructors (`onEdit`, `getFhirTarget`, `shouldValidate`), passing DOM elements to constructors, two-step init (`new Foo().init()`). Classes self-find their mount points via `document.querySelector('[data-mount="name"]')` in their own constructor.
- **Ownership exception** — a class that *owns* sub-components may instantiate them directly (e.g. `BuilderPanel` creates `RenumberControl`; `QuestionnaireLoader` uses `loadConfirmModal`). Only `app.js` must not know about sub-component internals.
- **Deployment**: GitHub Pages, CI runs tests on every push
- **Main files**: `js/app.js` (entry/composition root), `js/fhir/quest-document.js` + `js/answer-store.js` (data model), `js/fhir/form-checks.js` (`calcFormOk`), `js/builder/index.js` (left panel), `js/preview-form.js` (right panel), `js/nodes/*.js` (preview rendering)

See `docs/CONTEXT.md` for full file manifest, architecture diagrams, and UX feature list.
