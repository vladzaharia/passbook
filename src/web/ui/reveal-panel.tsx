import { Clock, Download, Eye, EyeOff, Lock } from 'lucide-react';
import { type ReactNode, useEffect, useId, useState } from 'react';
import { DEFAULT_TIME_ZONE } from '../../shared/time-zone.ts';
import { cn } from '../lib/cn.ts';
import { formatDateTimeIn, formatTime, todayKey } from '../lib/format.ts';
import { Button } from './button.tsx';
import { buttonVariants } from './button-variants.ts';
import { CopyButton } from './copy-button.tsx';
import { QrTile } from './qr-tile.tsx';
import { Tooltip } from './tooltip.tsx';
import { inSentence } from './webhook-setup/copy-row.tsx';

export type RevealValue =
  | {
      kind: 'secret';
      label: string;
      value: string;
      filename?: string;
      copyLabel?: string;
      /** False: shown as is, with Copy (a PIN beside its key). Default true. */
      masked?: boolean;
    }
  | { kind: 'code'; label: string; value: string; group?: 5 | 4 }
  | { kind: 'qr'; label: string; value: string; caption?: string };

export const ONCE_NOTE = 'Shown once. Store it before you close this.';

const ROW =
  'flex min-h-9 min-w-0 items-center gap-2 rounded-md border border-border bg-surface-sunken py-0.5 pr-0.5 pl-3';

/** "abcdefghij…uvwxyz" for long values; the full value is in the tooltip. */
export function middle(value: string, keep = 12): string {
  return value.length > keep * 2 + 1 ? `${value.slice(0, keep)}…${value.slice(-keep)}` : value;
}

/** The value as a file, for a key someone stores rather than pastes. */
function DownloadValue({
  value,
  filename,
  label,
}: {
  value: string;
  filename: string;
  label: string;
}) {
  const [href, setHref] = useState<string>();
  useEffect(() => {
    const url = URL.createObjectURL(new Blob([value], { type: 'text/plain' }));
    setHref(url);
    return () => URL.revokeObjectURL(url);
  }, [value]);
  return (
    <a
      href={href}
      download={filename}
      aria-label={`Download ${inSentence(label)}`}
      className={buttonVariants({ variant: 'ghost', size: 'sm' })}
    >
      <Download aria-hidden />
      Download
    </a>
  );
}

/** A secret value: masked until Reveal, with Copy (and Download for a file) beside it. */
export function SecretValue({
  label,
  value,
  showLabel = true,
  copyLabel,
  filename,
  masked = true,
  sheen = false,
  className,
}: {
  label: string;
  value: string;
  showLabel?: boolean;
  /** The copy button's name when "Copy <label>" reads wrong: "Copy signing secret". */
  copyLabel?: string | undefined;
  filename?: string | undefined;
  masked?: boolean | undefined;
  sheen?: boolean;
  className?: string;
}) {
  const id = useId();
  const [shown, setShown] = useState(!masked);
  const text = middle(value);
  return (
    <div className={cn('flex min-w-0 flex-col gap-1.5', className)}>
      {showLabel ? (
        <span id={id} className="text-sm font-medium text-fg">
          {label}
        </span>
      ) : null}
      <div className={ROW}>
        <Tooltip content={shown && text !== value ? value : undefined}>
          <output
            aria-label={showLabel ? undefined : label}
            aria-labelledby={showLabel ? id : undefined}
            className={cn(
              'relative block min-w-0 flex-1 overflow-hidden truncate font-mono text-xs text-fg-strong',
              sheen && 'wl-sheen-once',
            )}
          >
            {shown ? (
              text
            ) : (
              <>
                <span className="sr-only">Hidden</span>
                <span aria-hidden>{'•'.repeat(20)}</span>
              </>
            )}
          </output>
        </Tooltip>
        {masked ? (
          <Button
            variant="ghost"
            size="sm"
            aria-label={shown ? `Hide ${label}` : `Reveal ${label}`}
            iconStart={shown ? <EyeOff aria-hidden /> : <Eye aria-hidden />}
            onClick={() => setShown((s) => !s)}
          >
            {shown ? 'Hide' : 'Reveal'}
          </Button>
        ) : null}
        {filename ? <DownloadValue value={value} filename={filename} label={label} /> : null}
        <CopyButton value={value} label={copyLabel ?? `Copy ${inSentence(label)}`} />
      </div>
    </div>
  );
}

