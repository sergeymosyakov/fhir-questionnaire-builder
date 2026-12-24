# QuestionnaireRenderer — embeddable FHIR form widget

The **right-hand runtime** of the FHIR Questionnaire Builder, packaged as a
self-contained, embeddable widget. Drop a FHIR R4 `Questionnaire` into any web
page and get a live, fillable form that runs the SDC logic (enableWhen,
`calculatedExpression`, constraints, validation) and returns a valid
`QuestionnaireResponse` — **no builder shell, no iframe, no framework**.

- **In-page & multi-instance** — put several forms on one page; each keeps its
  own answers, calculations and validation state with zero cross-talk.
- **Vanilla ES module** — no React/Vue/Angular required. Works with any stack.
- **Host-driven UI** — the widget has no menus; you turn features on through
  `config` and drive it through a small public API.

---

## Table of contents

- [Install](#install)
- [Quick start](#quick-start)
- [Configuration](#configuration)
- [Public API](#public-api)
- [Events](#events)
- [Example: custom “Export FHIR R4” button](#example-custom-export-fhir-r4-button)
- [Preview modes](#preview-modes)
- [Multiple isolated widgets](#multiple-isolated-widgets)
- [Styling](#styling)
- [Browser support & dependencies](#browser-support--dependencies)

---

## Install

### Libraries your page loads

The widget uses three libraries from your page. Without fhirpath, calculations and
FHIRPath rules (conditions, initial values, constraints) do not run, and a broken
constraint passes; without DOMPurify (and marked), rich text is shown as
plain text. These are the copies the widget is tested with:

```html
<script src="https://cdn.jsdelivr.net/gh/sergeymosyakov/fhir-questionnaire-builder@widget-v1.0.19/lib/fhirpath.min.js"></script>
<script src="https://cdn.jsdelivr.net/gh/sergeymosyakov/fhir-questionnaire-builder@widget-v1.0.19/lib/fhirpath.r4.min.js"></script>
<script src="https://cdn.jsdelivr.net/gh/sergeymosyakov/fhir-questionnaire-builder@widget-v1.0.19/lib/dompurify.min.js"></script>
<script src="https://cdn.jsdelivr.net/gh/sergeymosyakov/fhir-questionnaire-builder@widget-v1.0.19/lib/marked.min.js"></script>
```

### Fastest: CDN (no install, no auth)

Load it straight from [jsDelivr](https://www.jsdelivr.com/), which serves
the published npm package, pinned to a version — nothing to download, no install,
no token:

```html
<link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/@sergeymosyakov/questionnaire-widget@1.0.19/questionnaire-widget.css">
<script type="module">
  import { QuestionnaireRenderer } from 'https://cdn.jsdelivr.net/npm/@sergeymosyakov/questionnaire-widget@1.0.19/questionnaire-widget.js';
  // …
</script>
```

Or the classic global build (`window.FhirQuestionnaireWidget`):

```html
<script src="https://cdn.jsdelivr.net/npm/@sergeymosyakov/questionnaire-widget@1.0.19/questionnaire-widget.global.js"></script>
```

> Pin to a specific version (the latest is `1.0.19`; see the [Releases](https://github.com/sergeymosyakov/fhir-questionnaire-builder/releases) page) for stability; jsDelivr caches immutably. These are the same files as in the GitHub Release (the repository does not keep built bundles, so do not load them through `cdn.jsdelivr.net/gh/…`; existing tags carry an old copy).

> **Size:** the bundle is about 4 MB, because the CQL engine used for `text/cql-identifier` initial values is inlined (the build does not split code). It is a single file you load once, and browsers cache it.

### Download the release bundle

Grab the files from the
[**GitHub Releases**](https://github.com/sergeymosyakov/fhir-questionnaire-builder/releases)
page and self-host them. Each release contains:

| File | Use it when… |
|------|--------------|
| `questionnaire-widget.js` | You use ES modules (`import`). **Recommended.** |
| `questionnaire-widget.global.js` | You want a classic `<script>` global (`window.FhirQuestionnaireWidget`). |
| `questionnaire-widget.css` | Always — the widget’s styles. |

Verify the download with the `SHA256SUMS.txt` published alongside the assets.

```html
<!-- and the library scripts: see "Libraries your page loads" -->
<link rel="stylesheet" href="questionnaire-widget.css">
<script type="module">
  import { QuestionnaireRenderer } from './questionnaire-widget.js';
  // …
</script>
```

### npm (optional, for bundler projects)

Published to npm with each widget release (the GitHub Release is the primary channel), so bundler users (React / Vite / webpack) can:

```bash
npm install @sergeymosyakov/questionnaire-widget
```
```js
// your page also provides the libraries: see "Libraries your page loads"
import { QuestionnaireRenderer } from '@sergeymosyakov/questionnaire-widget';
import '@sergeymosyakov/questionnaire-widget/css';
```

> npm publishing uses [Trusted Publishing](https://docs.npmjs.com/trusted-publishers)
> (OIDC from GitHub Actions — no token/secret involved); the CDN and Release
> above need no install and no auth and remain the primary channels.

Or build it yourself from source:

```bash
npm install
npm run build:widget       # → dist/questionnaire-widget.{js,global.js,css}
```

### NuGet (for .NET web apps)

For Blazor, Razor Pages, or MVC apps that want the widget's static JS/CSS
assets without touching npm:

```bash
dotnet add package FhirQuestionnaireWidget
```

Reference it from a Razor/HTML page — the assets are served under
`_content/FhirQuestionnaireWidget/`:

```html
<!-- and the library scripts: see "Libraries your page loads" -->
<link rel="stylesheet" href="_content/FhirQuestionnaireWidget/questionnaire-widget.css">
<script type="module">
  import { QuestionnaireRenderer } from '/_content/FhirQuestionnaireWidget/questionnaire-widget.js';
  // …
</script>
```

> Same publishing model as npm above — [NuGet Trusted Publishing](https://learn.microsoft.com/nuget/nuget-org/trusted-publishing)
> (OIDC from GitHub Actions, no token/secret). It's a static-asset-only
> package — no C# API surface, just the built widget files.

---

## Quick start

```html
<!-- and the library scripts: see "Libraries your page loads" -->
<link rel="stylesheet" href="questionnaire-widget.css">
<div id="form"></div>

<script type="module">
  import { QuestionnaireRenderer } from './questionnaire-widget.js';

  const questionnaire = await (await fetch('my-questionnaire.json')).json();

  const widget = new QuestionnaireRenderer(document.getElementById('form'), {
    questionnaire,
    config: { previewMode: 'patient', validation: true },
  });

  widget.on('response-changed', qr => console.log('answers now:', qr));
</script>
```

That renders the questionnaire as a patient-facing form with a live PASS/FAIL
validation badge.

---

## Configuration

`new QuestionnaireRenderer(mountEl, { questionnaire, response?, config? })`

| Argument | Type | Description |
|----------|------|-------------|
| `mountEl` | `HTMLElement` | The container the form is rendered into (its contents are replaced). |
| `questionnaire` | `object` | FHIR R4 `Questionnaire` JSON. **Required.** |
| `response` | `object` | Optional `QuestionnaireResponse` to pre-fill answers. |
| `config` | `object` | Options below. Everything is **off unless you opt in**. |

### `config` options

| Option | Type | Default | What it does |
|--------|------|---------|--------------|
| `previewMode` | `'patient' \| 'preview' \| 'json'` | `'patient'` | Form view (see [Preview modes](#preview-modes)). |
| `search` | `boolean` | `false` | A search box that highlights matching rows (or JSON). |
| `validation` | `boolean` | `false` | Live **PASS / FAIL** badge + dropdown of items still needing attention; clicking one scrolls to it. |
| `explain` | `boolean` | `false` | Makes calculated values and FHIRPath/`enableWhen` conditions clickable to open an **Explain** popup showing *why* a value or visibility rule evaluates the way it does. |
| `tooltips` | `boolean` | `false` | Rich hover tooltips describing each field and its FHIR mapping. |
| `navButton` | `boolean` | `false` | A “go to builder node” arrow on each row (only meaningful when a builder is present). |
| `viewPrefs` | `object` | `{}` | Design-view toggles: `{ showLinkId, showPrefix, showBadges, showHiddenItems }`. |
| `language` | `string` | `''` | Show a translated language if the questionnaire carries translations (`''` = source). |
| `fhirBaseUrl` | `string` | — | FHIR base server for reference search, server-side `$populate`, and `populate()`/`structureMapPopulate()` below. |
| `getAuthToken` | `() => string \| Promise<string>` | — | Returns a Bearer token for `fhirBaseUrl` requests (your host's own auth — e.g. you're already logged into the FHIR server in your own app). The widget **never** runs its own OAuth login popup; without this, requests go out with no `Authorization` header (fine for public/CORS-open test servers). Independent per instance. |
| `corsProxy` | `string` | — | CORS proxy for the FHIR/terminology requests. |
| `terminology` | `object` | — | This widget's own terminology server for external `answerValueSet` expansion: `{ server, corsProxy, nlmApiBase }`. Independent per instance — two widgets on the same page can point to two different terminology servers. Falls back to the public HL7 server (`tx.fhir.org/r4`) when omitted. |
| `onProgress` | `(msg\|null) => void` | — | Called with a message while long operations run, `null` when done. |

---

## Public API

```js
widget.getResponse();          // → current answers as a FHIR QuestionnaireResponse
widget.setResponse(qr);        // load answers from a QuestionnaireResponse
widget.setLanguage('es');      // switch active language ('' = source)
widget.setConfig({ language: 'es' });    // runtime config — only `language` takes effect
widget.populate('Patient/123');            // SDC $populate against config.fhirBaseUrl
widget.structureMapPopulate('Patient/123'); // run the Questionnaire's sourceStructureMap against a fetched resource
widget.on(event, cb);          // subscribe (returns the widget)
widget.off(event, cb);         // unsubscribe
widget.destroy();              // remove the widget and free all listeners
```

`populate()`/`structureMapPopulate()` merge the resulting answers in place and
emit `info` on success or `error` on failure (see [Events](#events)) — nothing
is shown on the page unless you subscribe.

`getResponse()` always returns a fresh, valid FHIR R4 `QuestionnaireResponse`
built from the current answers — this is your integration point for saving,
submitting, or exporting.

> **Note:** the chrome flags (`search`, `validation`, `explain`, `tooltips`,
> `navButton`) are **construction-time** — set them in the initial `config`.
> `setConfig()` only applies `language` at runtime; to change chrome, `destroy()`
> and create a new instance.

---

## Events

Subscribe with `widget.on(name, cb)`:

| Event | Payload | Fires when |
|-------|---------|-----------|
| `ready` | — | The widget has mounted and rendered the first time. |
| `response-changed` | `QuestionnaireResponse` | Any answer changes. |
| `language-changed` | `string` (lang) | The active language changes. |
| `render` | — | The form re-renders. |
| `info` | `string` | `populate()`/`structureMapPopulate()` succeeded. |
| `error` | `string` | `populate()`/`structureMapPopulate()` failed (e.g. `fhirBaseUrl` not set), the preview could not be built or rendered, or the `questionnaire` passed to the constructor could not be loaded, as when `setResponse()` or the `response` option gets a response that cannot be read (for the constructor the event fires after the constructor returns, so register the listener right after `new QuestionnaireRenderer(…)`). Nothing is shown for a populate failure unless you listen; a load failure also shows the loader's own error dialog on the page, as before. |

---

## Example: custom “Export FHIR R4” button

The widget deliberately ships **no toolbar**. To let a user export their answers,
add your own button on the host page and call `getResponse()` — the returned
object is a ready-to-save FHIR R4 `QuestionnaireResponse`:

```html
<div id="form"></div>
<button id="export">Export FHIR R4</button>

<script type="module">
  import { QuestionnaireRenderer } from './questionnaire-widget.js';

  const questionnaire = await (await fetch('my-questionnaire.json')).json();
  const widget = new QuestionnaireRenderer(document.getElementById('form'), {
    questionnaire,
    config: { previewMode: 'patient', validation: true },
  });

  document.getElementById('export').addEventListener('click', () => {
    const qr = widget.getResponse();               // ← ask the widget for answers
    const blob = new Blob([JSON.stringify(qr, null, 2)], { type: 'application/fhir+json' });
    const url = URL.createObjectURL(blob);
    const a = Object.assign(document.createElement('a'), {
      href: url, download: 'questionnaire-response.json',
    });
    a.click();
    URL.revokeObjectURL(url);
  });
</script>
```

A working version of this button is in the [live demo](https://fhirbuilder.com/widget-demo.html).

---

## Preview modes

`config.previewMode` picks how the form looks:

- **`patient`** — the clean, fillable form a respondent sees.
- **`preview`** — the design view with link IDs, prefixes and status badges.
- **`json`** — the live `QuestionnaireResponse` / `Questionnaire` JSON.

---

## Multiple isolated widgets

Each widget runs on its **own event channel and its own answer store**, so two
forms on the same page never affect each other:

```js
const a = new QuestionnaireRenderer(elA, { questionnaire: qA });
const b = new QuestionnaireRenderer(elB, { questionnaire: qB });
// answering a never touches b
```

See the [live demo](https://fhirbuilder.com/widget-demo.html) for a three-widget page (one per
preview mode) over the same questionnaire.

---

## Styling

Link `questionnaire-widget.css` once. It carries the widget’s design tokens and
all preview/control/modal styles, scoped so they don’t leak into your page’s
layout (no global `body`/reset rules). Override the CSS custom properties on a
wrapping element to re-theme (e.g. `--c-primary`, `--c-border`, `--c-surface`).

---

## Browser support & dependencies

- Modern evergreen browsers (ES2020 modules).
- The bundles do **not** contain FHIRPath, DOMPurify or marked: your page loads them
  as `<script>` tags before the widget (see [Libraries your page loads](#libraries-your-page-loads)).
  The CQL engine is included.
- No network calls unless you set `fhirBaseUrl` (reference search / `$populate`)
  or use terminology expansion.
