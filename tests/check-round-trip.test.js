// Every sample and template, read and written back: nothing is lost without a reason, and no example breaks a version rule (safety net for export/import changes).
import { describe, it, expect, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const _listeners = {};
globalThis.document = {
  dispatchEvent(e) { (_listeners[e.type] || []).forEach((fn) => fn(e)); },
  addEventListener(type, fn) { (_listeners[type] = _listeners[type] || []).push(fn); },
  removeEventListener(type, fn) { _listeners[type] = (_listeners[type] || []).filter((f) => f !== fn); },
};
vi.mock('../js/ui/toast.js', () => ({ showError: vi.fn(), showWarn: vi.fn(), showInfo: vi.fn() }));
vi.mock('../js/builder/index.js', () => ({ renderTree: vi.fn() }));
const { roundTrip } = await import('../js/fhir/check/round-trip.js');

const files = [
  ...fs.readdirSync('sampledata').filter((f) => f.endsWith('.fhir.json')).map((f) => path.join('sampledata', f)),
  ...fs.readdirSync('templates').filter((f) => f.endsWith('.template.json')).map((f) => path.join('templates', f)),
];

describe('round trip keeps everything or says why not', () => {
  it.each(files)('%s', (file) => {
    const { diff } = roundTrip(fs.readFileSync(file, 'utf8'));
    const unexplained = ['removed', 'added', 'changed'].flatMap((k) => diff[k].filter((e) => !e.category).map((e) => `${k} ${e.path}`));
    expect(unexplained).toEqual([]);
    const brokenRules = ['removed', 'added', 'changed'].flatMap((k) => diff[k].filter((e) => e.category === 'rule').map((e) => `${e.path}: ${e.reason}`));
    expect(brokenRules).toEqual([]); // our own examples follow the version's rules
    expect(diff.reordered).toEqual([]);
  });
});
