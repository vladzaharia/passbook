import type { ReactNode } from 'react';
import { rollingOf } from '@/passkit/template/scan-rolling.ts';
import type { TemplateManifest } from '@/passkit/types.ts';
import type { EffectiveChannels } from '@/shared/contracts/channels.ts';
import type { PassDetailDto } from '@/shared/contracts/passes.ts';
import { printLabel } from '@/shared/copy/print-stock.ts';
import { periodFor, rollingWorksUpToS, walletWorksUpToS } from '@/shared/rolling-code.ts';
import { CredentialChip } from '../../../ui/credential-chip.tsx';
import { Card, CardBody, CardHeader, KeyValue } from '../../../ui/index.ts';
import { ThemedLiveCodePill } from '../../../ui/live-code-pill-themed.tsx';
import { usePassPrints } from '../print-api.ts';

/** "5 min", "1 h", "90 min": whole hours read as hours, anything else in minutes. */
export function spanLabel(seconds: number): string {
  return seconds >= 3600 && seconds % 3600 === 0
    ? `${seconds / 3600} h`
    : `${Math.round(seconds / 60)} min`;
}

export interface Cadence {
  /** Seconds between code changes on this wallet. */
  every: number;
  /** Seconds from a code's step start until the door stops taking it (D10). */
  upTo: number;
}

/** D10: Google steps on the template interval with whole-step leeway; Apple (and Samsung until Dynamic QR) refresh at most every 30 min and keep 3 periods. */
export function walletCadence(wallet: 'google' | 'apple' | 'samsung', interval: number): Cadence {
  if (wallet === 'google') return { every: interval, upTo: rollingWorksUpToS(interval) };
  const period = periodFor(wallet === 'apple' ? 'A' : 'S', interval);
  const channel = wallet === 'apple' ? 'A' : 'S';
  return { every: period, upTo: walletWorksUpToS(channel, interval) };
}

export const cadenceLine = (c: Cadence) =>
  `every ${spanLabel(c.every)} · works up to ${spanLabel(c.upTo)}`;

const WALLETS = [
  ['google', 'Google'],
  ['apple', 'Apple'],
  ['samsung', 'Samsung'],
] as const;

/** The wallets a rolling pass reaches: the ones on for it; none when the channels are not known. */
function walletsOn(channels: EffectiveChannels | undefined) {
  return channels ? WALLETS.filter(([w]) => channels[w].on) : [];
}

function Chips({ children, stack = false }: { children: ReactNode; stack?: boolean }) {
  return (
    <span
      className={
        stack ? 'flex flex-col items-start gap-1' : 'flex flex-wrap items-center gap-x-2 gap-y-1'
      }
    >
      {children}
    </span>
  );
}

/** How a rolling pass's code behaves on each wallet, and that its print keeps the static code. */
export function CodeCard({ pass, manifest }: { pass: PassDetailDto; manifest: unknown }) {
  const rolling = rollingOf((manifest ?? {}) as TemplateManifest);
  return rolling ? <RollingCode pass={pass} interval={rolling.interval} /> : null;
}

function RollingCode({ pass, interval }: { pass: PassDetailDto; interval: number }) {
  const prints = usePassPrints(pass.id);
  // The pass detail carries no print data; the prints query is the source.
  const printed = prints.data?.prints.some((p) => p.status === 'active') === true;
  return (
    <Card>
      <CardHeader title="Code" />
      <CardBody>
        <KeyValue
          items={[
            ...walletsOn(pass.channels).map(([wallet, label]) => ({
              id: wallet,
              label,
              value: (
                <Chips stack>
                  <ThemedLiveCodePill size={24} />
                  <span className="tabular-nums">
                    {cadenceLine(walletCadence(wallet, interval))}
                  </span>
                </Chips>
              ),
            })),
            ...(printed
              ? [
                  {
                    id: 'print',
                    label: printLabel(prints.data?.size),
                    value: (
                      <Chips>
                        <CredentialChip kind="printed" compact />
                        <CredentialChip kind="static" compact />
                      </Chips>
                    ),
                  },
                ]
              : []),
          ]}
        />
      </CardBody>
    </Card>
  );
}
