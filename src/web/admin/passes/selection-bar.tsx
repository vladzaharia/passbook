import { PencilLine, X } from 'lucide-react';
import { useState } from 'react';
import { BUNDLE_MAX_PASSES } from '@/shared/contracts/bundles.ts';
import type { PassFilter } from '@/shared/contracts/pass-selection.ts';
import type { PassSummaryDto } from '@/shared/contracts/passes.ts';
import { ACTION_ICON } from '../../lib/action-icons.ts';
import { formatCount } from '../../lib/format.ts';
import { BELOW_LG, PHONE, useMediaQuery } from '../../lib/media.ts';
import { Button, DropdownMenuItem, IconButton, MoreMenu, useBottomBar } from '../../ui/index.ts';
import { BulkChannelsDialog } from './bulk-channels-dialog.tsx';
import { PrintMenuItem, useBulkPrint } from './bulk-print.tsx';
import { BundleDialog } from './bundle-dialog.tsx';
import { CHANGE_COPY } from './change/copy.ts';
import { filterRefusal, filterSelection } from './change/selection.ts';
import { SelectionDialogs } from './selection-dialogs.tsx';
import { PhoneActions } from './selection-phone-actions.tsx';
import { type BulkAction, useSelectionRun } from './use-selection-run.ts';

const CHANNELS_LIMIT = 100;
const SHARE_HINT = `Up to ${BUNDLE_MAX_PASSES} passes of one organization.`;

/**
 * Fixed at the bottom while rows are selected: n selected, then the bulk actions. From lg the
 * primary two stay on the row and the rest go in More. Email and Void confirm with the count of
 * passes they will touch; Void uses the danger button.
 */
