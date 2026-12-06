import { CalendarDays, Camera, Info, Layers } from 'lucide-react';
import type { ReactNode } from 'react';
import type { Mode } from '../../../shared/contracts/common.ts';
import { SCAN_COPY } from '../../../shared/copy/scan.ts';
import { Button } from '../../ui/button.tsx';
import { ModeLabel as ModePill } from '../../ui/layout/mode-label.tsx';
import { SegmentedControl } from '../../ui/segmented-control.tsx';
import { AcceptedRow } from '../accepted/accepted-entry.tsx';
import { fill, UI_COPY } from './copy.ts';
import { StageCard } from './stage-card.tsx';

export interface StartPanelProps {
  scannerName: string;
  orgName: string;
  mode?: Mode;
  /** An event scanner shows the event row; a template scanner lists what it accepts. */
  event?: { name: string; when: string; count?: string | null; note?: string | null } | null;
  templates?: readonly string[];
  /** `not_open` and `closed` still scan (heads-up) and say so. */
  state: 'ready' | 'not_open' | 'closed';
  /** The formatted opening or closing time for the line. */
  time?: string;
  /** Re-entry events show In / Out. */
  reentry?: boolean;
  direction?: 'in' | 'out';
  onDirection?: (d: 'in' | 'out') => void;
  onStart: () => void;
  busy?: boolean;
  /** The Accepted passes sheet; the row opens it. */
  onAccepted?: () => void;
  /** Staff training's row (Practice round, Continue practice). */
  extra?: ReactNode;
}

/** Start, as a card (SD 5.1). Start gates the camera, audio and wake lock in one tap. */
export function StartPanel(p: StartPanelProps) {
  const line =
    p.state === 'not_open'
      ? fill(UI_COPY.opens, { time: p.time ?? '' })
      : p.state === 'closed'
        ? fill(UI_COPY.closed, { time: p.time ?? '' })
        : null;
  return (
    <StageCard
      state="start"
      title={p.scannerName}
      lede={
        <>
          {p.orgName} <ModePill mode={p.mode} className="ml-1 align-middle" />
        </>
      }
      testId="scan-start-card"
    >
      {p.event ? (
        <div className="scan-start-event">
          <span className="scan-start-label">
            <CalendarDays aria-hidden size={15} /> Event
          </span>
          <span className="scan-start-event-name" dir="auto">
            {p.event.name}
          </span>
          <span className="scan-card-line">{p.event.when}</span>
          {p.event.count ? <span className="scan-card-line">{p.event.count}</span> : null}
        </div>
      ) : p.templates?.length && p.onAccepted ? (
        <AcceptedRow names={p.templates.join(' · ')} onOpen={p.onAccepted} />
      ) : p.templates?.length ? (
        <div className="scan-start-event">
          <span className="scan-start-label">
            <Layers aria-hidden size={15} /> Accepted passes
          </span>
          <p className="scan-card-line" dir="auto">
            {p.templates.join(' · ')}
          </p>
        </div>
      ) : null}
      {p.event?.note ? (
        <p className="scan-start-note" dir="auto">
          <Info aria-hidden size={18} />
          {p.event.note}
        </p>
      ) : null}
      {line ? <p className="scan-card-line">{line}</p> : null}
      {p.reentry && p.direction && p.onDirection ? (
        <SegmentedControl
          label={UI_COPY.direction}
          value={p.direction}
          onValueChange={p.onDirection}
          options={[
            { value: 'in', label: UI_COPY.dirIn },
            { value: 'out', label: UI_COPY.dirOut },
          ]}
          block
        />
      ) : null}
      {p.extra}
      <Button
        size="lg"
        className="w-full"
        data-testid="scan-start"
        loading={p.busy}
        onClick={p.onStart}
      >
        <Camera aria-hidden />
        {SCAN_COPY.actions.startScanning}
      </Button>
    </StageCard>
  );
}
