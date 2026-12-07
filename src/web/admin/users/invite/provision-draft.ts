import { useState } from 'react';
import type { z } from 'zod';
import type { OrgRole } from '@/shared/contracts/org-membership.ts';
import { InvitationEmailSchema } from '@/shared/contracts/org-membership.ts';
import { CreateOrgSchema } from '@/shared/contracts/orgs.ts';
import type { CreatePlatformInvitationSchema } from '@/shared/contracts/platform-invitations.ts';
import { PROVISION_COPY as COPY } from '@/shared/copy/platform-invite.ts';
import { slugify } from '../../orgs/create-org-dialog.tsx';
import type { RowSeats } from './org-seats.ts';
import { ADMIN_SELECTS, type RoleKey } from './provision-roles.ts';
import { stashedDraftFor } from './provision-stash.ts';

const PRESET = CreateOrgSchema.shape.preset;
const SLUG = /^[a-z0-9][a-z0-9-]{1,63}$/;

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
  /** Also link the person as scan staff here; from the second row on it can be turned off. */
  staff: boolean;
}

export interface ProvisionDraft {
  email: string;
  name: string;
  roles: Record<RoleKey, boolean>;
  orgs: OrgRow[];
  /** The access request this invitation answers; rides the stash through a step-up. */
  accessRequestId?: string | undefined;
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
  staff: true,
});

export const emptyDraft = (org?: { id: string; name: string }): ProvisionDraft => ({
  email: '',
  name: '',
  roles: {
    platformAdmin: false,
    developer: false,
    console: Boolean(org),
    staff: false,
    personal: false,
  },
  orgs: [emptyRow(org)],
});

/** What the org step still needs from the plan of the chosen organization. */
export interface SeatState {
  full: boolean;
  loading: boolean;
}

/** The draft and its setters; `setNewName` keeps the slug following the name until it is typed. */
export function useProvisionDraft(org?: { id: string; name: string }, seed?: ProvisionDraft) {
  const [draft, setDraft] = useState(() => {
    const saved = stashedDraftFor(seed?.accessRequestId);
    return saved && Array.isArray(saved.orgs) && saved.roles ? saved : (seed ?? emptyDraft(org));
  });
  const patch = (next: Partial<ProvisionDraft>) => setDraft((d) => ({ ...d, ...next }));
  const setRoleOn = (key: RoleKey, on: boolean) => {
    setDraft((d) => {
      const roles = { ...d.roles, [key]: on };
      // Platform Admin selects the others.
      if (key === 'platformAdmin' && on) for (const k of ADMIN_SELECTS) roles[k] = true;
      // A new organization needs an admin, so without Console every row is an existing one.
      const orgs =
        roles.console || roles.staff
          ? roles.console
            ? d.orgs
            : d.orgs.map((o): OrgRow => (o.mode === 'new' ? { ...o, mode: 'existing' } : o))
          : [emptyRow()];
      return { ...d, roles, orgs };
    });
  };
  const addRow = () => setDraft((d) => ({ ...d, orgs: [...d.orgs, emptyRow()] }));
  const removeRow = (index: number) =>
    setDraft((d) => ({
      ...d,
      orgs: d.orgs.length > 1 ? d.orgs.filter((_, i) => i !== index) : d.orgs,
    }));
  const patchRow = (index: number, next: Partial<OrgRow>) =>
    setDraft((d) => ({ ...d, orgs: d.orgs.map((o, i) => (i === index ? { ...o, ...next } : o)) }));
  return {
    draft,
    patch,
    setRole: setRoleOn,
    patchRow,
    addRow,
    removeRow,
    reset: () => setDraft(seed ?? emptyDraft(org)),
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

/** Console or Staff needs organizations; Platform Admin reaches every one and names none. */
export const needsOrg = (d: ProvisionDraft) =>
  !d.roles.platformAdmin && (d.roles.console || d.roles.staff);
export const anyRole = (d: ProvisionDraft) =>
  d.roles.platformAdmin ||
  d.roles.developer ||
  d.roles.console ||
  d.roles.staff ||
  d.roles.personal;

/** Whether the person is linked as staff in the row: Staff chosen, and not turned off for a later row. */
export const rowStaff = (d: ProvisionDraft, index: number) =>
  d.roles.staff && (index === 0 || (d.orgs[index]?.staff ?? false));

/** Blocking problems per step, a pure function of the draft; errors of a later row are keyed `<index>.<field>`. */
export function provisionErrors(
  d: ProvisionDraft,
  seats: readonly RowSeats[],
  plansLoading: boolean,
) {
  const clean = (o: Record<string, string | undefined>) =>
    Object.fromEntries(Object.entries(o).filter(([, v]) => v));
  const org: Record<string, string | undefined> = {};
  if (needsOrg(d)) {
    d.orgs.forEach((row, i) => {
      const at = (f: string) => (i === 0 ? f : `${i}.${f}`);
      const seat = seats[i];
      if (row.mode === 'existing') {
        if (!row.orgId) org[at('orgId')] = COPY.chooseOrg;
        else if (d.roles.console && seat?.members.full) org[at('orgId')] = COPY.seatsFull;
        else if (rowStaff(d, i) && seat?.staff.full) org[at('orgId')] = COPY.staffSeatsFull;
        if (row.orgId && (seat?.members.loading || seat?.staff.loading))
          org[at('wait')] = COPY.wait;
        if (d.roles.console && row.roles.length === 0) org[at('roles')] = COPY.noRole;
      } else {
        if (plansLoading) org[at('wait')] = COPY.wait;
        if (!row.newName.trim()) org[at('name')] = COPY.required;
        if (!SLUG.test(row.newSlug)) org[at('slug')] = COPY.slugFormat;
      }
    });
    const ids = d.orgs.flatMap((r) => (r.mode === 'existing' && r.orgId ? [r.orgId] : []));
    if (new Set(ids).size < ids.length) org.orgId = COPY.orgTwice;
  }
  return {
    person: clean({
      email: InvitationEmailSchema.safeParse(d.email).success ? undefined : COPY.email,
    }),
    access: clean({ access: anyRole(d) ? undefined : COPY.noRole }),
    org: clean(org),
  };
}

type InvitationOrgs = NonNullable<z.input<typeof CreatePlatformInvitationSchema>['orgs']>;

/** The request body; `personal`, `developer` and `platformAdmin` are sent explicitly. */
export function provisionBody(d: ProvisionDraft): Record<string, unknown> {
  const orgs: InvitationOrgs = needsOrg(d)
    ? d.orgs.flatMap((row, i): InvitationOrgs => {
        const staff = rowStaff(d, i);
        // Staff without Console Access is a scan-only link: no roles, no membership.
        if (row.mode === 'existing')
          return row.orgId
            ? [
                {
                  mode: 'existing',
                  orgId: row.orgId,
                  ...(d.roles.console ? { roles: row.roles } : {}),
                  staff,
                },
              ]
            : [];
        const preset = PRESET.safeParse(row.preset);
        return [
          {
            mode: 'new',
            name: row.newName.trim(),
            slug: row.newSlug,
            ...(preset.success && preset.data ? { preset: preset.data } : {}),
            staff,
          },
        ];
      })
    : [];
  const name = d.name.trim();
  return {
    email: d.email.trim(),
    ...(name ? { name } : {}),
    groups: [],
    developer: d.roles.developer,
    personal: d.roles.personal,
    platformAdmin: d.roles.platformAdmin,
    ...(orgs.length > 0 ? { orgs } : {}),
    ...(d.accessRequestId ? { accessRequestId: d.accessRequestId } : {}),
  };
}
