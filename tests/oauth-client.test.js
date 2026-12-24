// ── Unit tests: js/fhir/oauth-client.js ──────────────────────────────────────
// Focused on the pure/testable pieces (config resolution, token storage,
// refresh, ensureLoggedIn's early-return paths). The full popup + postMessage
// login flow (startLogin) needs real browser APIs and is left to manual/e2e
// testing — see docs/FHIR-SERVER-AUTH-PLAN.md.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { serverConfig, DefaultConfigProvider, CONFIG_KEYS } from '../js/fhir/server-config.js';
import {
  isOauthConfigured,
  getStoredToken,
  getValidAccessToken,
  clearStoredToken,
  refreshAccessToken,
  ensureLoggedIn,
} from '../js/fhir/oauth-client.js';

function _fakeStorage() {
  const store = new Map();
  return {
    getItem: k => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: k => store.delete(k),
  };
}

const CONFIGURED = {
  [CONFIG_KEYS.FHIR_BASE_OAUTH_AUTHORIZE_URL]: 'https://idp.example.com/oauth2/authorize',
  [CONFIG_KEYS.FHIR_BASE_OAUTH_TOKEN_URL]:     'https://idp.example.com/oauth2/token',
  [CONFIG_KEYS.FHIR_BASE_OAUTH_CLIENT_ID]:     'client-123',
};

