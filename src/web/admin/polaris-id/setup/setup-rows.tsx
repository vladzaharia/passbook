import { ArrowUpRight } from 'lucide-react';
import type { CSSProperties } from 'react';
import type { SetupItem } from '@/shared/contracts/idp-setup.ts';
import { IDP_COPY } from '@/shared/copy/idp.ts';
import { PROBLEM_LABEL } from '@/shared/copy/idp-platform.ts';
import {
  groupBlockText,
  SETUP_GROUP_ACTION,
  SETUP_GROUP_SUMMARY,
  SETUP_LABEL,
  SETUP_REASON,
  SETUP_ROW_STATE,
  setupRunbook,
} from '@/shared/copy/idp-setup.ts';
import { useChangeCount } from '@/web/lib/change-count.ts';
import { cn } from '@/web/lib/cn.ts';
import { humanizeStatus } from '@/web/lib/status.ts';
import { Button, StatusPill, StepMarker, type StepMarkerState } from '@/web/ui/index.ts';
import { type InstructionStep, Instructions } from '@/web/ui/instructions/instructions.tsx';
import { PAGE_COPY, SETUP_COPY, SIGNUP_KEY, signupValue } from '../copy.ts';

const roleName = (role: string): string =>
  (IDP_COPY.role as Record<string, string>)[role] ?? humanizeStatus(role);

/** One sentence for why an item waits or stops; nothing when it is simply done or still to do. */
export function reasonText(item: SetupItem): string | null {
  if (item.status === 'done') return null;
  const [word = '', detail] = (item.reason ?? '').split(':');
  if (!word) return null;
  if (word === 'after') {
    const dep = SETUP_LABEL[detail as keyof typeof SETUP_LABEL];
    return dep ? `${SETUP_COPY.waiting} ${dep}.` : null;
  }
  if (word.startsWith('rename_') && !SETUP_REASON[word]) return `${groupBlockText(item.reason)}.`;
  const base = SETUP_REASON[word];
  if (base && detail) return `${roleName(detail)} ${base}`;
  if (base) return base;
  if (item.key === 'polaris_settings') {
    const more = (item.counts?.reasons ?? 1) - 1;
    const text = PROBLEM_LABEL[word] ?? `${humanizeStatus(word)}.`;
    return more > 0 ? `${text} ${more} more.` : text;
  }
  return `${humanizeStatus(word)}.`;
}

const STATE: Record<SetupItem['status'], { marker: StepMarkerState; word: string }> = {
  done: { marker: 'done', word: 'Done' },
  needed: { marker: 'todo', word: SETUP_COPY.todo },
  blocked: { marker: 'invalid', word: SETUP_COPY.blocked },
};

function pillOf(item: SetupItem) {
  if (item.key === 'write_mode' && item.note)
    return (
      <StatusPill status={`idp_${item.note}`} tone={item.note === 'live' ? 'success' : 'info'} />
    );
  if (item.status === 'needed' && item.reason?.startsWith('after:')) return null;
  if (item.owner && item.status === 'blocked')
    return (
      <StatusPill status="setup_owner" tone="warning">
        {SETUP_COPY.owner}
      </StatusPill>
    );
  const tone =
    item.status === 'done' ? 'success' : item.status === 'blocked' ? 'danger' : 'warning';
  return (
    <StatusPill status={`setup_${item.status}`} tone={tone}>
      {STATE[item.status].word}
    </StatusPill>
  );
}

/** One line for what a to-do step will change: the groups by action in a fixed order, e.g. "Create 2 · Use 1". */
export function planText(item: SetupItem): string | null {
  if (item.status !== 'needed' || item.reason?.startsWith('after:')) return null;
  if (item.key !== 'groups') return null;
  const rows = item.rows ?? [];
  if (rows.some((r) => r.action)) {
    const parts = Object.entries(SETUP_GROUP_SUMMARY).flatMap(([action, word]) => {
      const n = rows.filter((r) => r.action === action).length;
      return n > 0 ? [`${word} ${n}`] : [];
    });
    return parts.length > 0 ? parts.join(' · ') : null;
  }
  // An older connector sends no actions: the platform admin group is never created.
  const todo = rows.filter((r) => r.state === 'needed' && r.key !== 'platform_admin');
  return todo.length > 0 ? `Create ${todo.length} ${todo.length === 1 ? 'group' : 'groups'}` : null;
}

/** The chip's word: the action, a rename with its old name, a blocked group (or a create past a blocked rename) with its reason. */
function groupWord(row: NonNullable<SetupItem['rows']>[number]): string {
  if (!row.action) return SETUP_ROW_STATE[row.state] ?? row.state;
  if (row.action === 'blocked') return groupBlockText(row.reason);
  const word = SETUP_GROUP_ACTION[row.action] ?? row.action;
  if (row.action === 'create' && row.reason) return `${word} · ${groupBlockText(row.reason)}`;
  return row.action === 'rename' && row.from ? `${word} from ${row.from}` : word;
}

