import { SCAN_HELP_LIFETIME_MS } from '@/shared/contracts/scan-help.ts';
import { SwitchRow } from '@/web/ui/index.ts';
import type { SessionDraft } from './draft.ts';

const LIFETIMES = [
  ['Approval', SCAN_HELP_LIFETIME_MS.approval],
  ['Help', SCAN_HELP_LIFETIME_MS.help],
  ['On my way', SCAN_HELP_LIFETIME_MS.onMyWay],
  ['Grant', SCAN_HELP_LIFETIME_MS.grant],
] as const;

export const lifetimeText = (ms: number) =>
  ms < 120_000 ? `${Math.round(ms / 1000)} s` : `${Math.round(ms / 60_000)} min`;

/** Requests between staff devices: lifetimes are fixed; the rest is per session. */
export function SessionRequestsFields({
  draft,
  set,
  onGated,
}: {
  draft: SessionDraft;
  set: (patch: Partial<SessionDraft>) => void;
  /** Set when the plan lacks door approvals: turning a gated switch on calls it instead. */
  onGated?: (() => void) | undefined;
}) {
  return (
    <div className="grid gap-6">
      <dl
        className="grid grid-cols-2 gap-x-6 gap-y-2 text-sm sm:grid-cols-4"
        aria-label="Lifetimes"
      >
        {LIFETIMES.map(([label, ms]) => (
          <div key={label} className="min-w-0">
            <dt className="text-xs text-fg-muted">{label}</dt>
            <dd className="font-medium text-fg-strong">{lifetimeText(ms)}</dd>
          </div>
        ))}
      </dl>
      <SwitchRow
        label="Desk may approve"
        checked={draft.approvals === 'desk'}
        onCheckedChange={(on) =>
          on && onGated ? onGated() : set({ approvals: on ? 'desk' : 'managers' })
        }
      />
      <SwitchRow
        label="Photos"
        checked={draft.showPhoto}
        onCheckedChange={(showPhoto) => set({ showPhoto })}
      />
      <SwitchRow
        label="Approve from the session"
        checked={draft.remoteApprovals}
        onCheckedChange={(remoteApprovals) =>
          remoteApprovals && onGated ? onGated() : set({ remoteApprovals })
        }
      />
    </div>
  );
}