export function SelectionBar({
  picked,
  orgId,
  canOperate,
  bundleOrgId,
  onClear,
  onExport,
  onChange,
  all,
  onRun,
}: {
  /** The selected rows: what each action touches is counted from them. */
  picked: PassSummaryDto[];
  orgId: string | undefined;
  canOperate: boolean;
  /** The one org of the selected passes; null when they span several. */
  bundleOrgId: string | null;
  onClear: () => void;
  onExport: () => void;
  /** Opens the change wizard with the active selected passes; absent when the person may not change passes. */
  onChange?:
    | ((passes: PassSummaryDto[], all?: { filter: PassFilter; count: number }) => void)
    | undefined;
  /** Every pass the filter matches is selected, not just the loaded rows. */
  all?: { filter: PassFilter; count: number } | undefined;
  /** A filter run too big to do inline started in the background: show its progress. */
  onRun?: ((id: string) => void) | undefined;
}) {
  const [ask, setAsk] = useState<BulkAction | null>(null);
  const [sharing, setSharing] = useState(false);
  const [channels, setChannels] = useState(false);
  const barRef = useBottomBar<HTMLElement>();
  // Change, Email, Share and Void stay on the bar from lg; the rest live in More at every width, so it is one row.
  const compact = useMediaQuery(BELOW_LG);
  // On a phone only Change and More stay on the bar, so it is one row.
  const phone = useMediaQuery(PHONE);
  const ids = picked.map((p) => p.id);
  const n = all?.count ?? ids.length;
  // Counted from the rows on screen; for all matching the server skips what cannot change.
  const changeable = all ? n : picked.filter((p) => p.removedAt === null).length;
  const emailable = all ? n : picked.filter((p) => p.holderEmail !== null).length;
  const operable = Boolean(canOperate && orgId && (all || picked.every((p) => p.orgId === orgId)));
  // Unvoid is offered only when every selected pass is voided; otherwise it is not on the bar.
  const unvoidable = all
    ? Boolean(all.filter.voidedBy || all.filter.status === 'voided')
    : picked.length > 0 && picked.every((p) => p.status === 'voided' && p.removedAt === null);
  const print = useBulkPrint({ ids, orgId, disabled: !operable || Boolean(all) });
  const canChannel = !all && operable && changeable > 0 && n <= CHANNELS_LIMIT;
  const canShare = !all && n <= BUNDLE_MAX_PASSES && bundleOrgId !== null;
  const canChange =
    operable &&
    (all
      ? filterSelection(all.filter, [...new Set(picked.map((p) => p.templateId))], all.count) !==
        null
      : changeable > 0 && new Set(picked.map((p) => p.templateId)).size <= 20);
  // Why Change is off, in one line (the Share button beside it does the same).
  const changeHint = canChange
    ? undefined
    : all
      ? (filterRefusal(all.filter) ?? undefined)
      : new Set(picked.map((p) => p.templateId)).size > 20
        ? CHANGE_COPY.hint.templates
        : undefined;
  const run = useSelectionRun({ operable, orgId, ids, all, onClear, onRun });
  if (n === 0 && !all) return null;

  return (
    <section
      ref={barRef}
      aria-label="Selection"
      className="wl-bar fixed inset-x-0 bottom-0 z-30 border-t border-border bg-surface-overlay pb-safe shadow-elevation-3 lg:left-60"
    >
      <div className="mx-auto flex w-full max-w-7xl flex-wrap items-center gap-2 px-safe py-3 sm:[--wl-gutter:1.5rem]">
        <IconButton label="Clear selection" icon={<X aria-hidden />} onClick={onClear} />
        <p role="status" className="mr-auto text-sm font-medium text-fg-strong tabular-nums">
          {formatCount(n)} selected
        </p>
        {onChange ? (
          <span title={canChange ? undefined : changeHint}>
            <Button
              disabled={!canChange}
              aria-describedby={canChange || !changeHint ? undefined : 'change-hint'}
              iconStart={<PencilLine aria-hidden />}
              onClick={() =>
                onChange(
                  picked.filter((p) => p.removedAt === null),
                  all,
                )
              }
            >
              Change
            </Button>
            {canChange || !changeHint ? null : (
              <span id="change-hint" className="sr-only">
                {changeHint}
              </span>
            )}
          </span>
        ) : null}
        {phone ? null : (
          <>
            <Button
              variant="outline"
              disabled={!operable || emailable === 0}
              iconStart={<ACTION_ICON.sendEmail aria-hidden />}
              onClick={() => setAsk('send_email')}
            >
              Send email
            </Button>
            <span title={canShare ? undefined : SHARE_HINT}>
              <Button
                variant="outline"
                disabled={!operable || !canShare}
                aria-describedby={canShare ? undefined : 'share-hint'}
                iconStart={<ACTION_ICON.bundle aria-hidden />}
                onClick={() => setSharing(true)}
              >
                Share as bundle
              </Button>
              {canShare ? null : (
                <span id="share-hint" className="sr-only">
                  {SHARE_HINT}
                </span>
              )}
            </span>
          </>
        )}
        {compact ? null : (
          <Button
            variant="outline"
            disabled={!operable || changeable === 0}
            iconStart={<ACTION_ICON.void aria-hidden />}
            onClick={() => setAsk('void')}
          >
            Void
          </Button>
        )}
        <MoreMenu>
          {phone ? (
            <PhoneActions
              email={{
                disabled: !operable || emailable === 0,
                onSelect: () => setAsk('send_email'),
              }}
              share={{ disabled: !operable || !canShare, onSelect: () => setSharing(true) }}
            />
          ) : null}
          <DropdownMenuItem disabled={!canChannel} onSelect={() => setChannels(true)}>
            <ACTION_ICON.channels aria-hidden />
            Channels…
          </DropdownMenuItem>
          {compact ? (
            <DropdownMenuItem
              disabled={!operable || changeable === 0}
              onSelect={() => setAsk('void')}
            >
              <ACTION_ICON.void aria-hidden />
              Void
            </DropdownMenuItem>
          ) : null}
          {unvoidable ? (
            <DropdownMenuItem disabled={!operable} onSelect={() => setAsk('unvoid')}>
              <ACTION_ICON.unvoid aria-hidden />
              Unvoid
            </DropdownMenuItem>
          ) : null}
          <DropdownMenuItem
            disabled={!operable || changeable === 0}
            onSelect={() => setAsk('remove')}
          >
            <ACTION_ICON.removeFromWallet aria-hidden />
            Remove from Wallet
          </DropdownMenuItem>
          <PrintMenuItem print={print} />
          <DropdownMenuItem disabled={Boolean(all)} onSelect={onExport}>
            <ACTION_ICON.download aria-hidden />
            Export CSV
          </DropdownMenuItem>
        </MoreMenu>
      </div>
      {print.panel}
      {bundleOrgId ? (
        <BundleDialog
          open={operable && sharing}
          onOpenChange={setSharing}
          orgId={bundleOrgId}
          passIds={ids}
          onDone={onClear}
        />
      ) : null}
      {orgId ? (
        <BulkChannelsDialog
          open={canChannel && channels}
          onOpenChange={setChannels}
          orgId={orgId}
          ids={ids}
          onDone={onClear}
        />
      ) : null}
      <SelectionDialogs
        ask={ask}
        onClose={() => setAsk(null)}
        open={operable}
        changeable={changeable}
        emailable={emailable}
        unvoidable={n}
        selected={n}
        run={run}
      />
    </section>
  );
}
