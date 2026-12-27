import type { ScanHelpRaise, ScanHelpRequest } from '../../../shared/contracts/scan-help.ts';
import type { HelpDeps } from './help-types.ts';
import { createRaiseKey } from './raise-key.ts';

export interface CallManagerDeps {
  d: Pick<HelpDeps, 'api' | 'newKey'>;
  request(id: string): ScanHelpRequest | undefined;
  live(r: ScanHelpRequest): boolean;
  /** Raises and keeps what the server said about reach. */
  send(body: ScanHelpRaise): Promise<ScanHelpRequest>;
  sendReferral(dispatchRef: string, idempotencyKey: string): Promise<ScanHelpRequest>;
  /** Merges the request a call returned and tells the screens. */
  change(run: () => Promise<ScanHelpRequest>): Promise<ScanHelpRequest>;
  refresh(id: string): Promise<void>;
}

/** The Call manager request of this device: one at a time, a second tap joins it. */
export function createCallManager(c: CallManagerDeps) {
  let id: string | null = null;
  /** The request lapsed unanswered; the screen shows it until the next call. */
  let lapsed = false;
  let calling: Promise<ScanHelpRequest> | null = null;
  const key = createRaiseKey(c.d.newKey);
  const noteKey = createRaiseKey(c.d.newKey);
  const referralKey = createRaiseKey(c.d.newKey);
  let pendingReferral: { dispatchRef: string; expiresAt: number } | null = null;
  let inFlightReferral = false;

  /** The request, after a raise in flight settles; null when none is live. */
  async function liveId(): Promise<string | null> {
    if (calling) await calling.catch(() => undefined);
    const r = id ? c.request(id) : undefined;
    return id && r && c.live(r) ? id : null;
  }

  return {
    get id() {
      return id;
    },
    get lapsed() {
      return lapsed;
    },
    /** A request of ours the server lists as the call. */
    adopt(found: string) {
      id ??= found;
    },
    /** The request left the store: it lapsed (`expired`) or ended. */
    gone(gone: string, expired: boolean) {
      if (id !== gone) return;
      id = null;
      lapsed = expired;
    },
    /**
     * One tap, no confirmation. The key is kept until the server answers or refuses for good, so a
     * retry after a lost response carries the same key and the server never holds two.
     */
    raise(o: {
      note?: string;
      referral?: { dispatchRef: string; expiresAt: number };
    }): Promise<ScanHelpRequest> {
      const held = id ? c.request(id) : undefined;
      if (held && c.live(held)) {
        if (o.referral) return Promise.reject(new Error('Finish the current call first.'));
        return Promise.resolve(held);
      }
      if (calling) {
        if (
          inFlightReferral ? pendingReferral?.dispatchRef !== o.referral?.dispatchRef : o.referral
        )
          return Promise.reject(new Error('Finish the current call first.'));
        return calling;
      }
      const note = o.note || null;
      if (o.referral && note)
        return Promise.reject(new Error('A private referral cannot include a note.'));
      // An unrelated tap must never retry a previous visitor's exchange.
      const referral = o.referral ?? null;
      if (referral?.dispatchRef !== pendingReferral?.dispatchRef) referralKey.done();
      pendingReferral = referral;
      inFlightReferral = !!referral;
      const body: ScanHelpRaise = {
        kind: 'help',
        topic: 'scanner_help',
        idempotencyKey: key.forNote(note),
        ...(note ? { note } : {}),
      };
      calling = (async () => {
        try {
          const request = referral
            ? await c.sendReferral(referral.dispatchRef, referralKey.forNote(referral.dispatchRef))
            : await c.send(body);
          key.done();
          if (referral) {
            referralKey.done();
            if (pendingReferral === referral) pendingReferral = null;
          }
          id = request.id;
          lapsed = false;
          return await c.change(async () => request);
        } catch (error) {
          key.failed(error);
          if (referral) referralKey.failed(error);
          const status = (error as { status?: number } | null)?.status;
          if (
            referral &&
            pendingReferral === referral &&
            status !== undefined &&
            status >= 400 &&
            status < 500 &&
            status !== 408 &&
            status !== 429
          )
            pendingReferral = null;
          throw error;
        }
      })().finally(() => {
        calling = null;
        inFlightReferral = false;
      });
      return calling;
    },
    /** Takes the request back, once a raise in flight has landed, if it is still live. */
    async cancel(): Promise<void> {
      const live = await liveId();
      if (live) await c.change(() => c.d.api.cancelHelp(live));
      else if (pendingReferral) {
        const referral = pendingReferral;
        await c.d.api.cancelProfileReferral({ dispatchRef: referral.dispatchRef });
        if (pendingReferral === referral) {
          pendingReferral = null;
          referralKey.done();
        }
      }
    },
    /** Adds a line to the request while it is live. A retry of the same line keeps its key. */
    async addNote(note: string): Promise<void> {
      const live = await liveId();
      if (!live) return;
      const idempotencyKey = noteKey.forNote(`${live}:${note}`);
      try {
        await c.d.api.addHelpNote(live, { body: note, idempotencyKey });
      } catch (error) {
        noteKey.failed(error);
        throw error;
      }
      noteKey.done();
      await c.refresh(live);
    },
  };
}
