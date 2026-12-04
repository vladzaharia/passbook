import { Link } from '@tanstack/react-router';
import {
  BadgeCheck,
  Coffee,
  Dumbbell,
  Gift,
  type LucideIcon,
  Sparkles,
  Stamp,
  Ticket,
} from 'lucide-react';
import type { AssistantStatus } from '@/shared/contracts/assistant.ts';
import {
  AI_ABOUT_CREATE,
  AI_UI,
  aiLow,
  aiOutOfCredits,
  aiPaused,
} from '../../../shared/copy/assistant-ui.ts';
import { formatShortDateIn } from '../../lib/format.ts';
import { Button, Callout, CreditChip, OptionTile } from '../../ui/index.ts';
import { creditsLeft, gateOf } from './credits.ts';
import { DescribeBox } from './describe-box.tsx';
import { PrivacyNote } from './privacy-note.tsx';

const EXAMPLE_ICONS: readonly LucideIcon[] = [Ticket, Dumbbell, Stamp, Coffee, BadgeCheck, Gift];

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
        <ul
          className="m-0 grid list-none grid-cols-3 gap-2 p-0 max-sm:grid-cols-1 max-lg:grid-cols-2"
          aria-label="Examples"
        >
          {AI_UI.suggestions.map((s, i) => (
            <li key={s}>
              <OptionTile
                name="example"
                value={s}
                label={s}
                icon={EXAMPLE_ICONS[i % EXAMPLE_ICONS.length] ?? Gift}
                checked={text === s}
                onSelect={onText}
                disabled={creating}
              />
            </li>
          ))}
        </ul>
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