/** Roles and alias groups with what PassBook did to each: aliases are only ever allowed, never placed. */
function GroupRows({ item }: { item: SetupItem }) {
  if (!item.rows?.length) return null;
  if (item.key === 'signup_settings')
    return (
      <ul aria-label={`${SETUP_LABEL[item.key]} detail`} className="mt-1.5 flex flex-col gap-1">
        {item.rows
          .filter((r) => r.from !== undefined && r.to !== undefined)
          .map((row) => (
            <li key={row.key} className="text-xs text-fg">
              {SIGNUP_KEY[row.key] ?? row.key}:{' '}
              <span className="text-fg-muted">{signupValue(row.from ?? '')}</span>
              {' → '}
              {signupValue(row.to ?? '')}
            </li>
          ))}
      </ul>
    );
  return (
    <ul aria-label={`${SETUP_LABEL[item.key]} detail`} className="mt-1.5 flex flex-wrap gap-1.5">
      {item.rows.map((row) => (
        <li
          key={row.key}
          className="inline-flex max-w-full flex-wrap items-center gap-x-1.5 rounded-md border border-border bg-surface px-2 py-0.5 text-xs text-fg"
        >
          <code className="font-mono">{row.name ?? row.key}</code>
          <span
            className={cn(
              'text-fg-muted',
              (row.state === 'needed' || row.action === 'blocked') && 'text-warning',
            )}
          >
            {groupWord(row)}
          </span>
        </li>
      ))}
    </ul>
  );
}

/** An owner step as instructions: where, what it needs, the link, and a check on the item's state. */
function OwnerSteps({
  item,
  reason,
  origin,
  runbook,
}: {
  item: SetupItem;
  reason: string | null;
  origin: string | null;
  runbook: string | null;
}) {
  const parts: InstructionStep['parts'][number][] = [];
  if (reason) parts.push({ t: 'text', text: reason });
  if (origin) parts.push({ t: 'link', label: PAGE_COPY.actions.openIdp, href: origin });
  if (runbook)
    parts.push({
      t: 'link',
      label: SETUP_COPY.runbookFor.replace('{item}', SETUP_LABEL[item.key]),
      href: runbook,
    });
  const step: InstructionStep = {
    id: item.key,
    title: SETUP_COPY.ownerTitle,
    where: SETUP_COPY.ownerWhere,
    parts,
    check: { state: 'idle', label: SETUP_COPY.ownerOpen },
  };
  return (
    <Instructions
      label={SETUP_COPY.ownerSteps.replace('{item}', SETUP_LABEL[item.key])}
      steps={[step]}
      className="mt-2"
    />
  );
}

/** One matrix item: marker, label, state, the reason, its groups and, for an owner step, its runbook. */
export function SetupRow({
  item,
  n,
  origin,
}: {
  item: SetupItem;
  n: number;
  origin: string | null;
}) {
  const changed = useChangeCount(item.status);
  const reason = reasonText(item);
  const plan = planText(item);
  const runbook =
    item.owner || item.key === 'write_mode' ? setupRunbook(item.key, item.reason) : null;
  const live = item.key === 'write_mode' && item.note === 'live';
  const ownerStep = item.owner === true && item.status === 'blocked';
  const links = runbook && !live && !ownerStep ? true : null;
  return (
    <li
      className="flex min-h-11 flex-wrap items-start gap-x-3 gap-y-1 py-3 first:pt-0 last:pb-0 sm:flex-nowrap"
      style={{ '--i': n } as CSSProperties}
    >
      <span className="flex size-6 shrink-0 items-center justify-center">
        <StepMarker
          size="sm"
          n={n + 1}
          state={STATE[item.status].marker}
          fresh={item.status === 'done' && changed > 0}
        />
      </span>
      <div className="min-w-0 flex-1">
        <div className="flex min-w-0 items-center gap-x-2 gap-y-1 @max-[24rem]:flex-wrap">
          <span className="min-w-0 text-sm text-fg-strong">{SETUP_LABEL[item.key]}</span>
          <span className="flex shrink-0 items-center gap-1.5">{pillOf(item)}</span>
        </div>
        {reason && !ownerStep ? <p className="text-xs text-fg-muted">{reason}</p> : null}
        {plan ? <p className="text-xs text-fg-muted">{plan}</p> : null}
        <GroupRows item={item} />
        {ownerStep ? (
          <OwnerSteps item={item} reason={reason} origin={origin} runbook={runbook} />
        ) : null}
      </div>
      {links ? (
        <div className="flex shrink-0 flex-wrap items-center gap-1 max-sm:basis-full max-sm:pl-9">
          {runbook && !live ? (
            <Button asChild variant="ghost" size="sm" iconEnd={<ArrowUpRight aria-hidden />}>
              <a
                href={runbook}
                target="_blank"
                rel="noreferrer"
                aria-label={`Runbook for ${SETUP_LABEL[item.key]}`}
              >
                Runbook
              </a>
            </Button>
          ) : null}
        </div>
      ) : null}
    </li>
  );
}
