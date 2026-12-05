import { CheckCircle2, QrCode } from 'lucide-react';
import type { ScanSetupResult } from '@/shared/contracts/scan-setup-intent.ts';
import {
  Button,
  Instructions,
  type ResultSpec,
  RevealPanel,
  type RevealValue,
} from '@/web/ui/index.ts';
import { type PairedDevice, type Pairing, usePairingFace } from '../pairing-face.tsx';
import { PAIRING_POLL_MS } from '../scanner-api.ts';
import { formatCode, pairingUrl } from '../scanners/labels.ts';
import { roleLabel } from './pin-list.tsx';

/** Each PIN in clear, once, beside the person it belongs to. */
function pinValues(result: ScanSetupResult): RevealValue[] {
  return result.staff.flatMap((s) =>
    s.pin
      ? [
          {
            kind: 'secret' as const,
            label: `${s.name} (${roleLabel(s.role)})`,
            value: s.pin,
            masked: false,
            copyLabel: `Copy PIN of ${s.name}`,
          },
        ]
      : [],
  );
}

/** The next unpaired device's code, its steps and the live count. Keyed by device by the caller. */
function PairStep({
  device,
  mode,
  pins,
  total,
  done,
  zone,
  pollMs,
  onPaired,
}: {
  device: { id: string; name: string; pairing: Pairing };
  mode: ScanSetupResult['mode'];
  pins: readonly RevealValue[];
  total: number;
  done: number;
  zone: string;
  pollMs: number;
  onPaired: (id: string) => void;
}) {
  const f = usePairingFace({
    scanner: { id: device.id, name: device.name, mode },
    pairing: device.pairing,
    pollMs,
    onPaired: (_d: PairedDevice) => onPaired(device.id),
  });
  const where = 'On each device';
  return (
    <RevealPanel
      zone={zone}
      onceNote={pins.length > 0}
      expiresAt={f.spent || f.paired ? undefined : f.pairing.expiresAt}
      className={f.spent ? '[&_figure]:opacity-35 [&_figure]:transition-opacity' : undefined}
      values={[
        {
          kind: 'qr',
          label: `Pairing code for ${device.name}`,
          value: pairingUrl(f.pairing.code),
        },
        {
          kind: 'code',
          label: 'Code',
          value: formatCode(f.pairing.code).replace(/[^0-9A-Z]/g, ''),
        },
        ...pins,
      ]}
    >
      <Instructions
        label="Pair the devices"
        zone={zone}
        steps={[
          {
            id: 'open',
            title: 'Open PassBook Scan',
            where,
            parts: [{ t: 'copy', label: 'Address', value: `${window.location.origin}/scan` }],
          },
          { id: 'scan', title: 'Scan this code', where, parts: [] },
          ...(pins.length > 0
            ? [
                {
                  id: 'pins',
                  title: 'Hand out the PINs',
                  where: 'To each staff member',
                  parts: [],
                },
              ]
            : []),
          {
            id: 'wait',
            title: 'Wait for the devices',
            parts: f.spent
              ? [
                  {
                    t: 'node' as const,
                    node: (
                      <Button
                        variant="outline"
                        size="sm"
                        className="w-fit"
                        loading={f.making}
                        onClick={() => void f.fresh()}
                      >
                        New code
                      </Button>
                    ),
                  },
                ]
              : [],
            check: f.spent
              ? { state: 'failed', label: 'Code expired' }
              : { state: 'waiting', label: `${done} of ${total} paired` },
          },
        ]}
      />
    </RevealPanel>
  );
}

/**
 * Done: one pairing code at a time with the PINs beside it, until every device has paired; then
 * the PINs stay in view with a link to the session.
 */
export function setupResult({
  result,
  paired,
  onPaired,
  onOpen,
  zone,
  pollMs = PAIRING_POLL_MS,
}: {
  result: ScanSetupResult;
  paired: ReadonlySet<string>;
  onPaired: (id: string) => void;
  onOpen: (sessionId: string) => void;
  zone: string;
  pollMs?: number;
}): ResultSpec | undefined {
  const session = result.sessions[0];
  if (!session) return undefined;
  const pins = pinValues(result);
  const withCode = session.devices.flatMap((d) =>
    d.pairing ? [{ id: d.id, name: d.name, pairing: d.pairing as Pairing }] : [],
  );
  const next = withCode.find((d) => !paired.has(d.id));
  const title = `${session.name} is ready`;
  const open = () => onOpen(session.id);
  if (!next)
    return {
      title,
      icon: <CheckCircle2 aria-hidden />,
      kind: 'done',
      line: `${withCode.length} of ${withCode.length} paired`,
      doneLabel: 'Open the session →',
      onDone: open,
      body: pins.length > 0 ? <RevealPanel zone={zone} onceNote values={pins} /> : undefined,
    };
  return {
    title,
    icon: <QrCode aria-hidden />,
    kind: 'reveal',
    doneLabel: 'Open the session →',
    onDone: open,
    body: (
      <PairStep
        key={next.id}
        device={next}
        mode={result.mode}
        pins={pins}
        total={withCode.length}
        done={withCode.length - withCode.filter((d) => !paired.has(d.id)).length}
        zone={zone}
        pollMs={pollMs}
        onPaired={onPaired}
      />
    ),
  };
}
