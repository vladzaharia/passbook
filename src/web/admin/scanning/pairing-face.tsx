import { RotateCw, Tablet } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { z } from 'zod';
import type { Mode } from '@/shared/contracts/common.ts';
import type { ScannerPairingSchema } from '@/shared/contracts/scanners.ts';
import { DEFAULT_TIME_ZONE } from '@/shared/time-zone.ts';
import { formatTime } from '@/web/lib/format.ts';
import { Button, DoneView, Instructions, RevealPanel, toast, useNow } from '@/web/ui/index.ts';
import { ModePill } from '@/web/ui/layout/mode-pill.tsx';
import {
  PAIRING_POLL_MS,
  type PairingMint,
  useNewPairing,
  usePairHere,
  usePairingState,
} from './scanner-api.ts';
import { formatCode, pairingUrl } from './scanners/labels.ts';

type Issued = z.infer<typeof ScannerPairingSchema>;
/** A pairing with its code: what the call that made it returns. */
export type Pairing = { [K in keyof Issued]: NonNullable<Issued[K]> };

/** The device that took the code. */
export interface PairedDevice {
  label: string;
  at: number;
}

export interface PairingFaceProps {
  scanner: { id: string; name: string; mode: Mode };
  /** The code to show first; "New code" replaces it. */
  pairing: Pairing;
  onClose: () => void;
  pollMs?: number;
  /** The org's zone, for the expiry. */
  zone?: string | undefined;
  /** Called once when a device takes the code. */
  onPaired?: ((device: PairedDevice) => void) | undefined;
  /** The host's own Done closes it: no Close button and no paired view of its own. */
  embedded?: boolean;
  /** What takes the code: `kiosk` words the steps for a tablet kiosk. Default `scanner`. */
  device?: 'scanner' | 'kiosk';
  /** What "New code" asks for again: the device it replaces, or a restore. */
  mint?: PairingMint;
}

/** The code, its poll and what a spent code does. */
export function usePairingFace({
  scanner,
  pairing: first,
  pollMs = PAIRING_POLL_MS,
  onPaired,
  mint,
}: Pick<PairingFaceProps, 'scanner' | 'pairing' | 'pollMs' | 'onPaired' | 'mint'>) {
  const [pairing, setPairing] = useState(first);
  const newCode = useNewPairing(scanner.id, mint);
  const pairHere = usePairHere(scanner.id);
  const [paired, setPaired] = useState<PairedDevice>();
  const [spent, setSpent] = useState(false);
  const now = useNow(1000, !paired && !spent);
  const state = usePairingState(scanner.id, !paired && !spent, pollMs);

  useEffect(() => {
    const s = state.data;
    if (s?.state === 'paired' && !paired) {
      const device = s.device ?? { label: 'A device', at: Date.now() };
      setPaired(device);
      onPaired?.(device);
    }
    if (s?.state === 'expired') setSpent(true);
  }, [state.data, paired, onPaired]);
  useEffect(() => {
    if (!paired && pairing.expiresAt - now <= 0) setSpent(true);
  }, [now, pairing.expiresAt, paired]);

  const fresh = async () => {
    try {
      setPairing(await newCode.mutateAsync());
      setSpent(false);
    } catch (cause) {
      toast.error(cause, 'Could not make a code');
    }
  };
  const here = () =>
    pairHere
      .mutateAsync()
      .then(() => {
        window.open(`${window.location.origin}/scan`, '_blank', 'noopener');
      })
      .catch((cause: unknown) => toast.error(cause, 'Could not pair this browser'));
  return {
    pairing,
    paired,
    spent,
    fresh,
    here,
    making: newCode.isPending,
    pairingHere: pairHere.isPending,
  };
}

/**
 * The pairing code as a QR and typed, with the steps to take it and a live check. Paired, the check
 * turns green; spent, the QR dims and a new code is one button away.
 */
