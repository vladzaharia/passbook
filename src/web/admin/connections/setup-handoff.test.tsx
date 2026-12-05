import { renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { heldSecret, holdSecret, useClearSecretsOnOrgSwitch } from './setup-handoff.ts';

describe('held secrets', () => {
  it('are cleared when the org changes, and not before', () => {
    const cleared = vi.fn();
    holdSecret('c1', 's'.repeat(64));
    const { rerender } = renderHook(({ org }) => useClearSecretsOnOrgSwitch(org, cleared), {
      initialProps: { org: 'o1' },
    });
    rerender({ org: 'o1' });
    expect(heldSecret('c1')).toBeDefined();
    expect(cleared).not.toHaveBeenCalled();
    rerender({ org: 'o2' });
    expect(heldSecret('c1')).toBeUndefined();
    expect(cleared).toHaveBeenCalledTimes(1);
  });
});
