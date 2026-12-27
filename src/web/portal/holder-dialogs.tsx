import { useState } from 'react';
import type { CardControl, HolderCard, HolderCards } from '@/shared/contracts/carriers.ts';
import { conditionText } from '@/shared/copy/profile-sharing.ts';
import { formatDateTime } from '../lib/format.ts';
import {
  ConfirmDialog,
  CopyButton,
  Dialog,
  DialogContent,
  FormDialog,
  FormField,
  Input,
} from '../ui/index.ts';
import { changeCard, claimCard, claimSeat, inviteSeat } from './holder-api.ts';

type Action = CardControl['operation'];
export type Prompt =
  | { operation: 'claim' | 'invite' | 'add' }
  | { operation: Action; card: HolderCard };
const labels = {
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
    const label = operation === 'invite' ? 'Seat label' : 'Card handoff code';
    return (
      <FormDialog
        open
        title={labels[operation]}
        onOpenChange={onOpenChange}
        submitLabel={labels[operation]}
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
            await submit((signal) => claimCard(passId, userId, draft.trim(), signal));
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
        <FormField label={label}>
          {(props) => (
            <Input
              {...props}
              required
              value={draft}
              maxLength={operation === 'invite' ? 64 : 128}
              pattern={operation === 'invite' ? '[a-zA-Z0-9_\\-]{1,64}' : '[a-zA-Z0-9_\\-]{32,128}'}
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
