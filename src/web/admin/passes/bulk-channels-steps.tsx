import { LayoutTemplate, Mail, MailX, ToggleLeft, ToggleRight } from 'lucide-react';
import { isDigital } from '@/shared/channels.ts';
import { CHANNELS, type Channel } from '@/shared/contracts/channels.ts';
import { CHANNEL_COPY, CHANNEL_LABEL } from '@/shared/copy/channels.ts';
import { CheckboxField, ChoiceGroup } from '../../ui/index.ts';
import { CHANNEL_ICON } from '../brand/channel-row.tsx';

export type BulkAction = 'on' | 'off' | 'reset';
export type BulkStepId = 'channels' | 'holders' | 'review';

export const BULK_STEPS = [
  { id: 'channels', title: 'Channels', heading: 'Pick the channels' },
  { id: 'holders', title: 'Holders', heading: 'Tell holders', skipSummary: 'Not needed' },
  { id: 'review', title: 'Review', heading: 'Check the change' },
] as const;

export const BULK_HINTS: Partial<Record<BulkStepId, string>> = { channels: 'Pick a channel.' };
export const BULK_FIELD_STEP: Record<string, BulkStepId> = {
  channels: 'channels',
  notify: 'holders',
};

const ACTIONS = [
  { value: 'on', label: 'On', icon: ToggleRight },
  { value: 'off', label: 'Off', icon: ToggleLeft },
  { value: 'reset', label: CHANNEL_COPY.useTemplate, icon: LayoutTemplate },
] as const;

/** New codes only follow turning a digital channel off. */
export const canReplaceCodes = (action: BulkAction, picked: readonly Channel[]) =>
  action === 'off' && picked.some(isDigital);

export const ACTION_WORD: Record<BulkAction, string> = {
  on: 'On',
  off: 'Off',
  reset: CHANNEL_COPY.useTemplate,
};

export function StepChannels({
  action,
  onAction,
  picked,
  onPick,
  replace,
  onReplace,
  error,
}: {
  action: BulkAction;
  onAction: (a: BulkAction) => void;
  picked: readonly Channel[];
  onPick: (next: Channel[]) => void;
  replace: boolean;
  onReplace: (on: boolean) => void;
  error: string | undefined;
}) {
  return (
    <div className="flex flex-col gap-5">
      <ChoiceGroup
        label="Change"
        idPrefix="bulk-action"
        layout="tiles"
        value={action}
        onChange={onAction}
        sections={[{ options: ACTIONS }]}
      />
      <ChoiceGroup
        multiple
        label="Channels"
        idPrefix="bulk-channel"
        value={picked}
        onChange={onPick}
        error={error}
        sections={[
          {
            options: CHANNELS.map((c) => ({
              value: c,
              label: CHANNEL_LABEL[c],
              icon: CHANNEL_ICON[c],
            })),
          },
        ]}
      />
      {canReplaceCodes(action, picked) ? (
        <div className="flex flex-col gap-1">
          <CheckboxField
            label={CHANNEL_COPY.replaceBox}
            checked={replace}
            onCheckedChange={(v) => onReplace(v === true)}
          />
          {replace ? <p className="text-xs text-fg-muted">{CHANNEL_COPY.bulkReplaced}</p> : null}
        </div>
      ) : null}
    </div>
  );
}

export function StepHolders({
  notify,
  onNotify,
}: {
  notify: boolean;
  onNotify: (on: boolean) => void;
}) {
  return (
    <ChoiceGroup
      label="Holders"
      hideLabel
      idPrefix="bulk-notify"
      value={notify ? 'email' : 'none'}
      onChange={(v) => onNotify(v === 'email')}
      sections={[
        {
          options: [
            { value: 'none', label: 'No message', icon: MailX },
            { value: 'email', label: 'Email', line: CHANNEL_COPY.bulkNotify, icon: Mail },
          ],
        },
      ]}
    />
  );
}
