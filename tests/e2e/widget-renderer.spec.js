// ── E2E: embeddable QuestionnaireRenderer widget ──────────────────────────────
// Proves the headless renderer (Core session + widget-mode PreviewForm) mounts a
// questionnaire into a plain element, reflects answers, and exposes getResponse().
// Uses widget-demo.html (raw-ESM dogfood: annual-health-check in patient mode).
//
// Run: npx playwright test tests/e2e/widget-renderer.spec.js
//
// ── data-testid registry ──────────────────────────────────────────────────────
//   widget-mount         the element the widget renders into (widget-demo.html)
// The widget has no builder UI: its rendered rows ([data-preview-id]) and window.__widget are the sanctioned preview/runtime exception.
// ─────────────────────────────────────────────────────────────────────────────

import { test, expect } from '@playwright/test';

const DEMO = '/widget-demo.html';

test.describe('QuestionnaireRenderer widget', () => {
  test('renders an imported questionnaire into a headless mount', async ({ page }) => {
    await page.goto(DEMO);
    const mount = page.getByTestId('widget-mount');
    await expect(mount.locator('[data-preview-id]').first()).toBeVisible({ timeout: 10_000 });
    // The annual health check has many items → several rendered rows.
    await expect.poll(() => mount.locator('[data-preview-id]').count()).toBeGreaterThan(5);
  });

  test('getResponse() returns a QuestionnaireResponse', async ({ page }) => {
    await page.goto(DEMO);
    await page.getByTestId('widget-mount').locator('[data-preview-id]').first().waitFor({ timeout: 10_000 });
    const qr = await page.evaluate(() => window.__widget.getResponse());
    expect(qr.resourceType).toBe('QuestionnaireResponse');
    expect(qr.status).toBeTruthy();
  });

  test('setResponse answers round-trip through getResponse', async ({ page }) => {
    await page.goto(DEMO);
    await page.getByTestId('widget-mount').locator('[data-preview-id]').first().waitFor({ timeout: 10_000 });

    const answered = await page.evaluate(async () => {
      const q = await (await fetch('sampledata/annual-health-check.fhir.json')).json();
      const findCoded = items => {
        for (const it of items || []) {
          if (it.type !== 'group' && it.answerOption?.length) return it;
          const r = findCoded(it.item); if (r) return r;
        }
        return null;
      };
      const item = findCoded(q.item);
      const qr = {
        resourceType: 'QuestionnaireResponse', status: 'in-progress',
        item: [{ linkId: item.linkId, answer: [{ valueCoding: item.answerOption[0].valueCoding }] }],
      };
      window.__widget.setResponse(qr);
      const out = window.__widget.getResponse();
      const count = items => (items || []).reduce((n, it) => n + (it.answer ? it.answer.length : 0) + count(it.item), 0);
      return count(out.item);
    });
    expect(answered).toBeGreaterThan(0);
  });

  test('a questionnaire that cannot be loaded raises the widget "error" event', async ({ page }) => {
    await page.goto(DEMO);
    const message = await page.evaluate(async () => {
      const { QuestionnaireRenderer } = await import('/js/renderer/index.js');
      const w = new QuestionnaireRenderer(document.createElement('div'), { questionnaire: '{ not json' });
      return new Promise(resolve => w.on('error', resolve));
    });
    expect(message).toBe('The questionnaire could not be loaded.');
  });

  test('three preview modes render + instances stay isolated', async ({ page }) => {
    await page.goto(DEMO);
    // preview + patient render as forms; json renders the FHIR JSON.
    await expect(page.locator('[data-mode="preview"] [data-preview-id]').first()).toBeVisible({ timeout: 10_000 });
    await expect(page.locator('[data-mode="patient"] [data-preview-id]').first()).toBeVisible();
    const jsonView = page.locator('[data-mode="json"] .fhir-json-view');
    await expect(jsonView).toBeVisible();
    await expect(jsonView).toContainText('Questionnaire');

    // Isolation: answering the patient widget must not affect the preview widget.
    const counts = await page.evaluate(async () => {
      const q = await (await fetch('sampledata/annual-health-check.fhir.json')).json();
      const findCoded = items => {
        for (const it of items || []) {
          if (it.type !== 'group' && it.answerOption?.length) return it;
          const r = findCoded(it.item); if (r) return r;
        }
        return null;
      };
      const item = findCoded(q.item);
      const cnt = items => (items || []).reduce((n, it) => n + (it.answer ? it.answer.length : 0) + cnt(it.item), 0);
      const previewBefore = cnt(window.__widgets.preview.getResponse().item);
      window.__widgets.patient.setResponse({
        resourceType: 'QuestionnaireResponse', status: 'in-progress',
        item: [{ linkId: item.linkId, answer: [{ valueCoding: item.answerOption[0].valueCoding }] }],
      });
      return {
        patient: cnt(window.__widgets.patient.getResponse().item),
        previewBefore,
        previewAfter: cnt(window.__widgets.preview.getResponse().item),
      };
    });
    expect(counts.patient).toBeGreaterThan(0);
    expect(counts.previewAfter).toBe(counts.previewBefore);
  });

  test('live input recomputes the typed widget and never leaks to a sibling', async ({ page }) => {
    await page.goto(DEMO);
    const patientHeight = page.locator('[data-mode="patient"] [data-preview-id="height"] input');
    await expect(patientHeight).toBeVisible({ timeout: 10_000 });

    // Type into the patient widget's Height control (real control input → notifyChanged
    // on the session bus). Commit by blurring into another field.
    await patientHeight.fill('182');
    await page.locator('[data-mode="patient"] [data-preview-id="weight"] input').click();

    const r = await page.evaluate(() => {
      const findAnswer = (items, linkId) => {
        for (const it of items || []) {
          if (it.linkId === linkId && it.answer?.length) return it.answer[0];
          const hit = findAnswer(it.item, linkId);
          if (hit) return hit;
        }
        return undefined;
      };
      const pick = a => a ? (a.valueDecimal ?? a.valueInteger ?? a.valueQuantity?.value) : undefined;
      return {
        patient: pick(findAnswer(window.__widgets.patient.getResponse().item, 'height')),
        preview: pick(findAnswer(window.__widgets.preview.getResponse().item, 'height')),
      };
    });
    expect(r.patient).toBe(182);          // typed widget updated via its own bus/store
    expect(r.preview).not.toBe(182);      // sibling widget untouched (isolated session)
  });

  test('config.explain opens the Expression Explain modal from a calc badge', async ({ page }) => {
    await page.goto(DEMO);
    // Design-mode widget renders calculated checkboxes as a clickable calc-badge--explain.
    const badge = page.locator('[data-mode="preview"] .calc-badge--explain').first();
    await expect(badge).toBeVisible({ timeout: 10_000 });
    await badge.click();
    const modal = page.locator('[data-testid="explainModal"]');
    await expect(modal).toBeVisible();
    await expect(modal.getByTestId('explain-row').first()).toBeVisible();
    // Modal structure comes from modals.css — must be a real centered overlay,
    // not an unstyled block (regression guard: modals.css in the widget manifest).
    await expect(modal).toHaveCSS('position', 'fixed');
  });

  test('the Explain badge opens from the keyboard', async ({ page }) => {
    await page.goto(DEMO);
    const badge = page.locator('[data-mode="preview"] .calc-badge--explain').first();
    await expect(badge).toBeVisible({ timeout: 10_000 });
    await badge.focus();
    await expect(badge).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page.locator('[data-testid="explainModal"]')).toBeVisible();
  });

  test('config.tooltips shows rich tooltips on hover', async ({ page }) => {
    await page.goto(DEMO);
    // A calc badge is always visible in design mode and carries a data-tip.
    const tipEl = page.locator('[data-mode="preview"] .calc-badge--explain[data-tip-title]').first();
    await expect(tipEl).toBeVisible({ timeout: 10_000 });
    // Trigger the document-delegated tooltip (real hover is flaky headless).
    await tipEl.dispatchEvent('mouseover');
    const tip = page.getByTestId('rich-tooltip');
    await expect(tip).toBeVisible();
    await expect(tip).not.toBeEmpty();
  });

  test('host Export button pulls answers via getResponse() as FHIR R4', async ({ page }) => {
    await page.goto(DEMO);
    await page.getByTestId('widget-mount').locator('[data-preview-id]').first().waitFor({ timeout: 10_000 });
    await page.evaluate(() => window.__widgets.patient.setResponse({
      resourceType: 'QuestionnaireResponse', status: 'in-progress',
      item: [{ linkId: 'height', answer: [{ valueDecimal: 180 }] }],
    }));
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.locator('.export-btn[data-export="patient"]').click(),
    ]);
    const stream = await download.createReadStream();
    const chunks = [];
    for await (const c of stream) chunks.push(c);
    const qr = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    expect(qr.resourceType).toBe('QuestionnaireResponse');
    const findHeight = items => {
      for (const it of items || []) {
        if (it.linkId === 'height' && it.answer) return it.answer[0]?.valueDecimal;
        const hit = findHeight(it.item);
        if (hit !== undefined) return hit;
      }
      return undefined;
    };
    expect(findHeight(qr.item)).toBe(180);
  });

  test('destroy() clears the mount and is safe to call twice', async ({ page }) => {
    await page.goto(DEMO);
    await page.getByTestId('widget-mount').locator('[data-preview-id]').first().waitFor({ timeout: 10_000 });
    const r = await page.evaluate(async () => {
      const { QuestionnaireRenderer } = await import('./js/renderer/index.js');
      const q = await (await fetch('sampledata/annual-health-check.fhir.json')).json();
      const host = document.createElement('div');
      document.body.appendChild(host);
      const w = new QuestionnaireRenderer(host, {
        questionnaire: q,
        config: { previewMode: 'patient', search: true, validation: true, explain: true },
      });
      await new Promise(res => {
        const start = Date.now();
        const tick = () => (host.querySelector('.preview-card') || Date.now() - start > 3000 ? res() : requestAnimationFrame(tick));
        tick();
      });
      const renderedBefore = !!host.querySelector('.preview-card') && !!host.querySelector('.fhir-toolbar');
      let threw = false;
      try { w.destroy(); w.destroy(); } catch { threw = true; } // idempotent
      const cleared = host.children.length === 0 && !host.querySelector('.preview-card');
      host.remove();
      return { renderedBefore, threw, cleared };
    });
    expect(r.renderedBefore).toBe(true);
    expect(r.threw).toBe(false);
    expect(r.cleared).toBe(true);
  });
});

