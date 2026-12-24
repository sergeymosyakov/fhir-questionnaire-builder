// @vitest-environment jsdom
// ── Unit tests: js/fhir/server-config-cloud.js ───────────────────────────────
// Supabase client and auth are mocked; the module self-wires to auth on import.

import { describe, it, expect, vi, beforeEach } from 'vitest';

const h = vi.hoisted(() => {
  const chain = {};
  chain.select = vi.fn(() => chain);
  chain.eq = vi.fn(() => chain);
  chain.maybeSingle = vi.fn();
  chain.upsert = vi.fn(async () => ({}));
  return { chain, from: vi.fn(() => chain), authCb: { fn: null } };
});

vi.mock('../js/auth/supabase-client.js', () => ({ supabase: { from: h.from } }));
vi.mock('../js/auth/auth.js', () => ({ onAuthChange: vi.fn(cb => { h.authCb.fn = cb; }) }));

import { supabaseProvider, loadSettings, saveSettings, clearSettings } from '../js/fhir/server-config-cloud.js';
import { serverConfig } from '../js/fhir/server-config.js';

beforeEach(() => {
  clearSettings(); // no account or pending change carries over
  h.from.mockClear();
  h.chain.select.mockClear();
  h.chain.eq.mockClear();
  h.chain.maybeSingle.mockReset().mockResolvedValue({ data: null, error: null });
  h.chain.upsert.mockClear().mockResolvedValue({});
});

describe('supabaseProvider registration', () => {
  it('is registered with serverConfig as the highest-priority provider', () => {
    expect(serverConfig.getProviders()[0]).toBe(supabaseProvider);
  });
});

describe('overlapping saves after a failed read', () => {
  it('keep a cleared value cleared', async () => {
    clearSettings();
    supabaseProvider.set('fhirBaseUrl', null);
    h.chain.maybeSingle.mockResolvedValue({ data: { server_config: { fhirBaseUrl: 'https://old.example' } }, error: null });
    await Promise.all([saveSettings('u9'), saveSettings('u9')]);
    expect(h.chain.upsert.mock.calls.at(-1)[0].server_config).toEqual({});
  });
});

describe('a reload after a failed save', () => {
  it.each([
    ['the write', () => h.chain.upsert.mockResolvedValueOnce({ error: { message: 'down' } })],
    ['the read before it', () => h.chain.maybeSingle.mockResolvedValueOnce({ data: null, error: { message: 'down' } })],
  ])('keeps the unsaved changes when %s failed', async (_name, fail) => {
    clearSettings();
    h.chain.maybeSingle.mockResolvedValue({ data: { server_config: { fhirBaseUrl: 'https://old.example', sdcServerUrl: 'https://sdc.example' } }, error: null });
    supabaseProvider.set('fhirBaseUrl', null);
    supabaseProvider.set('nlmApiBaseUrl', 'https://new.example');
    fail();
    await expect(saveSettings('u8')).rejects.toThrow('down');
    await loadSettings('u8'); // a token refresh
    expect(supabaseProvider.toJSON()).toEqual({ nlmApiBaseUrl: 'https://new.example', sdcServerUrl: 'https://sdc.example' });
  });

  it('takes the stored values again once the save succeeded', async () => {
    clearSettings();
    supabaseProvider.set('nlmApiBaseUrl', 'https://new.example');
    await saveSettings('u8');
    h.chain.maybeSingle.mockResolvedValue({ data: { server_config: { nlmApiBaseUrl: 'https://elsewhere.example' } }, error: null });
    await loadSettings('u8');
    expect(supabaseProvider.get('nlmApiBaseUrl')).toBe('https://elsewhere.example');
  });
});

describe('another session while a request is running', () => {
  const stored = (url) => ({ data: { server_config: { fhirBaseUrl: url } }, error: null });
  const held = () => {
    let release;
    h.chain.maybeSingle.mockReturnValueOnce(new Promise((r) => { release = r; }));
    return (v) => release(v);
  };

  it('gives another account nothing of the previous one', async () => {
    clearSettings();
    supabaseProvider.set('nlmApiBaseUrl', 'https://a.example');
    h.chain.upsert.mockResolvedValueOnce({ error: { message: 'down' } });
    await expect(saveSettings('a')).rejects.toThrow('down');
    await loadSettings('b');
    expect(supabaseProvider.toJSON()).toEqual({});
  });

  it('writes nothing when signed out during the read before a save', async () => {
    clearSettings();
    const release = held();
    const saving = saveSettings('a');
    clearSettings();
    release(stored('https://old.example'));
    await expect(saving).rejects.toThrow('Signed out');
    expect(h.chain.upsert).not.toHaveBeenCalled();
    expect(supabaseProvider.toJSON()).toEqual({});
  });

  it('ignores a read that a save has overtaken', async () => {
    clearSettings();
    await loadSettings('a');
    const release = held();
    const loading = loadSettings('a');
    supabaseProvider.set('fhirBaseUrl', 'https://new.example');
    await saveSettings('a');
    release(stored('https://old.example'));
    await loading;
    expect(supabaseProvider.get('fhirBaseUrl')).toBe('https://new.example');
  });
});

