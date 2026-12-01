import { Link } from '@tanstack/react-router';
import { Globe, Layers, RefreshCw, User } from 'lucide-react';
import type { ReactNode } from 'react';
import type { OrgMembership } from '@/shared/contracts/org-membership.ts';
import { cn } from '../../lib/cn.ts';
import { useMode } from '../../lib/mode.ts';
import { useAdminScope, useOrgScope } from '../../lib/org-filter.tsx';
import { canUseAllScope } from '../../lib/org-lists.ts';
import { orgPath } from '../../lib/scope.ts';
import { useSession } from '../../lib/session.ts';
import { Button } from '../button.tsx';
import { EntityAvatar } from '../entity.tsx';
import { OrgPicker, type PickerGroup } from './org-picker.tsx';
import { PickerMeta } from './org-picker-face.tsx';

const MARK = 'flex shrink-0 items-center justify-center bg-accent-subtle text-accent-fg';
/** 24 in rows and the switcher; 48 on the chooser's cards. */
const MARK_SIZE = {
  24: 'size-6 rounded-md [&_svg]:size-4',
  48: 'size-12 rounded-lg [&_svg]:size-6',
} as const;
type MarkSize = keyof typeof MARK_SIZE;

export function PlatformMark({ size = 24 }: { size?: MarkSize }) {
  return (
    <span className={cn(MARK, MARK_SIZE[size])}>
      <Globe aria-hidden />
    </span>
  );
}

export function AllOrgsMark({ size = 24 }: { size?: MarkSize }) {
  return (
    <span className={cn(MARK, MARK_SIZE[size])}>
      <Layers aria-hidden />
    </span>
  );
}

export function PersonalMark({ size = 24 }: { size?: MarkSize }) {
  return (
    <span className={cn(MARK, MARK_SIZE[size])}>
      <User aria-hidden />
    </span>
  );
}

/** The mark of an organization as a scope: the user tile for a personal one, else its avatar. */
export function OrgMark({
  org,
  size = 24,
}: {
  org: Pick<OrgMembership, 'orgId' | 'orgName' | 'personal'>;
  size?: MarkSize;
}) {
  return org.personal ? (
    <PersonalMark size={size} />
  ) : (
    <EntityAvatar
      kind="org"
      id={org.orgId}
      name={org.orgName}
      size={size}
      className={size === 48 ? 'text-xl' : undefined}
    />
  );
}

/**
 * Heads the sidebar: Platform (platform admins), then the principal's organizations. Choosing
 * one opens the same section there when it has it. The URL is the scope; this only navigates.
 */
export function ScopeSwitcher({ onNavigate }: { onNavigate?: () => void }) {
  const scope = useAdminScope();
  const { isAdmin } = useSession();
  const {
    choices: memberships,
    membership,
    switchScope,
    switchAll,
    memberships: grants,
    isLoading,
    isError,
    refetch,
  } = useOrgScope();
  const testMode = useMode() === 'test';
  if (isLoading) {
    return (
      <p role="status" className="flex h-9 items-center text-xs text-fg-muted">
        Loading organizations…
      </p>
    );
  }
  if (isError && !isAdmin) {
    return (
      <Button
        variant="outline"
        size="sm"
        iconStart={<RefreshCw aria-hidden />}
        onClick={() => void refetch()}
      >
        Retry organizations
      </Button>
    );
  }
  // Platform is a scope only for platform admins; anyone else is offered their organizations.
  const platform = scope?.kind === 'platform' && isAdmin;
  const all = scope?.kind === 'all' && canUseAllScope(grants);
  const name = all
    ? 'All organizations'
    : platform
      ? 'Platform'
      : (membership?.orgName ?? undefined);
  const icon = all ? (
    <AllOrgsMark />
  ) : platform ? (
    <PlatformMark />
  ) : membership ? (
    <OrgMark org={membership} />
  ) : null;
  const personal = memberships.find((m) => m.personal);
  const others = memberships.filter((m) => !m.personal);
  const choose = (run: () => void) => () => {
    onNavigate?.();
    run();
  };
  const failed = isError ? (
    <span role="alert" className="sr-only">
      Could not load organization access.
    </span>
  ) : null;
  // One reachable scope: a label, not a menu; from outside it, a link into it.
  const only = !isAdmin && memberships.length === 1 ? memberships[0] : undefined;
  if (only && !name) {
    return (
      <Link
        to={orgPath(only.orgId)}
        onClick={onNavigate}
        className="flex h-9 min-w-0 items-center gap-2 rounded-md text-sm font-medium text-fg-strong hover:underline"
      >
        {failed}
        <OrgMark org={only} />
        <span className="truncate">{only.orgName}</span>
      </Link>
    );
  }
  if ((isAdmin ? 1 : 0) + memberships.length <= 1 && name) {
    return (
      <p className="flex h-9 min-w-0 items-center gap-2 text-sm font-medium text-fg-strong">
        {failed}
        {icon}
        <span className="truncate">{name}</span>
      </p>
    );
  }
  const opt = (key: string, label: string, mark: ReactNode, current: boolean, go: () => void) => ({
    key,
    label,
    icon: mark,
    current,
    onSelect: choose(go),
  });
  const top = [
    ...(isAdmin
      ? [opt('platform', 'Platform', <PlatformMark />, platform, () => switchScope(undefined))]
      : []),
    ...(personal
      ? [
          opt(
            personal.orgId,
            personal.orgName,
            <OrgMark org={personal} />,
            membership?.orgId === personal.orgId,
            () => switchScope(personal.orgId),
          ),
        ]
      : []),
  ];
  const rest = [
    ...(canUseAllScope(grants)
      ? [opt('all', 'All organizations', <AllOrgsMark />, all, switchAll)]
      : []),
    ...others.map((m) =>
      opt(m.orgId, m.orgName, <OrgMark org={m} />, membership?.orgId === m.orgId, () =>
        switchScope(m.orgId),
      ),
    ),
  ];
  const groups: PickerGroup[] = [
    ...(top.length ? [{ key: 'top', options: top }] : []),
    ...(rest.length ? [{ key: 'orgs', heading: 'Organizations', options: rest }] : []),
    ...(isError
      ? [
          {
            key: 'retry',
            actions: [
              {
                key: 'retry',
                label: 'Retry organizations',
                icon: <RefreshCw aria-hidden className="text-fg-muted" />,
                onSelect: () => void refetch(),
              },
            ],
          },
        ]
      : []),
  ];
  return (
    <>
      {failed}
      <OrgPicker
        icon={icon}
        name={name}
        label="Scope"
        groups={groups}
        meta={
          name && testMode && !all && !platform ? (
            <PickerMeta kind="Organization" mode="test" />
          ) : undefined
        }
      />
    </>
  );
}