beforeEach(() => {
  serverConfig._clear();
  vi.stubGlobal('localStorage', _fakeStorage());
  for (const key of ['FHIR_BASE', 'SDC_SERVER']) localStorage.setItem(`fhirqb.oauthToken.${key}.issuedFor`, 'https://idp.example.com/oauth2/token ');
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('isOauthConfigured', () => {
  it('is false with no config registered', () => {
    expect(isOauthConfigured('FHIR_BASE')).toBe(false);
  });

  it('is false when a required field is missing', () => {
    serverConfig.register(new DefaultConfigProvider({
      [CONFIG_KEYS.FHIR_BASE_OAUTH_AUTHORIZE_URL]: 'https://idp.example.com/authorize',
    }));
    expect(isOauthConfigured('FHIR_BASE')).toBe(false);
  });

  it('is true when authorizeUrl/tokenUrl/clientId are all set', () => {
    serverConfig.register(new DefaultConfigProvider(CONFIGURED));
    expect(isOauthConfigured('FHIR_BASE')).toBe(true);
  });

  it('is false for an unknown serverKey', () => {
    serverConfig.register(new DefaultConfigProvider(CONFIGURED));
    expect(isOauthConfigured('NOT_A_SERVER')).toBe(false);
  });
});

describe('token storage (getStoredToken / getValidAccessToken / clearStoredToken)', () => {
  beforeEach(() => {
    serverConfig.register(new DefaultConfigProvider(CONFIGURED));
  });

  it('getStoredToken returns null when nothing is stored', () => {
    expect(getStoredToken('FHIR_BASE')).toBeNull();
  });

  it('getValidAccessToken returns null for an expired token', () => {
    localStorage.setItem('fhirqb.oauthToken.FHIR_BASE.accessToken', 'tok');
    localStorage.setItem('fhirqb.oauthToken.FHIR_BASE.expiresAt', String(Date.now() - 1000));
    expect(getValidAccessToken('FHIR_BASE')).toBeNull();
  });

  it('getValidAccessToken returns the token when still valid', () => {
    localStorage.setItem('fhirqb.oauthToken.FHIR_BASE.accessToken', 'tok');
    localStorage.setItem('fhirqb.oauthToken.FHIR_BASE.expiresAt', String(Date.now() + 60_000));
    expect(getValidAccessToken('FHIR_BASE')).toBe('tok');
  });

  it('clearStoredToken removes access/refresh/expiry', () => {
    localStorage.setItem('fhirqb.oauthToken.FHIR_BASE.accessToken', 'tok');
    localStorage.setItem('fhirqb.oauthToken.FHIR_BASE.refreshToken', 'rtok');
    localStorage.setItem('fhirqb.oauthToken.FHIR_BASE.expiresAt', String(Date.now() + 60_000));
    clearStoredToken('FHIR_BASE');
    expect(getStoredToken('FHIR_BASE')).toBeNull();
  });
});

describe('refreshAccessToken', () => {
  beforeEach(() => {
    serverConfig.register(new DefaultConfigProvider(CONFIGURED));
  });

  it('throws no-refresh-token when nothing is stored', async () => {
    await expect(refreshAccessToken('FHIR_BASE')).rejects.toThrow('no-refresh-token');
  });

  it('exchanges the refresh token and stores the new access token', async () => {
    localStorage.setItem('fhirqb.oauthToken.FHIR_BASE.refreshToken', 'old-refresh');
    localStorage.setItem('fhirqb.oauthToken.FHIR_BASE.accessToken', 'old-access');
    localStorage.setItem('fhirqb.oauthToken.FHIR_BASE.expiresAt', String(Date.now() - 1));

    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: true,
      json: () => Promise.resolve({ access_token: 'new-access', refresh_token: 'new-refresh', expires_in: 3600 }),
    }));

    const token = await refreshAccessToken('FHIR_BASE');
    expect(token).toBe('new-access');
    expect(getValidAccessToken('FHIR_BASE')).toBe('new-access');
    expect(getStoredToken('FHIR_BASE').refreshToken).toBe('new-refresh');
  });

  it('refuses a token response without access_token instead of storing "undefined"', async () => {
    localStorage.setItem('fhirqb.oauthToken.FHIR_BASE.refreshToken', 'r');
    localStorage.setItem('fhirqb.oauthToken.FHIR_BASE.accessToken', 'old');
    localStorage.setItem('fhirqb.oauthToken.FHIR_BASE.expiresAt', String(Date.now() - 1));
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: () => Promise.resolve({ error: 'x' }) }));
    await expect(refreshAccessToken('FHIR_BASE')).rejects.toThrow(/no access_token/);
    expect(getStoredToken('FHIR_BASE')?.accessToken).not.toBe('undefined');
  });

  it('sends one request when several calls renew at the same time', async () => {
    localStorage.setItem('fhirqb.oauthToken.FHIR_BASE.accessToken', 'old');
    localStorage.setItem('fhirqb.oauthToken.FHIR_BASE.expiresAt', String(Date.now() - 1));
    localStorage.setItem('fhirqb.oauthToken.FHIR_BASE.refreshToken', 'r');
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: () => Promise.resolve({ access_token: 'a', refresh_token: 'r2', expires_in: 3600 }) });
    vi.stubGlobal('fetch', fetchMock);
    const tokens = await Promise.all([refreshAccessToken('FHIR_BASE'), refreshAccessToken('FHIR_BASE'), refreshAccessToken('FHIR_BASE')]);
    expect(tokens).toEqual(['a', 'a', 'a']);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('keeps the login another tab renewed when the one-time refresh token is refused here', async () => {
    localStorage.setItem('fhirqb.oauthToken.FHIR_BASE.refreshToken', 'used-once');
    localStorage.setItem('fhirqb.oauthToken.FHIR_BASE.accessToken', 'old');
    localStorage.setItem('fhirqb.oauthToken.FHIR_BASE.expiresAt', String(Date.now() - 1000));
    vi.stubGlobal('fetch', vi.fn(async () => {
      localStorage.setItem('fhirqb.oauthToken.FHIR_BASE.refreshToken', 'from-other-tab');
      localStorage.setItem('fhirqb.oauthToken.FHIR_BASE.accessToken', 'theirs');
      localStorage.setItem('fhirqb.oauthToken.FHIR_BASE.expiresAt', String(Date.now() + 60_000));
      return { ok: false, status: 400 };
    }));
    await expect(refreshAccessToken('FHIR_BASE')).resolves.toBe('theirs');
  });

  it('does not send a refresh token another tab has used while this one waited', async () => {
    localStorage.setItem('fhirqb.oauthToken.FHIR_BASE.refreshToken', 'first');
    localStorage.setItem('fhirqb.oauthToken.FHIR_BASE.accessToken', 'old');
    localStorage.setItem('fhirqb.oauthToken.FHIR_BASE.expiresAt', String(Date.now() - 1000));
    vi.stubGlobal('navigator', { locks: { request: async (name, task) => { // the other tab held the lock and renewed
      localStorage.setItem('fhirqb.oauthToken.FHIR_BASE.refreshToken', 'second');
      localStorage.setItem('fhirqb.oauthToken.FHIR_BASE.accessToken', 'theirs');
      localStorage.setItem('fhirqb.oauthToken.FHIR_BASE.expiresAt', String(Date.now() + 60_000));
      return task();
    } } });
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    await expect(refreshAccessToken('FHIR_BASE')).resolves.toBe('theirs');
    expect(fetchMock).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });

  it('keeps the old refresh token if the server does not rotate it', async () => {
    localStorage.setItem('fhirqb.oauthToken.FHIR_BASE.accessToken', 'old-access');
    localStorage.setItem('fhirqb.oauthToken.FHIR_BASE.expiresAt', String(Date.now() - 1));
    localStorage.setItem('fhirqb.oauthToken.FHIR_BASE.refreshToken', 'stays-the-same');
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: true,
      json: () => Promise.resolve({ access_token: 'new-access', expires_in: 3600 }),
    }));
    await refreshAccessToken('FHIR_BASE');
    expect(getStoredToken('FHIR_BASE').refreshToken).toBe('stays-the-same');
  });

  it('throws when the token endpoint returns a non-ok response', async () => {
    localStorage.setItem('fhirqb.oauthToken.FHIR_BASE.accessToken', 'old-access');
    localStorage.setItem('fhirqb.oauthToken.FHIR_BASE.expiresAt', String(Date.now() - 1));
    localStorage.setItem('fhirqb.oauthToken.FHIR_BASE.refreshToken', 'r');
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, status: 400 }));
    await expect(refreshAccessToken('FHIR_BASE')).rejects.toThrow('HTTP 400');
  });
});

