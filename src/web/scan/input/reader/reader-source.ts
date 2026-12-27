import type { NfcReaderRole, NfcReaderSettings } from '../../../../shared/contracts/nfc-reader.ts';
import { readerMayRead } from '../../../../shared/contracts/nfc-reader.ts';
import type { ReaderErrorCode, ReaderState } from '../../../../shared/contracts/reader-bridge.ts';
import { canReadRecord } from '../../../../shared/contracts/tag-record-capture.ts';
import type { ClockPort } from '../../machine/ports.ts';
import type { InputSource, RawRead } from '../types.ts';
import type { CardSession } from './card-link.ts';
import type { CaptureOptions } from './read-e105.ts';
import { readTag } from './read-tag.ts';
import { ReaderError } from './reader-error.ts';

/** One external reader (design 3.1). Cards come one call per card; a card held still is one session. */
export interface ReaderSlot {
  readonly id: string;
  /** A reserved antenna is owned exclusively by the resident host, even while disconnected. */
  readonly resident?: true;
  state(): ReaderState;
  onCard(cb: (card: CardSession) => void): () => void;
  onState(cb: (state: ReaderState) => void): () => void;
  /** `read` is every ready reader's default; `write` and `program` are for one reader at a time. */
  arm(intent: 'read' | 'write' | 'program'): void;
}

export interface ReaderSourceDeps {
  clock: Pick<ClockPort, 'now'>;
  role: NfcReaderRole;
  /** The device's reader setting, read per card. */
  settings: () => Pick<NfcReaderSettings, 'use'>;
  /** Set only by an issuer-approved offline policy. No E105 probes on ordinary reads. */
  e105?: () => CaptureOptions['e105'];
  /** A failed read, by code: the hardware pill shows it. Nothing is emitted for it. */
  onError?: (code: ReaderErrorCode, slot: ReaderSlot) => void;
}

/** A reconnect with the same card on the reader does not read it again inside this window. */
export const RECONNECT_REREAD_MS = 2000;

export interface ReaderSource extends InputSource {
  /** Adds a reader; it reads while the source runs. Returns the removal. */
  attach(slot: ReaderSlot): () => void;
}

/**
 * Every ready reader reads (peers, D12): there is no active reader. `active` only says which reader is armed for a
 * write or program. A reader the device may not use (setting off, kiosk reader not pinned in the staff menu) is
 * ignored. The bus dedupes reads from every source on `t:<uid>`.
 */
export function createReaderSource(deps: ReaderSourceDeps): ReaderSource {
  const slots = new Set<ReaderSlot>();
  const stops = new Map<ReaderSlot, () => void>();
  let emit: ((read: RawRead) => void) | null = null;

  function watch(slot: ReaderSlot): () => void {
    let last: { uid: string; at: number } | null = null;
    let relinked = false;
    let pending: { cancelled: boolean } | null = null;
    const offState = slot.onState((s) => {
      if (
        s.state === 'connecting' ||
        s.state === 'disconnected' ||
        s.state === 'error' ||
        s.state === 'standby'
      ) {
        relinked = true;
        if (pending) pending.cancelled = true;
      }
    });
    const offCard = slot.onCard((card) => {
      if (
        slot.resident ||
        !emit ||
        !readerMayRead({ role: deps.role, settings: deps.settings(), reader: slot.state() })
      ) {
        card.done();
        return;
      }
      if (pending) {
        pending.cancelled = true;
        card.done();
        deps.onError?.('CARD_LOST', slot);
        return;
      }
      const out = emit;
      const read = { cancelled: false };
      pending = read;
      const reader = slot.state();
      const features = reader.recordReads ?? [];
      const e105 = deps.e105?.();
      if (e105 && (!canReadRecord(features, 'e105') || reader.transport !== 'usb')) {
        pending = null;
        card.done();
        deps.onError?.('READER_UNSUPPORTED', slot);
        return;
      }
      void readTag(card, { type2: canReadRecord(features, 'type2'), ...(e105 ? { e105 } : {}) })
        .then((tag) => {
          if (read.cancelled) return;
          const uid = tag.uid?.toLowerCase();
          const now = deps.clock.now();
          const again =
            uid !== undefined &&
            relinked &&
            last?.uid === uid &&
            now - last.at < RECONNECT_REREAD_MS;
          relinked = false;
          if (again) return;
          last = uid ? { uid, at: now } : null;
          out({ method: 'nfc', tag });
        })
        .catch((e: unknown) => {
          if (!read.cancelled)
            deps.onError?.(e instanceof ReaderError ? e.code : 'CARD_LOST', slot);
        })
        .finally(() => {
          pending = null;
        });
    });
    return () => {
      if (pending) pending.cancelled = true;
      offState();
      offCard();
    };
  }

  return {
    method: 'nfc',
    attach(slot) {
      if (slot.resident) return () => {};
      slots.add(slot);
      if (emit) stops.set(slot, watch(slot));
      return () => {
        slots.delete(slot);
        stops.get(slot)?.();
        stops.delete(slot);
      };
    },
    start(next) {
      emit = next;
      for (const slot of slots) stops.set(slot, watch(slot));
      return () => {
        for (const stop of stops.values()) stop();
        stops.clear();
        emit = null;
      };
    },
  };
}
