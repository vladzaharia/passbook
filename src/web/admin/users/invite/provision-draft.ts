import { useState } from 'react';
import type { OrgRole } from '@/shared/contracts/org-membership.ts';
import { InvitationEmailSchema } from '@/shared/contracts/org-membership.ts';
import { CreateOrgSchema } from '@/shared/contracts/orgs.ts';
import type { CreatePlatformInvitation } from '@/shared/contracts/platform-invitations.ts';
import { PROVISION_COPY as COPY } from '@/shared/copy/platform-invite.ts';
import { slugify } from '../../orgs/create-org-dialog.tsx';
import type { RoleKey } from './provision-roles.ts';
import { stashedDraft } from './provision-stash.ts';

const PRESET = CreateOrgSchema.shape.preset;
const SLUG = /^[a-z0-9][a-z0-9-]{1,63}$/;

/** Plans a new organization may start on: the sandbox, the unlimited legacy and the personal plans are bound to other kinds of org. */
export const NOT_OFFERED = ['developer', 'legacy', 'personal'] as const;
export const DEFAULT_PRESET = 'standard';

export interface OrgRow {
  mode: 'existing' | 'new';
  orgId: string | undefined;
  orgLabel: string | undefined;
  roles: OrgRole[];
  newName: string;
  newSlug: string;
  slugEdited: boolean;
  preset: string;
}

export interface ProvisionDraft {
  email: string;
  name: string;
  roles: Record<RoleKey, boolean>;
  /** One row today: the contract takes one organization per invitation. */
  orgs: OrgRow[];
}

export const emptyRow = (org?: { id: string; name: string }): OrgRow => ({
  mode: 'existing',
  orgId: org?.id,
  orgLabel: org?.name,
  roles: org ? ['pass_operator'] : [],
  newName: '',
  newSlug: '',
  slugEdited: false,
  preset: DEFAULT_PRESET,
});

export const emptyDraft = (org?: { id: string; name: string }): ProvisionDraft => ({
  email: '',
  name: '',
  roles: { developer: false, console: Boolean(org), personal: false },
  orgs: [emptyRow(org)],
});

/** What the org step still needs from the plan of the chosen organization. */
export interface SeatState {
  full: boolean;
  loading: boolean;
}

/** The draft and its setters; `setNewName` keeps the slug following the name until it is typed. */
export function useProvisionDraft(org?: { id: string; name: string }) {
  const [draft, setDraft] = useState(() => {
    const saved = stashedDraft();
    return saved && Array.isArray(saved.orgs) ? saved : emptyDraft(org);
  });
  const patch = (next: Partial<ProvisionDraft>) => setDraft((d) => ({ ...d, ...next }));
  const setRole = (key: RoleKey, on: boolean) =>
    setDraft((d) => ({ ...d, roles: { ...d.roles, [key]: on } }));
  const patchRow = (index: number, next: Partial<OrgRow>) =>
    setDraft((d) => ({ ...d, orgs: d.orgs.map((o, i) => (i === index ? { ...o, ...next } : o)) }));
  return {
    draft,
    patch,
    setRole,
    patchRow,
    reset: () => setDraft(emptyDraft(org)),
    setNewName: (index: number, newName: string) =>
      setDraft((d) => ({
        ...d,
        orgs: d.orgs.map((o, i) =>
          i === index
            ? { ...o, newName, ...(o.slugEdited ? {} : { newSlug: slugify(newName) }) }
            : o,
        ),
      })),
  };
}

export const needsOrg = (d: ProvisionDraft) => d.roles.console;
export const anyRole = (d: ProvisionDraft) =>
  d.roles.developer || d.roles.console || d.roles.personal;

/** Blocking problems per step, a pure function of the draft. */
export function provisionErrors(d: ProvisionDraft, seat: SeatState, plansLoading: boolean) {
  const clean = (o: Record<string, string | undefined>) =>
    Object.fromEntries(Object.entries(o).filter(([, v]) => v));
  const row = d.orgs[0];
  const existing = row?.mode === 'existing';
  const fresh = row?.mode === 'new';
  return {
    person: clean({
      email: InvitationEmailSchema.safeParse(d.email).success ? undefined : COPY.email,
    }),
    access: clean({ access: anyRole(d) ? undefined : COPY.noRole }),
    org: needsOrg(d)
      ? clean({
          orgId: existing
            ? row.orgId
              ? seat.full
                ? COPY.seatsFull
                : undefined
              : COPY.chooseOrg
            : undefined,
          wait:
            (existing && row.orgId && seat.loading) || (fresh && plansLoading) ? 'wait' : undefined,
          roles: existing && row.roles.length === 0 ? 'Choose a role.' : undefined,
          name: fresh && !row.newName.trim() ? 'Required.' : undefined,
          slug:
            fresh && !SLUG.test(row.newSlug)
              ? 'Use 2 to 64 lowercase letters, digits or hyphens.'
              : undefined,
        })
      : {},
  };
}

/** The request body; `personal` and `developer` are sent explicitly. */
export function provisionBody(d: ProvisionDraft): Record<string, unknown> {
  const row = d.orgs[0];
  const preset = PRESET.safeParse(row?.preset);
  const org: CreatePlatformInvitation['org'] =
    !needsOrg(d) || !row
      ? undefined
      : row.mode === 'existing' && row.orgId
        ? { mode: 'existing', orgId: row.orgId, roles: row.roles }
        : row.mode === 'new'
          ? {
              mode: 'new',
              name: row.newName.trim(),
              slug: row.newSlug,
              ...(preset.success && preset.data ? { preset: preset.data } : {}),
            }
          : undefined;
  const name = d.name.trim();
  return {
    email: d.email.trim(),
    ...(name ? { name } : {}),
    groups: [],
    developer: d.roles.developer,
    support: false,
    personal: d.roles.personal,
    ...(org ? { org } : {}),
  };
}
