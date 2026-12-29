import {
  type SignedUnit,
  SignedUnitSchema,
  type UnitAuthority,
  type UnitClose,
  type UnitReceipt,
  UnitReceiptSchema,
} from '../../../shared/contracts/scan-unit-allocation.ts';
import {
  unitCloseInput,
  unitEventInput,
  unitSignature,
  verifyUnitLease,
  verifyUnitSignature,
} from '../../../shared/scan-unit-signature.ts';
import { bytesToHex } from '../../../shared/tag-record.ts';
import type { ScanInput } from '../input/types.ts';
import type { OfflineJournal } from './journal.ts';
import type { StoredRow } from './queue-store.ts';

export type UnitReaderScope = Omit<UnitAuthority, 'issuerKey' | 'mode'>;
export const unitNamespace = (scannerId: string, id: string) => `unit:${scannerId}:${id}`;

const digest = async (value: string) =>
  bytesToHex(
    new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value))),
  );

/** A one-ticket writer. The browser may display success only after the journal transaction commits.
 * A final close consumes one more journal position, even when no entry was approved. */
export function unitReader(
  journal: OfflineJournal,
  lease: SignedUnit,
  pinnedIssuerKey: string,
  readerPrivateKey: CryptoKey,
  scope: () => UnitReaderScope | null,
  clock: () => number,
) {
  const parsed = SignedUnitSchema.parse(lease);
  const m = parsed.manifest;
  const namespace = unitNamespace(m.scannerId, m.id);
  const current = () => {
    const device = scope();
    return (
      device &&
      device.orgId === m.orgId &&
      device.staffId === m.staffId &&
      device.staffGeneration === m.staffGeneration &&
      device.scannerId === m.scannerId &&
      device.scopeId === m.scopeId &&
      device.sessionId === m.sessionId &&
      device.scannerGeneration === m.scannerGeneration &&
      device.configGeneration === m.configGeneration &&
      device.sessionGeneration === m.sessionGeneration &&
      device.eventGeneration === m.eventGeneration
    );
  };
  const valid = async () =>
    current() &&
    readerPrivateKey.type === 'private' &&
    !readerPrivateKey.extractable &&
    (await verifyUnitLease(parsed, pinnedIssuerKey));
  const queue = (
    key: string,
    now: number,
    unit: UnitReceipt | UnitClose,
  ): StoredRow & { unit: UnitReceipt | UnitClose } => ({
    key,
    scannerId: m.scannerId,
    tail: '',
    method: 'camera',
    clientTs: now,
    door: 'frozenAt' in unit ? 'refused' : 'listed',
    unit,
  });
  return {
    async head() {
      const head = await journal.read(namespace);
      return (await valid()) && head?.generation === m.generation ? head : null;
    },
    async decide(input: ScanInput) {
      if (
        input.method !== 'camera' ||
        input.tag ||
        input.local ||
        input.passId ||
        !input.code ||
        !/^[A-Z2-7]{26}$/.test(input.code) ||
        !(await valid())
      )
        return 'online' as const;
      const previous = await journal.read(namespace);
      if (!previous || previous.generation !== m.generation) return 'online' as const;
      if (previous.sequence > 0) return 'repeat' as const;
      if (previous.floor !== m.issuedAt) return 'online' as const;
      const now = clock();
      if (now < m.issuedAt || now >= m.expiresAt) return 'online' as const;
      const codeDigest = await digest(input.code);
      const unitDigest = await digest(JSON.stringify(['PB-UNIT-CODE-1', m.id, codeDigest]));
      if (unitDigest !== m.unitDigest) return 'online' as const;
      const body = {
        allocationId: m.id,
        generation: m.generation,
        operationKey: input.id,
        at: now,
        sequence: 1 as const,
        unitDigest,
      };
      const receipt = UnitReceiptSchema.parse({
        ...body,
        signature: await unitSignature(readerPrivateKey, unitEventInput(body)),
      });
      const stillEligible = () => {
        const at = clock();
        return !!current() && now <= at && at < m.expiresAt;
      };
      if (
        !(await verifyUnitSignature(m.readerKey, unitEventInput(body), receipt.signature)) ||
        !stillEligible()
      )
        return 'online' as const;
      const result = await journal.commit({
        namespace,
        unitId: m.id,
        previous,
        next: { generation: m.generation, sequence: 1, floor: now },
        marker: 'entry',
        row: queue(input.id, now, receipt),
        now,
        usableUntil: m.expiresAt,
        stillEligible,
      });
      return result === 'stale' ? ('online' as const) : result;
    },
    async freeze(receipt: UnitReceipt | null) {
      if (!(await valid())) return null;
      const previous = await journal.read(namespace);
      const now = clock();
      if (
        !previous ||
        previous.generation !== m.generation ||
        now < m.issuedAt ||
        previous.sequence !== Number(!!receipt) ||
        previous.floor > now ||
        (!receipt && previous.floor !== m.issuedAt)
      )
        return null;
      if (
        receipt &&
        (receipt.allocationId !== m.id ||
          receipt.unitDigest !== m.unitDigest ||
          receipt.generation !== m.generation ||
          receipt.at !== previous?.floor ||
          !(await verifyUnitSignature(m.readerKey, unitEventInput(receipt), receipt.signature)))
      )
        return null;
      const body = {
        allocationId: m.id,
        generation: m.generation,
        sequence: receipt ? (1 as const) : (0 as const),
        frozenAt: now,
        receipt,
      };
      const close = {
        ...body,
        signature: await unitSignature(readerPrivateKey, unitCloseInput(body)),
      };
      if (
        !current() ||
        clock() < now ||
        !(await verifyUnitSignature(m.readerKey, unitCloseInput(body), close.signature))
      )
        return null;
      const status = await journal.commit({
        namespace,
        unitId: m.id,
        previous,
        next: { generation: m.generation, sequence: previous.sequence + 1, floor: now },
        marker: 'final',
        row: queue(`freeze:${m.id}`, now, close),
        now,
        usableUntil: Number.MAX_SAFE_INTEGER,
      });
      return status === 'saved' ? close : null;
    },
  };
}
