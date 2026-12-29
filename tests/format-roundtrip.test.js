// @vitest-environment jsdom
// Does a form behave the same after a trip through another format? One table for all of them.
// "same" means the same after loading back into this builder; how ODK or REDCap run the file is not measured.
// The table of today is the expectation: a change shows as a failure. Refresh with FORMAT_TABLE=update.
import { readFileSync, writeFileSync } from 'node:fs';
import process from 'node:process';
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { CASES } from './helpers/format-cases.js';

// the load handlers show a progress bar, which looks for its place in the builder page
vi.mock('../js/ui/progress.js', () => ({ show: vi.fn(), hide: vi.fn(), update: vi.fn() }));

const EXPECTED = 'tests/fixtures/format-roundtrip.json';
const UPDATE = process.env.FORMAT_TABLE === 'update';

let roundtrip, Renderer, settleEnablement, buildVarEnv, withWhole, entryQR;
beforeAll(async () => {
  for (const lib of ['fhirpath.min.js', 'fhirpath.r4.min.js']) (0, eval)(readFileSync('lib/' + lib, 'utf8'));
  globalThis.CSS ||= { escape: (s) => String(s) };
  ({ QuestionnaireRenderer: Renderer } = await import('../js/renderer/index.js'));
  ({ settleEnablement } = await import('../js/eval.js'));
  ({ buildVarEnv, withWhole, entryQR } = await import('../js/fhir/calc.js'));
  roundtrip = await import('./helpers/format-roundtrip.js');
});

/** What the form has switched off now, as "entry path:linkId" keys, decided as the response builder decides it. */
function switchedOff(widget) {
  const { questDoc, answerStore } = widget._session;
  const values = answerStore.toValueMap();
  const resolve = answerStore.codingResolver(questDoc.tree);
  const fp = window.fhirpath;
  const ctx = settleEnablement(questDoc.tree, answerStore, {
    fp,
    response: (path) => entryQR(questDoc.rawFhir, values, resolve, path),
    variables: (qr) => withWhole(buildVarEnv(questDoc.variables, qr, fp, questDoc.rawFhir), qr),
  });
  return [...ctx.off];
}

const results = {}, originals = {};
let ran = 0;
const expected = UPDATE ? {} : JSON.parse(readFileSync(EXPECTED, 'utf8'));
const word = (r) => (r.verdict === 'same' ? 'same' : `${r.verdict}, ${r.told ? 'reported' : 'silent'}`);
const words = (row) => Object.fromEntries(Object.entries(row).map(([f, r]) => [f, word(r)]));

afterAll(() => {
  if (!UPDATE || ran !== CASES.length) return; // a filtered run must not drop rows
  writeFileSync(EXPECTED, `${JSON.stringify(Object.fromEntries(Object.entries(results).map(([id, row]) => [id, words(row)])), null, 2)}\n`);
  if (process.env.FORMAT_DETAILS) writeFileSync(process.env.FORMAT_DETAILS, JSON.stringify({ results, originals }));
});

describe('a form behaves the same after a trip through another format', () => {
  it('has a row for every case that the builder acts on, and no others', () => {
    if (!UPDATE) expect(Object.keys(expected)).toEqual(CASES.filter((c) => !c.inert).map((c) => c.id));
  });

  it.each(CASES)('$id', async (testCase) => {
    ran += 1;
    originals[testCase.id] = await roundtrip.observe(Renderer, testCase.questionnaire, testCase.probes, roundtrip.byId(testCase.questionnaire), switchedOff);
    expect(roundtrip.reacts(testCase, originals[testCase.id]), testCase.inert ?? 'the original form does not react').toBe(!testCase.inert);
    if (testCase.inert) return;
    const row = results[testCase.id] = {};
    for (const format of roundtrip.roundTrips()) row[format.id] = await roundtrip.compare(Renderer, format, testCase, originals[testCase.id], switchedOff);
    if (!UPDATE) expect(words(row), JSON.stringify(row, null, 2)).toEqual(expected[testCase.id]);
  });
});
