import { describe, expect, it } from 'vitest';
import { DEFAULT_PRESET } from '../users/invite/provision-draft.ts';
import { detail } from './kit.tsx';
import { setupDraft } from './setup-draft.ts';

const req = (over: Record<string, unknown> = {}) => detail(over) as never;

describe('setupDraft', () => {
  it('fills the person, Console Access and one new organization', () => {
    const d = setupDraft(req(), new Set(['standard']));
    expect(d).toMatchObject({
      name: 'Maya Chen',
      email: 'maya@acme.example',
      accessRequestId: 'r1',
    });
    expect(d.roles.console).toBe(true);
    expect(d.orgs).toHaveLength(1);
    expect(d.orgs[0]).toMatchObject({
      mode: 'new',
      newName: 'Acme Gym',
      newSlug: 'acme-gym',
      slugEdited: false,
      preset: 'standard',
      staff: false,
    });
  });

  it('falls back to the default plan when the asked plan is not offered', () => {
    expect(setupDraft(req({ plan: 'unsure' }), new Set(['standard'])).orgs[0]?.preset).toBe(
      DEFAULT_PRESET,
    );
    expect(setupDraft(req({ plan: 'standard' }), new Set()).orgs[0]?.preset).toBe(DEFAULT_PRESET);
  });
});
