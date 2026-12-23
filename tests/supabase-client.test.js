// The auth client must not accept tokens handed to it in a link.
import { describe, it, expect, vi } from 'vitest';

describe('supabase client', () => {
  it('signs in with the PKCE flow only', async () => {
    const createClient = vi.fn(() => ({}));
    vi.stubGlobal('window', { supabase: { createClient } });
    await import('../js/auth/supabase-client.js');
    expect(createClient.mock.calls[0][2].auth.flowType).toBe('pkce');
    vi.unstubAllGlobals();
  });
});
