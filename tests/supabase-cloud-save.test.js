// @vitest-environment jsdom
// cloudSave must not insert a duplicate when the lookup of the existing row failed.
import { describe, it, expect, vi } from 'vitest';
import { SupabaseAdapter } from '../js/storage/supabase-adapter.js';

const q = { resourceType: 'Questionnaire', title: 'T', url: 'http://x/q' };

function client({ existing, lookupError }) {
  const insert = vi.fn(() => ({ select: () => ({ single: async () => ({ data: { id: 'new' }, error: null }) }) }));
  const update = vi.fn(() => ({ eq: () => ({ select: () => ({ single: async () => ({ data: { id: 'old' }, error: null }) }) }) }));
  const sb = {
    auth: { getUser: async () => ({ data: { user: { id: 'u1' } }, error: null }) },
    from: () => ({
      select: () => ({ eq: () => ({ eq: () => ({ maybeSingle: async () => ({ data: existing ?? null, error: lookupError ?? null }) }) }) }),
      insert, update,
    }),
  };
  return { sb, insert, update };
}

describe('SupabaseAdapter.cloudSave', () => {
  it('throws on a lookup error instead of inserting a duplicate', async () => {
    const { sb, insert } = client({ lookupError: new Error('network') });
    await expect(new SupabaseAdapter(sb).cloudSave(q)).rejects.toThrow('network');
    expect(insert).not.toHaveBeenCalled();
  });
  it('inserts when there is no row yet', async () => {
    const { sb, insert } = client({});
    await new SupabaseAdapter(sb).cloudSave(q);
    expect(insert).toHaveBeenCalledTimes(1);
  });
  it('updates the row found', async () => {
    const { sb, update, insert } = client({ existing: { id: 'old' } });
    await new SupabaseAdapter(sb).cloudSave(q);
    expect(update).toHaveBeenCalledTimes(1);
    expect(insert).not.toHaveBeenCalled();
  });
});
