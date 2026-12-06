import { IDP_COPY } from '@/shared/copy/idp.ts';
import type { ConfirmCopy } from './confirms.ts';

const roleName = (role: string): string => (IDP_COPY.role as Record<string, string>)[role] ?? role;

/** Revoking a platform grant; the sync takes the role away in Polaris ID. */
export function revokeRoleConfirm(role: string, person: string): ConfirmCopy {
  if (role === 'personal')
    return {
      title: 'Revoke personal org?',
      confirmLabel: 'Revoke',
      description: 'Their org is suspended.',
      typed: false,
    };
  return {
    title: `Revoke ${roleName(role)} access?`,
    confirmLabel: 'Revoke',
    description: `${person} loses ${roleName(role).toLowerCase()} access to PassBook.`,
    typed: false,
  };
}

/** A role someone added in Polaris ID. PassBook takes it away only on this word. */
export function removeExternalConfirm(role: string, person: string): ConfirmCopy {
  return {
    title: `Remove ${roleName(role)} access?`,
    confirmLabel: 'Remove',
    description: `${person} was given it in Polaris ID, not PassBook. It is removed there now.`,
    typed: false,
  };
}

/** Giving the role back after the Polaris ID owner paused it. */
export function restoreRoleConfirm(role: string, person: string): ConfirmCopy {
  return {
    title: `Restore ${roleName(role)} access?`,
    confirmLabel: 'Restore',
    description: `${person} gets ${roleName(role).toLowerCase()} access again, overriding the pause in Polaris ID.`,
    typed: false,
  };
}

export const removeGroupMemberConfirm = (group: string, person: string): ConfirmCopy => ({
  title: `Remove ${person}?`,
  confirmLabel: 'Remove',
  description: `They leave ${group} in Polaris ID.`,
  typed: false,
});

export const removeClaimConfirm = (key: string): ConfirmCopy => ({
  title: `Remove ${key}?`,
  confirmLabel: 'Remove',
  description: 'Every app that signs in with Polaris ID stops getting it.',
  typed: false,
});

/** Pausing stops every Polaris ID change; only the owner lifts it, in Polaris ID. */
export function freezeIdpConfirm(): ConfirmCopy {
  return {
    title: 'Pause Polaris ID changes?',
    confirmLabel: 'Pause',
    description: 'PassBook stops adding and removing access. Only the Polaris ID owner can resume.',
    typed: false,
  };
}

/** The dry run records differences and sends no change. */
export function dryRunConfirm(left: number | null): ConfirmCopy {
  return {
    title: 'Run a dry run?',
    confirmLabel: 'Run',
    description:
      left === null
        ? 'Records differences and changes nothing.'
        : `Records differences and changes nothing. It reads every group once; ${left} group reads left today.`,
    typed: false,
  };
}

export function checkNowConfirm(live: boolean, left: number | null): ConfirmCopy {
  const reads = left === null ? '' : ` It reads every group once; ${left} group reads left today.`;
  return {
    title: 'Check Polaris ID now?',
    confirmLabel: 'Check now',
    description: `${
      live ? 'Compares groups and fixes what is safe.' : 'Compares groups and records differences.'
    }${reads}`,
    typed: false,
  };
}

/** The latch holds back session ends until a person looks at the feed. */
export function clearBreakerConfirm(): ConfirmCopy {
  return {
    title: 'Clear the SCIM breaker?',
    confirmLabel: 'Clear',
    description: 'The next minute ends the sessions it held back. Check the feed first.',
    typed: false,
  };
}

/** A custom group goes from Polaris ID too; other apps lose it. */
export function deleteGroupConfirm(name: string): ConfirmCopy {
  return {
    title: `Delete ${name}?`,
    confirmLabel: 'Delete',
    description: 'Removes the group from Polaris ID. This cannot be undone.',
    typed: true,
  };
}

export function endRuleConfirm(org: string): ConfirmCopy {
  return {
    title: `End the rule for ${org}?`,
    confirmLabel: 'End rule',
    description: 'Its members leave the group at the next sync.',
    typed: false,
  };
}

/** Offboarding ends a person's access everywhere; the dry-run plan is the body, the name is typed. */
export function offboardConfirm(name: string): ConfirmCopy & { word: string } {
  return {
    title: `Offboard ${name}?`,
    confirmLabel: 'Offboard',
    description: 'Ends this access and signs them out.',
    typed: true,
    word: name.length <= 24 ? name : 'offboard',
  };
}

/** Make a platform admin: full access to every org and the platform; every admin is emailed. */
export const makeAdminConfirm = (person: string): ConfirmCopy => ({
  title: `Make ${person} a platform admin?`,
  confirmLabel: 'Make admin',
  description: 'Full access to every org and the platform. Every admin is emailed.',
  typed: false,
});

/** An admin already in the Polaris ID group: PassBook adopts them. */
export const confirmAdminConfirm = (person: string): ConfirmCopy => ({
  title: `Confirm ${person} as platform admin?`,
  confirmLabel: 'Confirm',
  description: 'Full access to every org and the platform. Every admin is emailed.',
  typed: false,
});

/** Remove a platform admin: PassBook ends the grant and signs them out; every admin is emailed. */
export const removeAdminConfirm = (person: string): ConfirmCopy => ({
  title: `Remove ${person} as platform admin?`,
  confirmLabel: 'Remove',
  description: 'They are signed out at once. Every admin is emailed.',
  typed: false,
});

/** An admin added in Polaris ID, or seeded: removes the Polaris ID group membership too. */
export const removeExternalAdminConfirm = (person: string): ConfirmCopy => ({
  title: `Remove ${person} from Polaris ID?`,
  confirmLabel: 'Remove',
  description: 'They leave the Polaris ID admin group.',
  typed: false,
});
