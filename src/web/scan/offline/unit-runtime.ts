import type {
  SignedUnit,
  UnitAuthority,
  UnitReceipt,
  UnitRequest,
} from '../../../shared/contracts/scan-unit-allocation.ts';
import { verifyUnitLease } from '../../../shared/scan-unit-signature.ts';
import { recordToBase64Url } from '../../../shared/tag-record.ts';
import type { ScanInput } from '../input/types.ts';
import type { OfflineJournal } from './journal.ts';
import type { QueueStore } from './queue-store.ts';
import { unitReader } from './unit-reader.ts';
import type { UnitInstall, UnitStorage } from './unit-storage.ts';

type Reservation = Omit<UnitRequest, 'readerKey'>;
type State = 'empty' | 'pending' | 'ready' | 'used' | 'frozen' | 'blocked';
const same = (a: Reservation, b: Reservation) =>
  a.ticketId === b.ticketId && a.idempotencyKey === b.idempotencyKey && a.expiresAt === b.expiresAt;

async function pending(input: Reservation, issuer: string): Promise<UnitInstall> {
  const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, false, [
    'sign',
    'verify',
  ]);
  const raw = await crypto.subtle.exportKey('raw', pair.publicKey);
  return {
    id: input.idempotencyKey,
    request: { ...input, readerKey: recordToBase64Url(new Uint8Array(raw)) },
    signer: pair.privateKey,
    issuer,
  };
}

/** One paired installation. Missing keys, a lost journal head or a changed lane block the reader. */
export function unitRuntime(d: {
  scope: () => UnitAuthority | null;
  storage: UnitStorage;
  journal: OfflineJournal;
  queue: QueueStore;
  clock: () => number;
  reserve: (request: UnitRequest) => Promise<SignedUnit>;
}) {
  const reader = (value: UnitInstall) =>
    value.lease && value.lease.manifest.id === value.id
      ? unitReader(
          d.journal,
          value.lease,
          value.issuer,
          value.signer,
          () => {
            const scope = d.scope();
            return scope?.issuerKey === value.issuer ? scope : null;
          },
          d.clock,
        )
      : null;

  async function state(): Promise<State> {
    const install = await d.storage.read();
    if (!install) return 'empty';
    if (!install.lease) return 'pending';
    const writer = reader(install);
    if (!writer) return 'blocked';
    const head = await writer.head();
    if (!head) return 'blocked';
    if (head.sequence === 0)
      return d.clock() < install.lease.manifest.expiresAt ? 'ready' : 'blocked';
    if (head.sequence === 1) {
      const rows = await d.queue.all();
      return rows.some((row) => row.unit?.allocationId === install.id && 'frozenAt' in row.unit)
        ? 'frozen'
        : 'used';
    }
    return head.sequence === 2 ? 'frozen' : 'blocked';
  }

  async function reserve(input: Reservation) {
    const scope = d.scope();
    if (!scope) return false;
    let install = await d.storage.read();
    if (!install) {
      install = await pending(input, scope.issuerKey);
      await d.storage.stage(install);
    }
    if (install.issuer !== scope.issuerKey || !same(input, install.request)) return false;
    if (install.lease) return (await state()) === 'ready';
    const lease = await d.reserve(install.request);
    const m = lease.manifest;
    if (
      m.readerKey !== install.request.readerKey ||
      m.expiresAt !== input.expiresAt ||
      !Object.entries(scope).every(([key, value]) => m[key as keyof UnitAuthority] === value) ||
      !(await verifyUnitLease(lease, install.issuer))
    )
      return false;
    await d.storage.activate(install, lease);
    return (await state()) === 'ready';
  }

  async function freeze() {
    const install = await d.storage.read();
    if (!install?.lease) return false;
    const writer = reader(install);
    if (!writer) return false;
    const rows = await d.queue.all();
    const witnesses = rows.filter((r) => r.unit?.allocationId === install.id);
    if (witnesses.some((r) => r.unit && 'frozenAt' in r.unit)) return true;
    if (witnesses.length > 1) return false;
    const receipt = witnesses[0]?.unit as UnitReceipt | undefined;
    return !!(await writer.freeze(receipt ?? null));
  }

  return {
    state,
    reserve,
    async retry() {
      const install = await d.storage.read();
      return install && !install.lease ? reserve(install.request) : false;
    },
    freeze,
    async decide(input: ScanInput) {
      const install = await d.storage.read();
      const writer = install && reader(install);
      return writer ? writer.decide(input) : ('online' as const);
    },
    async settle(id: string) {
      await d.storage.remove(id);
    },
  };
}

export type UnitRuntime = ReturnType<typeof unitRuntime>;
