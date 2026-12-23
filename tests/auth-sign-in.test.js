// Signing in always lets the person choose the GitHub account.
import { describe, it, expect, vi } from 'vitest';

const signInWithOAuth = vi.fn(async () => ({ error: null }));
vi.mock('../js/auth/supabase-client.js', () => ({ supabase: { auth: { signInWithOAuth } } }));

describe('signInWithGitHub', () => {
  it('asks GitHub for the account picker', async () => {
    vi.stubGlobal('window', { location: { origin: 'https://app.example', pathname: '/' } });
    const { signInWithGitHub } = await import('../js/auth/auth.js');
    await signInWithGitHub();
    expect(signInWithOAuth.mock.calls[0][0].options).toEqual({ redirectTo: 'https://app.example/', queryParams: { prompt: 'select_account' } });
    vi.unstubAllGlobals();
  });
});
