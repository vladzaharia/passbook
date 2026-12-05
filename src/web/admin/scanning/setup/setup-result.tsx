import { useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, QrCode, RotateCw } from 'lucide-react';
import { useState } from 'react';
import type { ScanSetupResult } from '@/shared/contracts/scan-setup-intent.ts';
import {
  Button,
  Instructions,
  type ResultSpec,
  RevealPanel,
  type RevealValue,
  toast,
} from '@/web/ui/index.ts';
import { type Pairing, usePairingFace } from '../pairing-face.tsx';
import { scanningKeys } from '../queries.ts';
import { PAIRING_POLL_MS, useNewPairing } from '../scanner-api.ts';
import { formatCode, pairingUrl } from '../scanners/labels.ts';
import { roleLabel } from './pin-list.tsx';

/** Each PIN in clear, once, beside the person it belongs to; a repeated name and role is numbered. */
function pinValues(result: ScanSetupResult): RevealValue[] {
  const seen = new Map<string, number>();
  return result.staff.flatMap((s) => {
    if (!s.pin) return [];
    const base = `${s.name} (${roleLabel(s.role)})`;
    const n = (seen.get(base) ?? 0) + 1;
    seen.set(base, n);
    return [
      {
        kind: 'secret' as const,
        label: n > 1 ? `${base} ${n}` : base,
        value: s.pin,
        masked: false,
        copyLabel: `Copy PIN of ${s.name}`,
      },
    ];
  });
}

interface DeviceProps {
  device: { id: string; name: string };
  mode: ScanSetupResult['mode'];
  zone: string;
  pollMs: number;
  onPaired: (id: string) => void;
}

/** One device: its own single-use code, its live state, and a new code once it is spent. */
function PairRow(props: DeviceProps & { first: Pairing }) {
  const [current, setCurrent] = useState(props.first);
  const [round, setRound] = useState(0);
  const issue = useNewPairing(props.device.id);
  const client = useQueryClient();
  // A new code remounts the face and drops the cached "expired" state, which would spend it again.
  const renew = () =>
    issue.mutateAsync().then(
      (p) => {
        client.removeQueries({ queryKey: scanningKeys.pairing(props.device.id) });
        setCurrent(p as Pairing);
        setRound((n) => n + 1);
      },
      (cause: unknown) => toast.error(cause, 'Could not make a code'),
    );
  return (
    <PairFace key={round} {...props} first={current} renewing={issue.isPending} onRenew={renew} />
  );
}

function PairFace({
  device,
  mode,
  zone,
  pollMs,
  onPaired,
  first,
  renewing,
  onRenew,
}: DeviceProps & { first: Pairing; renewing: boolean; onRenew: () => Promise<void> }) {
  const f = usePairingFace({
    scanner: { id: device.id, name: device.name, mode },
    pairing: first,
    pollMs,
    onPaired: () => onPaired(device.id),
  });
  if (f.paired)
    return (
      <p className="flex min-w-0 items-center gap-2 text-sm" data-testid={`paired-${device.id}`}>
        <CheckCircle2 aria-hidden className="size-4 shrink-0 text-success" />
        <b className="font-semibold">{device.name}</b>
        <span className="text-fg-muted">{f.paired.label}</span>
      </p>
    );
  return (
    <section aria-label={device.name} className="flex min-w-0 flex-col gap-2">
      <RevealPanel
        zone={zone}
        expiresAt={f.spent ? undefined : f.pairing.expiresAt}
        className={f.spent ? '[&_figure]:opacity-35 [&_figure]:transition-opacity' : undefined}
        values={[
          {
            kind: 'qr',
            label: `Pairing code for ${device.name}`,
            value: pairingUrl(f.pairing.code),
            caption: device.name,
          },
          ...(f.spent
            ? []
            : [
                {
                  kind: 'code' as const,
                  label: `Code for ${device.name}`,
                  value: formatCode(f.pairing.code).replace(/[^0-9A-Z]/g, ''),
                },
              ]),
        ]}
      >
        <div className="flex flex-wrap items-center gap-2">
          {f.spent ? (
            <>
              <span className="text-sm text-danger">Code expired</span>
              <Button
                variant="outline"
                size="sm"
                loading={renewing}
                iconStart={<RotateCw aria-hidden />}
                onClick={() => void onRenew()}
              >
                New code
              </Button>
            </>
          ) : (
            <>
              <span className="text-sm text-fg-muted">Waiting for {device.name}…</span>
              <Button
                variant="outline"
                size="sm"
                loading={f.pairingHere}
                onClick={() => void f.here()}
              >
                Pair this browser
              </Button>
            </>
          )}
        </div>
      </RevealPanel>
    </section>
  );
}