/** "K7M4Q2WX9D" as ["K7M4Q", "2WX9D"]. */
export function groupCode(value: string, size: 5 | 4 = 5): string[] {
  const out: string[] = [];
  for (let i = 0; i < value.length; i += size) out.push(value.slice(i, i + size));
  return out;
}

function CodeValue({ label, value, group }: { label: string; value: string; group?: 5 | 4 }) {
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-3">
      <span
        role="img"
        aria-label={`${label}: ${value.split('').join(' ')}`}
        className="flex flex-wrap gap-x-4 gap-y-2 font-mono text-[1.75rem] leading-tight font-semibold tracking-[0.08em] text-fg-strong"
      >
        {groupCode(value, group).map((g, i) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: groups of one fixed value
          <span key={i}>{g}</span>
        ))}
      </span>
      <CopyButton value={value} label={`Copy ${label.toLowerCase()}`} variant="outline" />
    </div>
  );
}

function QrValue({ label, value, caption }: { label: string; value: string; caption?: string }) {
  return (
    <figure className="m-0 flex flex-col items-center gap-2">
      {/* White plate from QrTile, so the code scans in the dark theme too. */}
      <div className="[&>span]:size-42 [&>span]:rounded-lg [&>span]:border [&>span]:border-border [&>span]:p-3 @md:[&>span]:size-50">
        <QrTile value={value} label={label} />
      </div>
      {caption ? <figcaption className="text-xs text-fg-muted">{caption}</figcaption> : null}
    </figure>
  );
}

/**
 * What a finish hands over once: a secret (masked, Reveal, Copy), a pairing code set 5 + 5, a QR on
 * a white plate, the expiry as a clock time, and the instructions to use it underneath.
 */
export function RevealPanel({
  values,
  expiresAt,
  onceNote,
  zone = DEFAULT_TIME_ZONE,
  children,
  className,
  'data-tour': tour,
}: {
  values: readonly RevealValue[];
  /** In the org's zone: "Expires 3:42 PM" today, else with the date. */
  expiresAt?: number | undefined;
  onceNote?: boolean;
  zone?: string | undefined;
  /** Instructions under the value. */
  children?: ReactNode;
  className?: string;
  /** The lesson target id (`data-tour`). */
  'data-tour'?: string;
}) {
  const qrs = values.filter((v) => v.kind === 'qr');
  const rest = values.filter((v) => v.kind !== 'qr');
  // One sheen per reveal reads best: the first masked secret catches it.
  const sheenOn = rest.find((v) => v.kind === 'secret' && v.masked !== false);
  return (
    <div
      data-tour={tour}
      className={cn('wl-turn @container flex min-w-0 flex-col gap-4', className)}
    >
      <div
        className={cn(
          'flex min-w-0 flex-col gap-3 rounded-xl border p-4',
          onceNote ? 'border-warning-border bg-warning-subtle' : 'border-border bg-surface-raised',
        )}
      >
        {onceNote ? (
          <p className="flex items-center gap-2 text-sm font-medium text-fg-strong">
            <Lock aria-hidden className="size-4 shrink-0 text-warning" />
            {ONCE_NOTE}
          </p>
        ) : null}
        <div
          className={cn(
            'grid min-w-0 items-center gap-5',
            qrs.length > 0 && '@md:grid-cols-[auto_minmax(0,1fr)]',
          )}
        >
          {qrs.length > 0 ? (
            <div className="flex flex-wrap justify-center gap-4">
              {qrs.map((v) => (
                <QrValue key={v.label} {...v} />
              ))}
            </div>
          ) : null}
          <div className="flex min-w-0 flex-col items-stretch gap-2.5">
            {rest.map((v) =>
              v.kind === 'secret' ? (
                <SecretValue
                  key={v.label}
                  label={v.label}
                  value={v.value}
                  copyLabel={v.copyLabel}
                  filename={v.filename}
                  masked={v.masked}
                  sheen={v === sheenOn}
                />
              ) : v.kind === 'code' ? (
                <CodeValue key={v.label} {...v} />
              ) : null,
            )}
            {expiresAt !== undefined ? (
              <span className="inline-flex items-center gap-1.5 text-xs font-medium text-fg-muted">
                <Clock aria-hidden className="size-3.5" />
                Expires{' '}
                {todayKey(zone, expiresAt) === todayKey(zone)
                  ? formatTime(expiresAt, zone)
                  : formatDateTimeIn(expiresAt, zone)}
              </span>
            ) : null}
          </div>
        </div>
      </div>
      {children}
    </div>
  );
}