describe('ensureLoggedIn', () => {
  it('returns null when the server has no OAuth configured', async () => {
    expect(await ensureLoggedIn('FHIR_BASE')).toBeNull();
  });

  it('returns the existing token without any network call when still valid', async () => {
    serverConfig.register(new DefaultConfigProvider(CONFIGURED));
    localStorage.setItem('fhirqb.oauthToken.FHIR_BASE.accessToken', 'tok');
    localStorage.setItem('fhirqb.oauthToken.FHIR_BASE.expiresAt', String(Date.now() + 60_000));
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    expect(await ensureLoggedIn('FHIR_BASE')).toBe('tok');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('silently refreshes when the token is expired but a refresh token exists', async () => {
    serverConfig.register(new DefaultConfigProvider(CONFIGURED));
    localStorage.setItem('fhirqb.oauthToken.FHIR_BASE.accessToken', 'old');
    localStorage.setItem('fhirqb.oauthToken.FHIR_BASE.expiresAt', String(Date.now() - 1000));
    localStorage.setItem('fhirqb.oauthToken.FHIR_BASE.refreshToken', 'r');
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: true,
      json: () => Promise.resolve({ access_token: 'refreshed', expires_in: 3600 }),
    }));

    expect(await ensureLoggedIn('FHIR_BASE')).toBe('refreshed');
  });
});

describe('a token stays with the server that issued it', () => {
  const store = () => {
    localStorage.setItem('fhirqb.oauthToken.FHIR_BASE.accessToken', 'tok');
    localStorage.setItem('fhirqb.oauthToken.FHIR_BASE.refreshToken', 'r');
    localStorage.setItem('fhirqb.oauthToken.FHIR_BASE.expiresAt', String(Date.now() + 60_000));
  };

  it.each([
    ['is bound to the current server', { [CONFIG_KEYS.FHIR_BASE]: 'https://fhir.example.com/r4' }, 'https://idp.example.com/oauth2/token https://fhir.example.com'],
    ['is left unbound while the base URL is unknown', {}, null],
  ])('a login made before tokens were bound works and %s', (_name, base, boundTo) => {
    serverConfig.register(new DefaultConfigProvider({ ...CONFIGURED, ...base }));
    localStorage.removeItem('fhirqb.oauthToken.FHIR_BASE.issuedFor');
    store();
    expect(getValidAccessToken('FHIR_BASE')).toBe('tok');
    expect(localStorage.getItem('fhirqb.oauthToken.FHIR_BASE.issuedFor')).toBe(boundTo);
  });

  it('renewing an old login before the base URL is known does not bind it', async () => {
    serverConfig.register(new DefaultConfigProvider(CONFIGURED));
    localStorage.removeItem('fhirqb.oauthToken.FHIR_BASE.issuedFor');
    store();
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: () => Promise.resolve({ access_token: 'new' }) }));
    await refreshAccessToken('FHIR_BASE');
    expect(localStorage.getItem('fhirqb.oauthToken.FHIR_BASE.issuedFor')).toBeNull();
  });

  it.each([
    ['a new sign-in', () => localStorage.setItem('fhirqb.oauthToken.FHIR_BASE.refreshToken', 'other')],
    ['a sign-out', () => clearStoredToken('FHIR_BASE')],
  ])('a renewal answered after %s is dropped', async (_name, meanwhile) => {
    serverConfig.register(new DefaultConfigProvider(CONFIGURED));
    store();
    vi.stubGlobal('fetch', vi.fn(async () => {
      meanwhile();
      return { ok: true, json: () => Promise.resolve({ access_token: 'stale', refresh_token: 'stale-refresh' }) };
    }));
    expect(await refreshAccessToken('FHIR_BASE')).not.toBe('stale');
    expect(localStorage.getItem('fhirqb.oauthToken.FHIR_BASE.accessToken')).not.toBe('stale');
    expect(localStorage.getItem('fhirqb.oauthToken.FHIR_BASE.refreshToken')).not.toBe('stale-refresh');
  });

  it.each([
    ['another token endpoint', { [CONFIG_KEYS.FHIR_BASE_OAUTH_TOKEN_URL]: 'https://other.example.com/token' }],
    ['another base server', { [CONFIG_KEYS.FHIR_BASE]: 'https://other.example.com/fhir' }],
  ])('is not handed out or renewed for %s', async (_name, change) => {
    serverConfig.register(new DefaultConfigProvider({ ...CONFIGURED, ...change }));
    store();
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    expect(getValidAccessToken('FHIR_BASE')).toBeNull();
    await expect(refreshAccessToken('FHIR_BASE')).rejects.toThrow('no-refresh-token');
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
