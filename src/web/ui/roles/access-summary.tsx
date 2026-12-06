import { Building2, ChevronDown, FlaskConical, User } from 'lucide-react';
import { useId, useState } from 'react';
import type { z } from 'zod';
import type {
  MyAccess,
  MyAccessAreaSchema,
  MyAccessLevelSchema,
  MyAccessOpensSchema,
  MyAccessOrgSchema,
  MyAccessPlatformRoleIdSchema,
} from '@/shared/contracts/me-access.ts';
import { cn } from '@/web/lib/cn.ts';
import { formatDateTime, formatDay } from '@/web/lib/format.ts';
import { Badge } from '../badge.tsx';
import { PlanIcon } from '../plan-icon.tsx';
import { RoleIcon } from '../role-icon.tsx';
import { RoleSummary } from './role-chip.tsx';

type Org = z.infer<typeof MyAccessOrgSchema>;
type Area = z.infer<typeof MyAccessAreaSchema>;
type Level = z.infer<typeof MyAccessLevelSchema>;
type Opens = z.infer<typeof MyAccessOpensSchema>;
type PlatformRole = z.infer<typeof MyAccessPlatformRoleIdSchema>;

const PLATFORM_LABELS: Record<PlatformRole, string> = {
  platform_admin: 'Platform Admin',
  developer: 'Developer Access',
  console: 'Console Access',
  staff: 'Staff',
  personal: 'Personal',
  beta: 'Beta Access',
};
const OPENS_LABELS: Record<Opens, string> = {
  console: 'Console',
  developers: 'Developers',
  workbench: 'Workbench',
  sandbox: 'Sandbox',
  scanner: 'Scanner',
  personal_org: 'Personal organization',
  early_features: 'Early features',
  all_orgs: 'Every organization',
};
const AREA_LABELS: Record<Area, string> = {
  passes: 'Passes',
  templates: 'Templates',
  messages: 'Messages',
  scanning: 'Scanning',
  team: 'Team',
  billing: 'Billing',
  integrations: 'Integrations',
};
const LEVEL_LABELS: Record<Level, string> = {
  none: 'None',
  view: 'View',
  act: 'Act',
  manage: 'Manage',
};
const LEVEL_PIPS: Record<Level, number> = { none: 0, view: 1, act: 2, manage: 3 };
const STATIONS = {
  door: { label: 'Door', icon: 'door' },
  desk: { label: 'Desk', icon: 'desk' },
  manager: { label: 'Manager', icon: 'station_manager' },
} as const;
const PLATFORM_VIA: Record<MyAccess['platform'][number]['via'], string> = {
  admin: 'Platform Admin',
  grant: 'Granted',
  group: 'Polaris ID group',
  staff_link: 'Staff link',
};
const ORG_VIA: Record<Org['via']['kind'], string> = {
  invitation: 'Invited',
  personal: 'Created at first sign-in',
  sponsor: 'Sponsored',
  staff: 'Staff link',
};
const KIND_LABELS: Record<Org['kind'], string> = {
  org: 'Organization',
  personal: 'Personal',
  sandbox: 'Sandbox',
};

const LABEL = 'text-xs font-semibold uppercase tracking-wider text-fg-muted';
const FOCUS = 'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus';

/** The count the card header shows: platform roles plus organization rows. */
export function accessCount(access: MyAccess): number {
  return access.platform.length + access.orgs.length;
}

function Pips({ level }: { level: Level }) {
  const on = LEVEL_PIPS[level];
  return (
    <span aria-hidden className="flex h-3 items-end gap-0.5">
      {[4, 8, 12].map((h, i) => (
        <i
          key={h}
          style={{ height: h }}
          className={cn('w-1 rounded-[1px] bg-accent', i < on ? 'opacity-100' : 'opacity-20')}
        />
      ))}
    </span>
  );
}

function AreaStrip({ areas }: { areas: Org['areas'] }) {
  return (
    <dl className="m-0 grid grid-cols-[repeat(auto-fill,minmax(6.5rem,1fr))] gap-2">
      {areas.map(({ area, level }) => (
        <div
          key={area}
          data-level={level}
          className={cn(
            'flex min-w-0 flex-col gap-1 rounded-lg border border-border px-2.5 py-2',
            level === 'none' && 'opacity-60',
          )}
        >
          <dt className="truncate text-xs font-medium text-fg-strong">{AREA_LABELS[area]}</dt>
          <dd className="m-0 flex items-center gap-1.5 text-xs text-fg-muted">
            <Pips level={level} />
            {LEVEL_LABELS[level]}
          </dd>
        </div>
      ))}
    </dl>
  );
}

function StaffChip({ staff }: { staff: NonNullable<Org['staff']> }) {
  const s = STATIONS[staff.station];
  return (
    <Badge data-staff-chip={staff.station} className="border-dashed">
      <RoleIcon id={s.icon} size={14} />
      {s.label}
    </Badge>
  );
}

