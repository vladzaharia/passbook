import { describe, expect, it } from 'vitest';
import { loadRig } from './load-rig.ts';

describe('loadRig', () => {
  it('installs the DOM writer and the rig globals', async () => {
    globalThis.ErrorStageHost = undefined;
    await loadRig();
    expect(globalThis.ErrorStageHost).toBeDefined();
    expect((globalThis as { BuddyRig?: unknown }).BuddyRig).toBeDefined();
  });
});
