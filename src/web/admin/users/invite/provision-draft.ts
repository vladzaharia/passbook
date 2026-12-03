import { useState } from 'react';
import type { OrgRole } from '@/shared/contracts/org-membership.ts';
import { InvitationEmailSchema } from '@/shared/contracts/org-membership.ts';
import { CreateOrgSchema } from '@/shared/contracts/orgs.ts';
import {
  type CreatePlatformInvitation,
  PLATFORM_INVITATION_MAX_GROUPS,
} from '@/shared/contracts/platform-invitations.ts';
import { PROVISION_COPY } from '@/shared/copy/platform-invite.ts';
import { slugify } from '../../orgs/create-org-dialog.tsx';
import { stashedDraft } from './provision-stash.ts';

export type OrgMode = 'none' | 'existing' | 'new';

const PRESET = CreateOrgSchema.shape.preset;
const SLUG = /^[a-z0-9][a-z0-9-]{1,63}$/;

export interface ProvisionDraft {
  email: string;
  name: string;
  developer: boolean;
  support: boolean;
  /** Wanted; it only counts with developer access or an organization. */
  personalWanted: boolean;
  groups: string[];
  orgMode: OrgMode;
  orgId: string | undefined;
  orgLabel: string | undefined;
  roles: OrgRole[];
  newName: string;
  newSlug: string;
  slugEdited: boolean;
  preset: string;
}

export const emptyDraft = (org?: { id: string; name: string }): ProvisionDraft => ({
  email: '',
  name: '',
  developer: false,
  support: false,
  personalWanted: true,
  groups: [],
  orgMode: org ? 'existing' : 'none',
  orgId: org?.id,
  orgLabel: org?.name,
  roles: org ? ['pass_operator'] : [],
  newName: '',
  newSlug: '',
  slugEdited: false,
  preset: 'standard',
});

/** The draft and its setters; `patch` merges, `setNewName` keeps the slug following the name until it is typed. */
export function useProvisionDraft(org?: { id: string; name: string }) {
  const [draft, setDraft] = useState(() => stashedDraft() ?? emptyDraft(org));
  const patch = (next: Partial<ProvisionDraft>) => setDraft((d) => ({ ...d, ...next }));
  return {
    draft,
    patch,
    reset: () => setDraft(emptyDraft(org)),
    setNewName: (newName: string) =>
      setDraft((d) => ({ ...d, newName, ...(d.slugEdited ? {} : { newSlug: slugify(newName) }) })),
  };
}

export const hasOrg = (d: ProvisionDraft) => d.orgMode !== 'none';
/** Personal org needs developer access or an organization. */
export const personalOn = (d: ProvisionDraft) => d.personalWanted && (d.developer || hasOrg(d));
export const nothingChosen = (d: ProvisionDraft) =>
  !d.developer && !d.support && d.groups.length === 0 && !hasOrg(d);

/** Support alone cannot sign in: it needs developer access or an organization. */
export const supportAlone = (d: ProvisionDraft) => d.support && !d.developer && !hasOrg(d);

/** Blocking problems per step, a pure function of the draft. */
export function provisionErrors(d: ProvisionDraft) {
  const clean = (o: Record<string, string | undefined>) =>
    Object.fromEntries(Object.entries(o).filter(([, v]) => v));
  return {
    person: clean({
      email: InvitationEmailSchema.safeParse(d.email).success ? undefined : PROVISION_COPY.email,
    }),
    access: clean({
      groups:
        d.groups.length > PLATFORM_INVITATION_MAX_GROUPS
          ? `Choose at most ${PLATFORM_INVITATION_MAX_GROUPS} groups.`
          : undefined,
    }),
    org: clean({
      none: nothingChosen(d)
        ? PROVISION_COPY.nothing
        : supportAlone(d)
          ? PROVISION_COPY.supportAlone
          : undefined,
      orgId: d.orgMode === 'existing' && !d.orgId ? 'Choose an organization.' : undefined,
      roles: d.orgMode === 'existing' && d.roles.length === 0 ? 'Choose a role.' : undefined,
      name: d.orgMode === 'new' && !d.newName.trim() ? 'Required.' : undefined,
      slug:
        d.orgMode === 'new' && !SLUG.test(d.newSlug)
          ? 'Use 2 to 64 lowercase letters, digits or hyphens.'
          : undefined,
      preset:
        d.orgMode === 'new' && !PRESET.safeParse(d.preset).success ? 'Choose a plan.' : undefined,
    }),
  };
}

/** The request body; `personal` is sent as the effective value. */
export function provisionBody(d: ProvisionDraft): Record<string, unknown> {
  const preset = PRESET.safeParse(d.preset);
  const org: CreatePlatformInvitation['org'] =
    d.orgMode === 'existing' && d.orgId
      ? { mode: 'existing', orgId: d.orgId, roles: d.roles }
      : d.orgMode === 'new'
        ? {
            mode: 'new',
            name: d.newName.trim(),
            slug: d.newSlug,
            ...(preset.success && preset.data ? { preset: preset.data } : {}),
          }
        : undefined;
  const name = d.name.trim();
  return {
    email: d.email.trim(),
    ...(name ? { name } : {}),
    groups: d.groups,
    developer: d.developer,
    support: d.support,
    personal: personalOn(d),
    ...(org ? { org } : {}),
  };
}
