import { useLayoutEffect, useRef, useState } from 'react';
import type { CardControl, HolderCard, HolderCards } from '@/shared/contracts/carriers.ts';
import { conditionText } from '@/shared/copy/profile-sharing.ts';
import { formatDateTime } from '../lib/format.ts';
import {
  Button,
  ConfirmDialog,
  CopyButton,
  Dialog,
  DialogContent,
  FormDialog,
  FormField,
  Input,
} from '../ui/index.ts';
import { changeCard, claimCard, claimSeat, inviteSeat } from './holder-api.ts';
import { useManagedHolderReader } from './managed-holder-reader.ts';
import { claimSharedCard, handoverPacket } from './shared-holder-claim.ts';

type Action = CardControl['operation'];
export type Prompt =
  | { operation: 'claim' | 'invite' | 'add' }
  | { operation: 'shared_lost' | 'shared_unlink'; bindingId: string }
  | { operation: Action; card: HolderCard };
const labels = {
  shared_lost: 'Report lost',
  shared_unlink: 'Unlink from this pass',
  primary: 'Make primary',
  lost: 'Report lost',
  unbind: 'Unlink card',
  return: 'Return card',
  replace: 'Replace card',
  claim: 'Enable Test profile and claim',
  invite: 'Enable Test profile and invite',
  add: 'Add card',
};

export function HolderDialogs({
  prompt,
  passId,
  userId,
  view,
  submit,
  close,
}: {
  prompt: Prompt;
  passId: string;
  userId: string;
  view: HolderCards;
  submit: (run: (signal: AbortSignal) => Promise<unknown>) => Promise<void>;
  close: () => void;
}) {
  const [draft, setDraft] = useState('');
  const [invite, setInvite] = useState<{ invitation: string; expiresAt: number } | null>(null);
  const { operation } = prompt;
  const reader = useManagedHolderReader(operation === 'add' && !view.sharedCard, userId, passId);
  const [shared, setShared] = useState(false);
  const pending = useRef<AbortController | null>(null);
  useLayoutEffect(() => {
    if (!reader) pending.current?.abort();
    return () => pending.current?.abort();
  }, [reader]);
  function submitShared(signal: AbortSignal) {
    const current = new AbortController();
    pending.current?.abort();
    pending.current = current;
    const abort = () => current.abort();
    signal.addEventListener('abort', abort, { once: true });
    if (signal.aborted) abort();
    return claimSharedCard(passId, userId, draft.trim(), reader, current.signal).finally(() => {
      signal.removeEventListener('abort', abort);
      if (pending.current === current) pending.current = null;
    });
  }
  const onOpenChange = (open: boolean) => {
    if (!open) close();
  };
  if (invite)
    return (
      <Dialog open onOpenChange={onOpenChange}>
        <DialogContent title="Test invitation">
          <div className="flex min-w-0 flex-col gap-3">
            <p className="break-all text-sm">{invite.invitation}</p>
            <CopyButton value={invite.invitation} label="Copy invitation code" />
            <p className="text-sm">Expires {formatDateTime(invite.expiresAt)}</p>
          </div>
        </DialogContent>
      </Dialog>
    );
  if (operation === 'invite' || operation === 'add' || operation === 'replace') {
    const label = shared
      ? 'Private handoff'
      : operation === 'invite'
        ? 'Seat label'
        : 'Card handoff code';
    return (
      <FormDialog
        open
        title={shared ? 'Shared TrueTag' : labels[operation]}
        onOpenChange={onOpenChange}
        submitLabel={shared ? 'Tap and claim' : labels[operation]}
        onSubmit={async () => {
          if (operation === 'invite') {
            await submit(async (signal) => {
              const value = await inviteSeat(
                userId,
                passId,
                view.ownerGeneration,
                draft.trim(),
                signal,
              );
              if (!signal.aborted && value) setInvite(value);
            });
          } else if (operation === 'add') {
            if (shared) {
              if (!reader || !handoverPacket(draft.trim())) throw new Error('Check your handoff.');
              await submit(submitShared);
            } else await submit((signal) => claimCard(passId, userId, draft.trim(), signal));
          } else if ('card' in prompt) {
            const { assignmentId, bindingId, generation } = prompt.card;
            await submit((signal) =>
              changeCard(
                passId,
                {
                  operation,
                  expectedUserId: userId,
                  assignmentId,
                  bindingId,
                  generation,
                  preferenceRevision: view.preferenceRevision,
                  handoff: draft.trim(),
                },
                signal,
              ),
            );
          }
        }}
      >
        {operation === 'add' && reader && !shared ? (
          <Button
            variant="outline"
            type="button"
            onClick={() => {
              setDraft('');
              setShared(true);
            }}
          >
            Shared TrueTag
          </Button>
        ) : null}
        <FormField label={label}>
          {(props) => (
            <Input
              {...props}
              required
              value={draft}
              type={shared ? 'password' : 'text'}
              maxLength={shared ? 512 : operation === 'invite' ? 64 : 128}
              pattern={
                shared
                  ? undefined
                  : operation === 'invite'
                    ? '[a-zA-Z0-9_\\-]{1,64}'
                    : '[a-zA-Z0-9_\\-]{32,128}'
              }
              spellCheck={false}
              autoComplete="off"
              onChange={(e) => setDraft(e.target.value)}
            />
          )}
        </FormField>
      </FormDialog>
    );
  }
  if (operation === 'claim')
    return (
      <ConfirmDialog
        open
        title="Claim this Test pass?"
        description={view.conditions?.map(conditionText).join(' ')}
        confirmLabel={labels.claim}
        onOpenChange={onOpenChange}
        onConfirm={() =>
          submit((signal) =>
            claimSeat(
              userId,
              {
                passId,
                ownerGeneration: view.ownerGeneration,
                mode: 'test',
                beneficiarySlot: 'self',
              },
              signal,
            ),
          )
        }
      />
    );
  if ('bindingId' in prompt) {
    const lost = prompt.operation === 'shared_lost';
    return (
      <ConfirmDialog
        open
        destructive
        title={lost ? 'Report shared TrueTag lost?' : 'Unlink shared TrueTag?'}
        description={
          lost
            ? 'This stops the card for every linked pass.'
            : 'Other passes on this card will keep working.'
        }
        confirmLabel={labels[prompt.operation]}
        onOpenChange={onOpenChange}
        onConfirm={() =>
          submit((signal) =>
            changeCard(
              passId,
              { operation: prompt.operation, bindingId: prompt.bindingId, expectedUserId: userId },
              signal,
            ),
          )
        }
      />
    );
  }
  if (!('card' in prompt)) return null;
  const { assignmentId, bindingId, generation, hint } = prompt.card;
  return (
    <ConfirmDialog
      open
      title={`${labels[operation]} •• ${hint}?`}
      confirmLabel={labels[operation]}
      destructive={operation !== 'primary'}
      onOpenChange={onOpenChange}
      onConfirm={() =>
        submit((signal) =>
          changeCard(
            passId,
            {
              expectedUserId: userId,
              assignmentId,
              bindingId,
              generation,
              preferenceRevision: view.preferenceRevision,
              operation,
            },
            signal,
          ),
        )
      }
    />
  );
}
