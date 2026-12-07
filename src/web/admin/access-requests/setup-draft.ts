import type { AccessRequestDetail } from '@/shared/contracts/access-requests.ts';
import { slugify } from '../orgs/create-org-dialog.tsx';
import {
  DEFAULT_PRESET,
  emptyDraft,
  type ProvisionDraft,
} from '../users/invite/provision-draft.ts';

/** The New user wizard's draft for a request: the person, Console Access, and one new organization. */
export function setupDraft(r: AccessRequestDetail, offered: ReadonlySet<string>): ProvisionDraft {
  const base = emptyDraft();
  const [row] = base.orgs;
  return {
    ...base,
    name: r.name,
    email: r.email,
    roles: { ...base.roles, console: true },
    orgs: [
      {
        ...(row as NonNullable<typeof row>),
        mode: 'new',
        orgId: undefined,
        orgLabel: undefined,
        roles: [],
        newName: r.orgName,
        newSlug: slugify(r.orgName),
        slugEdited: false,
        preset: offered.has(r.plan) ? r.plan : DEFAULT_PRESET,
        staff: false,
      },
    ],
    accessRequestId: r.id,
  };
}