describe('loadSettings', () => {
  it('queries user_settings by user id and hydrates the provider', async () => {
    h.chain.maybeSingle.mockResolvedValue({ data: { server_config: { fhirBaseUrl: 'https://x.example' } }, error: null });
    await loadSettings('u1');
    expect(h.from).toHaveBeenCalledWith('user_settings');
    expect(h.chain.select).toHaveBeenCalledWith('server_config');
    expect(h.chain.eq).toHaveBeenCalledWith('user_id', 'u1');
    expect(supabaseProvider.get('fhirBaseUrl')).toBe('https://x.example');
  });

  it('keeps the existing cache when Supabase returns an error', async () => {
    supabaseProvider.set('a', '1');
    h.chain.maybeSingle.mockResolvedValue({ data: { server_config: { b: '2' } }, error: { message: 'x' } });
    await loadSettings('u1');
    expect(supabaseProvider.toJSON()).toEqual({ a: '1' });
  });

  it('keeps the cache when there is no row', async () => {
    supabaseProvider.set('a', '1');
    h.chain.maybeSingle.mockResolvedValue({ data: null, error: null });
    await loadSettings('u1');
    expect(supabaseProvider.toJSON()).toEqual({ a: '1' });
  });

  it('swallows a rejected query (offline) and leaves the cache untouched', async () => {
    supabaseProvider.set('a', '1');
    h.chain.maybeSingle.mockRejectedValue(new Error('offline'));
    await expect(loadSettings('u1')).resolves.toBeUndefined();
    expect(supabaseProvider.toJSON()).toEqual({ a: '1' });
  });
});

describe('saveSettings', () => {
  it('upserts the provider JSON keyed by user_id', async () => {
    supabaseProvider.set('corsProxyUrl', 'https://p.example');
    await saveSettings('u2');
    expect(h.chain.upsert).toHaveBeenCalledTimes(1);
    const [row, opts] = h.chain.upsert.mock.calls[0];
    expect(row).toMatchObject({ user_id: 'u2', server_config: { corsProxyUrl: 'https://p.example' } });
    expect(new Date(row.updated_at).toISOString()).toBe(row.updated_at);
    expect(opts).toEqual({ onConflict: 'user_id' });
  });
});

describe('saveSettings after a failed read', () => {
  it('keeps what the cloud already holds', async () => {
    h.chain.maybeSingle.mockResolvedValueOnce({ data: null, error: { message: 'timeout' } });
    await loadSettings('u4');
    supabaseProvider.set('corsProxyUrl', 'https://new.example');
    h.chain.maybeSingle.mockResolvedValueOnce({ data: { server_config: { translateApiKey: 'k', corsProxyUrl: 'https://old.example' } }, error: null });
    await saveSettings('u4');
    expect(h.chain.upsert.mock.calls[0][0].server_config).toEqual({ translateApiKey: 'k', corsProxyUrl: 'https://new.example' });
  });

  it('writes nothing when the cloud still cannot be read', async () => {
    clearSettings();
    h.chain.maybeSingle.mockResolvedValueOnce({ data: null, error: { message: 'timeout' } });
    await expect(saveSettings('u5')).rejects.toThrow('timeout');
    expect(h.chain.upsert).not.toHaveBeenCalled();
  });
});

describe('saveSettings failure', () => {
  it('rejects when the cloud refuses the write, so a failed save is not reported as saved', async () => {
    h.chain.upsert.mockResolvedValueOnce({ error: { message: 'row level security' } });
    await expect(saveSettings('u2')).rejects.toThrow('row level security');
  });
});

describe('clearSettings', () => {
  it('empties the provider cache', () => {
    supabaseProvider.set('a', '1');
    clearSettings();
    expect(supabaseProvider.toJSON()).toEqual({});
  });
});

describe('auth wiring', () => {
  it('loads settings on login and clears them on logout', async () => {
    h.chain.maybeSingle.mockResolvedValue({ data: { server_config: { k: 'v' } }, error: null });
    await h.authCb.fn('SIGNED_IN', { id: 'u3' });
    expect(h.chain.eq).toHaveBeenCalledWith('user_id', 'u3');
    expect(supabaseProvider.get('k')).toBe('v');
    await h.authCb.fn('SIGNED_OUT', null);
    expect(supabaseProvider.toJSON()).toEqual({});
  });
});
