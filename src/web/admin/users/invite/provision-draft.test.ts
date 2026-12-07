import { act, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { emptyDraft, provisionBody, useProvisionDraft } from './provision-draft.ts';
import { stashDraft } from './provision-stash.ts';

afterEach(() => sessionStorage.clear());

const seed = { ...emptyDraft(), name: 'Maya', email: 'maya@acme.example', accessRequestId: 'r1' };

describe('provision draft with a seed', () => {
  it('starts from the seed and resets to it', () => {
    const { result } = renderHook(() => useProvisionDraft(undefined, seed));
    expect(result.current.draft).toMatchObject({ name: 'Maya', accessRequestId: 'r1' });
    act(() => result.current.patch({ name: 'Other' }));
    expect(result.current.draft.name).toBe('Other');
    act(() => result.current.reset());
    expect(result.current.draft.name).toBe('Maya');
  });

  it('prefers a stashed draft over the seed', () => {
    stashDraft({ ...seed, name: 'Typed' });
    const { result } = renderHook(() => useProvisionDraft(undefined, seed));
    expect(result.current.draft.name).toBe('Typed');
  });

  it('ignores a stash for another request, or one on a page with none', () => {
    stashDraft({ ...seed, name: 'Typed', accessRequestId: 'r9' });
    expect(renderHook(() => useProvisionDraft(undefined, seed)).result.current.draft.name).toBe(
      'Maya',
    );
    expect(renderHook(() => useProvisionDraft()).result.current.draft.name).toBe('');
  });

  it('puts the request id in the body only when there is one', () => {
    expect(provisionBody(seed)).toMatchObject({ accessRequestId: 'r1' });
    expect(provisionBody(emptyDraft())).not.toHaveProperty('accessRequestId');
  });
});
