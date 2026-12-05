import { Link } from '@tanstack/react-router';
import {
  BadgeCheck,
  BedDouble,
  Coffee,
  Dumbbell,
  type LucideIcon,
  Sparkles,
  Stamp,
  Ticket,
} from 'lucide-react';
import { useState } from 'react';
import type { AssistantStatus } from '@/shared/contracts/assistant.ts';
import {
  AI_ABOUT_CREATE,
  AI_UI,
  aiLow,
  aiOutOfCredits,
  aiPaused,
} from '../../../shared/copy/assistant-ui.ts';
import { formatShortDateIn } from '../../lib/format.ts';
import { Button, Callout, CreditChip } from '../../ui/index.ts';
import { TileFace } from '../../ui/tile-face.tsx';
import { creditsLeft, gateOf } from './credits.ts';
import { DescribeBox } from './describe-box.tsx';
import { PrivacyNote } from './privacy-note.tsx';

const EXAMPLE_ICONS: Record<(typeof AI_UI.suggestions)[number], LucideIcon> = {
  'Concert ticket with seat and gate': Ticket,
  'Monthly gym membership': Dumbbell,
  '10-visit punch card': Stamp,
  'Free-drink coupon': Coffee,
  'Staff badge with photo': BadgeCheck,
  'Hotel stay with room and dates': BedDouble,
};

/** Step 1: the text, the images, and the Create button with its chip. */
export function DescribeStep({
  orgId,
  status,
  text,
  onText,
  images,
  onImages,
  onCreate,
  creating,
}: {
  orgId: string;
  status: AssistantStatus;
  text: string;
  onText: (text: string) => void;
  images: readonly File[];
  onImages: (files: File[]) => void;
  onCreate: () => void;
  creating: boolean;
}) {
  const gate = gateOf(status);
  const zone = status.credits.timeZone;
  const date = formatShortDateIn(status.credits.resetsAt, zone);
  const left = creditsLeft(status);
  const [filled, setFilled] = useState<{ example: string; prev: string } | null>(null);
  const pick = (example: string) => {
    setFilled({ example, prev: text });
    onText(example);
  };
  const canUndo = filled !== null && filled.prev.trim() !== '' && text === filled.example;
  const ready = text.trim().length > 0 && gate.kind === 'ok';
  return (
    <div className="flex flex-col gap-4">
      {gate.kind === 'out' ? (
        <Callout
          tone="warning"
          actionsAside
          actions={
            <Button asChild variant="outline">
              <Link to="/admin/o/$orgId/plan" params={{ orgId }}>
                {AI_UI.upgrade}
              </Link>
            </Button>
          }
        >
          {aiOutOfCredits(date)}
        </Callout>
      ) : gate.kind === 'paused' ? (
        <Callout tone="info">{aiPaused(date)}</Callout>
      ) : gate.tone === 'low' && gate.left !== null ? (
        <Callout tone="warning">{aiLow(gate.left, date)}</Callout>
      ) : null}
      <DescribeBox
        autoFocus
        value={text}
        onChange={onText}
        images={images}
        onImages={onImages}
        disabled={creating}
      >
        <CreditChip
          about={AI_ABOUT_CREATE}
          left={left}
          limit={status.credits.limit}
          resetsAt={status.credits.resetsAt}
          timeZone={zone}
        />
        <Button
          iconStart={<Sparkles aria-hidden />}
          loading={creating}
          aria-disabled={!ready || undefined}
          onClick={() => ready && onCreate()}
        >
          {AI_UI.create}
        </Button>
      </DescribeBox>
      <PrivacyNote />
      {gate.kind === 'ok' ? (
        <div className="@container flex flex-col gap-2">
          <ul
            className="m-0 grid list-none grid-cols-3 gap-2 p-0 @max-[34rem]:grid-cols-2 @max-[26rem]:grid-cols-1"
            aria-label={AI_UI.examples}
          >
            {AI_UI.suggestions.map((s) => (
              <li key={s} className="flex">
                <button
                  type="button"
                  className="group flex-1 cursor-pointer rounded-lg text-start focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus disabled:cursor-not-allowed disabled:opacity-50"
                  disabled={creating}
                  onClick={() => pick(s)}
                >
                  <TileFace
                    label={s}
                    icon={EXAMPLE_ICONS[s]}
                    checked={false}
                    mark={false}
                    className="h-full"
                  />
                </button>
              </li>
            ))}
          </ul>
          {canUndo ? (
            <div>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => {
                  onText(filled.prev);
                  setFilled(null);
                }}
              >
                {AI_UI.undo}
              </Button>
            </div>
          ) : null}
        </div>
      ) : (
        <div>
          <Button asChild variant="outline">
            <Link to="/admin/o/$orgId/blueprints" params={{ orgId }}>
              {AI_UI.blueprint}
            </Link>
          </Button>
        </div>
      )}
    </div>
  );
}