function OrgRow({ org, defaultOpen }: { org: Org; defaultOpen: boolean }) {
  const [open, setOpen] = useState(defaultOpen);
  const body = useId();
  const roles = [...(org.level ? [org.level] : []), ...org.addOns];
  return (
    <li data-open={open} className="border-t border-border">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={body}
        onClick={() => setOpen((v) => !v)}
        className={cn(
          'flex min-h-16 w-full cursor-pointer flex-wrap items-center gap-x-3 gap-y-2 px-4 py-2.5 text-left transition-[background-color] duration-(--wl-dur-hover) ease-(--wl-ease-move) hover:bg-state-hover-tint',
          FOCUS,
        )}
      >
        <span className="inline-flex size-9 shrink-0 items-center justify-center rounded-[10px] border border-border text-fg-muted">
          {org.plan ? (
            <PlanIcon id={org.plan.id} className="size-6" />
          ) : (
            <RoleIcon id={org.kind === 'personal' ? 'personal' : 'console'} size={20} />
          )}
        </span>
        <span className="flex min-w-0 flex-1 basis-36 flex-col">
          <span className="truncate text-sm font-semibold text-fg-strong">{org.name}</span>
          <span className="truncate text-xs text-fg-muted">
            {org.plan?.name ?? KIND_LABELS[org.kind]}
          </span>
        </span>
        <span className="flex min-w-0 flex-wrap items-center justify-end gap-1.5 max-[30rem]:order-last max-[30rem]:basis-full max-[30rem]:justify-start max-[30rem]:pl-12">
          {roles.length ? <RoleSummary roles={roles} /> : null}
          {org.staff ? <StaffChip staff={org.staff} /> : null}
          {org.kind === 'personal' ? (
            <Badge tone="accent">
              <User aria-hidden />
              Personal
            </Badge>
          ) : null}
          {org.testOnly ? (
            <Badge tone="warning">
              <FlaskConical aria-hidden />
              Test only
            </Badge>
          ) : null}
        </span>
        <ChevronDown
          aria-hidden
          className={cn(
            'size-4 shrink-0 text-fg-muted transition-transform duration-(--wl-dur-indicator) ease-(--wl-ease-spring) motion-reduce:transition-none',
            open && 'rotate-180',
          )}
        />
      </button>
      <div
        id={body}
        inert={!open}
        className={cn(
          'grid transition-[grid-template-rows] duration-(--wl-dur-enter) ease-(--wl-ease-move) motion-reduce:transition-none',
          open ? 'grid-rows-[1fr]' : 'grid-rows-[0fr]',
        )}
      >
        <div className="min-h-0 overflow-hidden">
          <div className="flex flex-col gap-3 px-4 pb-4 pt-1">
            <AreaStrip areas={org.areas} />
            <p className="m-0 flex flex-wrap items-center gap-x-2 text-xs text-fg-muted">
              <b className="font-medium text-fg-strong">
                {org.staff && org.via.kind === 'staff' ? 'Staff link' : ORG_VIA[org.via.kind]}
              </b>
              <time className="tabular-nums">{formatDateTime(org.via.at)}</time>
            </p>
          </div>
        </div>
      </div>
    </li>
  );
}

/**
 * What a person can reach: platform roles, then each organization (plan icon, roles, staff chip)
 * expanding to area levels. Renders rows only; the caller supplies the card and its header.
 */
export function AccessSummary({ access, className }: { access: MyAccess; className?: string }) {
  const orgs = access.orgs;
  const firstOpen = orgs.length === 1 ? 0 : -1;
  return (
    <div className={cn('flex flex-col', className)} data-access-summary>
      {access.platform.length ? (
        <section aria-label="Platform">
          <h3 className={cn(LABEL, 'm-0 px-4 pb-1.5 pt-3')}>Platform</h3>
          <ul className="m-0 list-none p-0">
            {access.platform.map((p) => (
              <li
                key={p.role}
                data-platform-role={p.role}
                className="flex min-h-14 flex-wrap items-center gap-x-3 gap-y-1 border-t border-border px-4 py-2"
              >
                <span className="inline-flex size-9 shrink-0 items-center justify-center rounded-[10px] border border-border text-accent-fg">
                  <RoleIcon id={p.role} size={20} />
                </span>
                <span className="flex min-w-0 flex-1 basis-36 flex-col">
                  <span className="truncate text-sm font-semibold text-fg-strong">
                    {PLATFORM_LABELS[p.role]}
                  </span>
                  <span className="truncate text-xs text-fg-muted">
                    {p.opens.map((o) => OPENS_LABELS[o]).join(', ')}
                  </span>
                </span>
                <span className="whitespace-nowrap text-xs tabular-nums text-fg-muted">
                  {p.since ? `Since ${formatDay(p.since)}` : PLATFORM_VIA[p.via]}
                </span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      {access.allOrgs || orgs.length ? (
        <section aria-label="Organizations">
          <h3
            className={cn(
              LABEL,
              'm-0 px-4 pb-1.5 pt-3',
              access.platform.length && 'border-t border-border',
            )}
          >
            Organizations
          </h3>
          <ul className="m-0 list-none p-0">
            {access.allOrgs ? (
              <li
                data-all-orgs
                className="flex min-h-16 items-center gap-3 border-t border-border px-4 py-2.5"
              >
                <span className="inline-flex size-9 shrink-0 items-center justify-center rounded-[10px] border border-border text-fg-muted">
                  <Building2 aria-hidden className="size-5" />
                </span>
                <span className="min-w-0 flex-1 truncate text-sm font-semibold text-fg-strong">
                  All organizations
                </span>
                <RoleSummary roles={['org_admin']} />
              </li>
            ) : null}
            {orgs.map((org, i) => (
              <OrgRow key={org.id} org={org} defaultOpen={i === firstOpen} />
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}