/** A device the server gave no code for (a replay): one button makes it. */
function CodeRow(props: DeviceProps) {
  const [made, setMade] = useState<Pairing>();
  const issue = useNewPairing(props.device.id);
  if (made) return <PairRow {...props} first={made} />;
  return (
    <section aria-label={props.device.name} className="flex flex-wrap items-center gap-2">
      <b className="text-sm font-semibold">{props.device.name}</b>
      <Button
        variant="outline"
        size="sm"
        loading={issue.isPending}
        iconStart={<RotateCw aria-hidden />}
        onClick={() =>
          issue.mutateAsync().then(
            (p) => setMade(p as Pairing),
            (cause: unknown) => toast.error(cause, 'Could not make a code'),
          )
        }
      >
        New code
      </Button>
    </section>
  );
}

/**
 * Done: the PINs first, held until "I saved it"; then one single-use code per device with its own
 * live state, and a link to the session.
 */
export function setupResult({
  result,
  paired,
  onPaired,
  saved,
  onSaved,
  onOpen,
  zone,
  pollMs = PAIRING_POLL_MS,
}: {
  result: ScanSetupResult;
  paired: ReadonlySet<string>;
  onPaired: (id: string) => void;
  saved: boolean;
  onSaved: () => void;
  onOpen: (sessionId: string) => void;
  zone: string;
  pollMs?: number;
}): ResultSpec | undefined {
  const session = result.sessions[0];
  if (!session) return undefined;
  const pins = pinValues(result);
  const holding = pins.length > 0 && !saved;
  const total = session.devices.length;
  const done = session.devices.filter((d) => paired.has(d.id)).length;
  const all = total > 0 && done === total;
  const title = `${session.name} is ready`;
  const lost = result.replayed && result.staff.length > 0 && pins.length === 0;
  const body = (
    <div className="flex min-w-0 flex-col gap-4">
      {holding ? <RevealPanel zone={zone} onceNote values={pins} /> : null}
      {lost ? <p className="text-sm">PINs were shown already. Reset them from Staff.</p> : null}
      {all ? null : (
        <Instructions
          label="Pair the devices"
          zone={zone}
          steps={[
            {
              id: 'open',
              title: 'Open PassBook Scan',
              where: 'On each device',
              parts: [
                { t: 'copy', label: 'Address', value: `${window.location.origin}/scan` },
                {
                  t: 'text',
                  text: 'Or open the PassBook Scan app. Installed to the Home Screen? Pair inside it.',
                },
              ],
            },
          ]}
        />
      )}
      {session.devices.map((d) => {
        const props = { device: d, mode: result.mode, zone, pollMs, onPaired };
        return d.pairing ? (
          <PairRow key={d.id} {...props} first={d.pairing as Pairing} />
        ) : (
          <CodeRow key={d.id} {...props} />
        );
      })}
    </div>
  );
  const line = `${done} of ${total} paired`;
  if (holding)
    return { title, icon: <QrCode aria-hidden />, kind: 'reveal', line, onDone: onSaved, body };
  return {
    title,
    icon: all ? <CheckCircle2 aria-hidden /> : <QrCode aria-hidden />,
    kind: all ? 'done' : 'reveal',
    line,
    doneLabel: 'Open the session →',
    onDone: () => onOpen(session.id),
    body,
  };
}