export function PairingFace(props: PairingFaceProps) {
  const {
    scanner,
    onClose,
    zone = DEFAULT_TIME_ZONE,
    embedded = false,
    device = 'scanner',
  } = props;
  const kiosk = device === 'kiosk';
  const where = kiosk ? 'On the tablet' : 'On the device';
  const f = usePairingFace(props);

  if (f.paired && !embedded) {
    return (
      <DoneView
        title={`${scanner.name} is paired`}
        line={`${f.paired.label} · ${formatTime(f.paired.at, zone)}`}
        onDone={onClose}
      />
    );
  }

  return (
    <div
      className="flex min-w-0 flex-col gap-4"
      data-phase={f.paired ? 'paired' : f.spent ? 'expired' : 'waiting'}
    >
      {embedded ? <ModePill mode={scanner.mode} /> : null}
      <RevealPanel
        zone={zone}
        expiresAt={f.spent || f.paired ? undefined : f.pairing.expiresAt}
        className={f.spent ? '[&_figure]:opacity-35 [&_figure]:transition-opacity' : undefined}
        values={[
          {
            kind: 'qr',
            label: `Pairing code for ${scanner.name}`,
            value: pairingUrl(f.pairing.code),
          },
          ...(f.spent
            ? []
            : [
                {
                  kind: 'code' as const,
                  label: 'Code',
                  value: formatCode(f.pairing.code).replace(/[^0-9A-Z]/g, ''),
                },
              ]),
        ]}
      >
        <Instructions
          label="Pair the device"
          zone={zone}
          steps={[
            {
              id: 'open',
              title: kiosk ? 'Open the kiosk link' : 'Open PassBook Scan',
              where,
              parts: [
                { t: 'copy', label: 'Address', value: `${window.location.origin}/scan` },
                {
                  t: 'node',
                  node: (
                    <Button
                      variant="outline"
                      size="sm"
                      className="w-fit"
                      loading={f.pairingHere}
                      iconStart={kiosk ? <Tablet aria-hidden /> : undefined}
                      onClick={() => void f.here()}
                    >
                      {kiosk ? 'Open kiosk here' : 'Pair this browser'}
                    </Button>
                  ),
                },
                ...(kiosk
                  ? []
                  : [
                      {
                        t: 'text' as const,
                        text: 'Or open the PassBook Scan app. Installed to the Home Screen? Pair inside it.',
                      },
                    ]),
              ],
            },
            {
              id: 'scan',
              title: kiosk ? 'Scan this code or type it' : 'Scan the QR or type the code',
              where,
              parts: [{ t: 'text', text: 'Tap Pair first.' }],
            },
            {
              id: 'wait',
              title: 'Wait for it here',
              parts: [],
              check: f.paired
                ? { state: 'ok', label: 'Paired', at: f.paired.at }
                : f.spent
                  ? { state: 'failed', label: 'Code expired' }
                  : {
                      state: 'waiting',
                      label: kiosk ? 'Waiting for the kiosk…' : 'Waiting for the device…',
                    },
            },
          ]}
        />
      </RevealPanel>
      <p aria-hidden className="text-sm text-fg-muted sm:hidden" data-testid="pair-status">
        {f.paired
          ? 'Paired'
          : f.spent
            ? 'Code expired'
            : `Waiting for the ${kiosk ? 'kiosk' : 'device'}…`}
      </p>
      {embedded && !f.spent ? null : (
        <div className="flex flex-wrap items-center justify-between gap-2 max-sm:sticky max-sm:bottom-0 max-sm:z-10 max-sm:-mx-5 max-sm:-mb-4 max-sm:flex-col-reverse max-sm:items-stretch max-sm:border-t max-sm:border-border max-sm:bg-surface-overlay max-sm:px-5 max-sm:py-3">
          {embedded ? <span /> : <ModePill mode={scanner.mode} />}
          <div className="flex gap-2 max-sm:flex-col-reverse">
            {embedded ? null : (
              <Button variant="outline" onClick={onClose}>
                Close
              </Button>
            )}
            {f.spent ? (
              <Button
                loading={f.making}
                iconStart={<RotateCw aria-hidden />}
                onClick={() => void f.fresh()}
              >
                New code
              </Button>
            ) : null}
          </div>
        </div>
      )}
    </div>
  );
}
