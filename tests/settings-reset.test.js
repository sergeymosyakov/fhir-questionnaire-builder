// @vitest-environment jsdom
// Reset on the Settings page clears the cloud value even when it could not be read.
import { describe, it, expect, vi } from 'vitest';
import { readFileSync } from 'node:fs';

const cloud = vi.hoisted(() => ({ set: vi.fn(), save: vi.fn(async () => {}) }));
vi.mock('../js/auth/auth.js', () => ({ onAuthChange: (cb) => cb('SIGNED_IN', { id: 'u1' }) }));
vi.mock('../js/fhir/server-config-cloud.js', () => ({
  loadSettings: vi.fn(async () => {}), saveSettings: cloud.save,
  supabaseProvider: { get: () => null, set: cloud.set },
}));

describe('settings reset', () => {
  it('writes the reset to the account', async () => {
    document.body.innerHTML = new DOMParser().parseFromString(readFileSync('settings.html', 'utf8'), 'text/html').body.innerHTML;
    localStorage.setItem('fhirqb.server.terminologyServer', 'https://mine.example');
    vi.stubGlobal('fetch', vi.fn(async () => ({ json: async () => ({}) })));
    await import('../js/settings.js');
    const button = document.querySelector('[data-reset="terminologyServer"]');
    await vi.waitFor(() => expect(button.disabled).toBe(false));
    button.click();
    expect(cloud.set).toHaveBeenCalledWith('terminologyServer', null);
    expect(cloud.save).toHaveBeenCalledWith('u1');
  });
});
