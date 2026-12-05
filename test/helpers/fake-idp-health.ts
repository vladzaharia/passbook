import type { IdpHealth } from '../../src/worker/modules/idp/types.ts';
import type { FakeSetup } from './fake-idp-setup.ts';
import { signupHealth } from './fake-idp-signup.ts';
import type { FakeIdpOptions } from './fake-idp-types.ts';

/** What the fake binding's `health()` reports, from its current state. */
export function fakeHealth(state: {
  options: FakeIdpOptions;
  setup: FakeSetup;
  mode: IdpHealth['mode'];
  frozen: boolean;
  blocked: IdpHealth['blocked'];
  at: number;
}): IdpHealth {
  const { options } = state;
  return {
    ok: !state.frozen,
    unsafe: [],
    warnings: [],
    blocked: state.blocked,
    groups: {
      console: 'passbook_console',
      developer:
        options.developerGroup === undefined ? 'passbook_developers' : options.developerGroup,
      users: 'passbook_users',
    },
    layout: 'v2',
    transport: 'https',
    layoutSuspect: false,
    keyExpiresAt: null,
    checkedAt: state.at,
    mode: state.mode,
    frozen: state.frozen,
    budget: {},
    ...signupHealth(state.setup),
    ...(options.members === 'absent'
      ? { features: undefined as never }
      : { features: { protectedMembers: options.members ?? true } }),
  };
}
